/**
 * Classements sur disque : un fichier JSON par niveau et par version du niveau, plus un fichier par
 * fantôme. Une nouvelle version du niveau change son empreinte, donc commence un nouveau fichier :
 * les anciens temps ne sont jamais mélangés ni détruits.
 * Le fichier fait foi : l'hébergeur peut en retirer une ligne pendant que le jeu tourne.
 * Contenu enregistré : pseudos, motos, temps, fautes, date et entrées du pilote. Jamais d'adresse IP.
 */
import { randomBytes } from 'node:crypto';
import type { Stats } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { GhostData, ScoreEntry } from '../shared/api';
import { BIKE_IDS } from '../shared/bikes';
import { cleanName } from '../shared/cosmetics';
import type { BikeId } from '../shared/types';

/**
 * Bien plus que ce qu'on montre : des temps tombés dans l'oubli reviennent d'eux-mêmes quand on retire les
 * lignes d'un tricheur, et effacer un classement en le remplissant demande beaucoup plus de lignes.
 */
export const KEPT = 300;
export const LISTED = 50;

export interface Run {
  names: string[];
  bikes: BikeId[];
  ticks: number;
  faults: number;
  tracks: string[];
  /** empreinte de la partie, calculée par le rejeu */
  print: string;
}
export interface Placed {
  /** entrée retenue pour ce pilote (ou cette équipe) ; vide si le temps n'est pas parmi ceux qu'on garde */
  id: string;
  /** 1 = premier */
  rank: number;
}
/** Partie valable mais pas classée : déjà là sous un autre nom, ou trop de lignes ouvertes par ce visiteur. */
export class NotRanked extends Error {
  constructor(readonly reason: 'copy' | 'quota') {
    super(reason);
  }
}

/** Ligne du fichier : l'entrée publique, plus de quoi reconnaître une copie. */
type Row = ScoreEntry & { print?: string };
/** `stamp` change dès que le fichier est modifié, par nous ou par quelqu'un d'autre. */
interface Board {
  stamp: string;
  rows: Promise<Row[]>;
}

const GHOST_ID = /^[a-z0-9]{16}$/;
const newId = (): string => BigInt(`0x${randomBytes(12).toString('hex')}`).toString(36).padStart(16, '0').slice(-16);

/** Une ligne par (pseudo, moto) ; en équipe, l'ordre des deux joueurs ne compte pas. */
export function ownerKey(names: string[], bikes: BikeId[]): string {
  return JSON.stringify(names.map((n, i) => `${n.normalize('NFC').toLowerCase()}\n${bikes[i]}`).sort());
}
const better = (a: Pick<ScoreEntry, 'ticks' | 'faults'>, b: Pick<ScoreEntry, 'ticks' | 'faults'>): boolean =>
  a.ticks !== b.ticks ? a.ticks < b.ticks : a.faults < b.faults;
/** À égalité parfaite, le premier à avoir réalisé le temps reste devant. */
const byRank = (a: ScoreEntry, b: ScoreEntry): number => a.ticks - b.ticks || a.faults - b.faults || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
/** Relit une entrée du disque ; null si elle a été abîmée ou modifiée à la main de travers. */
function readEntry(v: unknown): Row | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const { id, names, bikes, ticks, faults, at, print } = o;
  if (typeof id !== 'string' || !GHOST_ID.test(id) || !count(ticks) || !count(faults)) return null;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
  if (!Array.isArray(names) || !Array.isArray(bikes) || names.length !== bikes.length || !names.length || names.length > 2) return null;
  if (!bikes.every((b) => BIKE_IDS.includes(b as BikeId))) return null;
  return { id, names: names.map((n) => cleanName(n)), bikes: bikes as BikeId[], ticks, faults, at, ...(typeof print === 'string' && { print }) };
}

const stampOf = (s: Stats): string => `${s.ino}-${s.size}-${s.mtimeMs}`;

/**
 * Écrit à côté puis renomme : une coupure de courant laisse l'ancien fichier ou le nouveau, jamais un demi.
 * Renvoie la marque du fichier écrit.
 */
async function writeAtomic(path: string, text: string): Promise<string> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const f = await open(tmp, 'w', 0o640);
    let stamp: string;
    try {
      await f.writeFile(text);
      await f.sync();
      stamp = stampOf(await f.stat());
    } finally {
      await f.close();
    }
    await rename(tmp, path);
    return stamp;
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export class ScoreStore {
  private readonly boards = new Map<string, Board>();
  /** les écritures se suivent : deux scores simultanés ne peuvent pas s'écraser */
  private writing: Promise<unknown> = Promise.resolve();
  private readonly scoresDir: string;
  private readonly ghostsDir: string;

  constructor(dataDir: string) {
    this.scoresDir = join(dataDir, 'scores');
    this.ghostsDir = join(dataDir, 'ghosts');
  }

  /** Crée les dossiers et vérifie qu'on peut y écrire : mieux vaut l'apprendre au démarrage. */
  async init(): Promise<void> {
    for (const dir of [this.scoresDir, this.ghostsDir]) {
      await mkdir(dir, { recursive: true });
      for (const f of await readdir(dir)) if (f.endsWith('.tmp')) await rm(join(dir, f), { force: true });
    }
    const probe = join(this.scoresDir, 'essai');
    await writeAtomic(probe, '');
    await rm(probe, { force: true });
  }

  async list(level: string, hash: string): Promise<ScoreEntry[]> {
    return (await this.board(this.file(level, hash))).slice(0, LISTED).map(({ print: _, ...entry }) => entry);
  }

  /** `mayOpen` n'est consulté que si la partie ouvre une ligne de plus. Lève NotRanked si elle n'est pas classée. */
  add(level: string, hash: string, run: Run, mayOpen: () => boolean = () => true): Promise<Placed> {
    const job = this.writing.then(() => this.insert(this.file(level, hash), { level, hash }, run, mayOpen));
    this.writing = job.catch(() => undefined);
    return job;
  }

  async ghost(id: string): Promise<GhostData | null> {
    if (!GHOST_ID.test(id)) return null;
    try {
      const g = JSON.parse(await readFile(this.ghostFile(id), 'utf8')) as GhostData;
      return Array.isArray(g.tracks) && g.id === id ? g : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`[scores] fantôme ${id} illisible :`, (e as Error).message);
      return null;
    }
  }

  /** Attend la fin des écritures en cours. */
  async flush(): Promise<void> {
    await this.writing;
  }

  private file(level: string, hash: string): string {
    return join(this.scoresDir, `${level}.${hash}.json`);
  }

  private ghostFile(id: string): string {
    return join(this.ghostsDir, `${id}.json`);
  }

  private async board(file: string): Promise<Row[]> {
    const stamp = await stat(file).then(stampOf, (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return '';
      throw e;
    });
    let b = this.boards.get(file);
    if (b?.stamp !== stamp) {
      const fresh = { stamp, rows: this.load(file, b?.rows) };
      this.boards.set(file, (b = fresh));
      // une erreur de lecture passagère ne doit pas être mémorisée
      fresh.rows.catch(() => this.boards.get(file) === fresh && this.boards.delete(file));
    }
    return b.rows;
  }

  /** `before` : ce qu'on savait de ce fichier, s'il a changé pendant que le jeu tourne. */
  private async load(file: string, before?: Promise<Row[]>): Promise<Row[]> {
    // quelqu'un est en train de l'enregistrer, ou a oublié une virgule : il sera relu au prochain changement
    const keep = (e: unknown, rows: Promise<Row[]>): Promise<Row[]> => {
      console.error(`[scores] ${file} est illisible, le classement d'avant reste affiché (${(e as Error).message})`);
      return rows;
    };
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      if (before) return keep(e, before);
      throw e;
    }
    try {
      const raw = (JSON.parse(text) as { entries?: unknown }).entries;
      if (!Array.isArray(raw)) throw new Error('liste absente');
      const entries = raw.map(readEntry).filter((e) => e !== null);
      if (entries.length !== raw.length) console.error(`[scores] ${file} : ${raw.length - entries.length} ligne(s) illisible(s) ignorée(s)`);
      return entries.sort(byRank).slice(0, KEPT);
    } catch (e) {
      if (before) return keep(e, before);
      // on met le fichier de côté au lieu de l'écraser : il reste réparable à la main
      const aside = `${file}.abime-${Date.now()}`;
      await rename(file, aside);
      console.error(`[scores] fichier illisible mis de côté : ${aside} (${(e as Error).message})`);
      return [];
    }
  }

  private async insert(file: string, board: { level: string; hash: string }, run: Run, mayOpen: () => boolean): Promise<Placed> {
    const old = await this.board(file);
    const key = ownerKey(run.names, run.bikes);
    const mine = old.find((e) => ownerKey(e.names, e.bikes) === key);
    if (mine && !better(run, mine)) return { id: mine.id, rank: old.indexOf(mine) + 1 };
    // les fantômes sont publics : renvoyer celui d'un autre donnerait son temps à n'importe qui
    if (old.some((e) => e.print === run.print)) throw new NotRanked('copy');

    const { names, bikes, ticks, faults, print } = run;
    const entry: Row = { id: newId(), names, bikes, ticks, faults, at: new Date().toISOString(), print };
    const all = [...old.filter((e) => e !== mine), entry].sort(byRank);
    const kept = all.slice(0, KEPT);
    if (!kept.includes(entry)) return { id: '', rank: all.length };
    if (!mine && !mayOpen()) throw new NotRanked('quota');

    // ordre voulu : à aucun moment le classement ne désigne un fantôme absent
    const ghost: GhostData = { id: entry.id, names, bikes, tracks: run.tracks, ticks };
    await writeAtomic(this.ghostFile(entry.id), JSON.stringify(ghost));
    let stamp: string;
    try {
      stamp = await writeAtomic(file, `${JSON.stringify({ ...board, entries: kept }, null, 1)}\n`);
    } catch (e) {
      await rm(this.ghostFile(entry.id), { force: true });
      throw e;
    }
    this.boards.set(file, { stamp, rows: Promise.resolve(kept) });
    for (const gone of [...(mine ? [mine] : []), ...all.slice(KEPT)]) await rm(this.ghostFile(gone.id), { force: true });
    return { id: entry.id, rank: kept.indexOf(entry) + 1 };
  }
}

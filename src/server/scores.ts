/**
 * Classements sur disque : un fichier JSON par niveau et par version du niveau, plus un fichier par
 * fantôme. Une nouvelle version du niveau change son empreinte, donc commence un nouveau fichier :
 * les anciens temps ne sont jamais mélangés ni détruits.
 * Contenu enregistré : pseudos, motos, temps, fautes, date et entrées du pilote. Jamais d'adresse IP.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { GhostData, ScoreEntry } from '../shared/api';
import { BIKE_IDS } from '../shared/bikes';
import { cleanName } from '../shared/cosmetics';
import type { BikeId } from '../shared/types';

export const KEPT = 100;
export const LISTED = 50;

export interface Run {
  names: string[];
  bikes: BikeId[];
  ticks: number;
  faults: number;
  tracks: string[];
}
export interface Placed {
  /** entrée retenue pour ce pilote (ou cette équipe) ; vide si le temps n'entre pas dans les 100 premiers */
  id: string;
  /** 1 = premier */
  rank: number;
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
function readEntry(v: unknown): ScoreEntry | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const { id, names, bikes, ticks, faults, at } = o;
  if (typeof id !== 'string' || !GHOST_ID.test(id) || !count(ticks) || !count(faults)) return null;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
  if (!Array.isArray(names) || !Array.isArray(bikes) || names.length !== bikes.length || !names.length || names.length > 2) return null;
  if (!bikes.every((b) => BIKE_IDS.includes(b as BikeId))) return null;
  return { id, names: names.map((n) => cleanName(n)), bikes: bikes as BikeId[], ticks, faults, at };
}

/** Écrit à côté puis renomme : une coupure de courant laisse l'ancien fichier ou le nouveau, jamais un demi. */
async function writeAtomic(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const f = await open(tmp, 'w', 0o640);
    try {
      await f.writeFile(text);
      await f.sync();
    } finally {
      await f.close();
    }
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export class ScoreStore {
  private readonly boards = new Map<string, Promise<ScoreEntry[]>>();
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
    return (await this.board(level, hash)).slice(0, LISTED);
  }

  add(level: string, hash: string, run: Run): Promise<Placed> {
    const job = this.writing.then(() => this.insert(level, hash, run));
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

  private board(level: string, hash: string): Promise<ScoreEntry[]> {
    const file = this.file(level, hash);
    let b = this.boards.get(file);
    if (!b) {
      b = this.load(file);
      this.boards.set(file, b);
      // une erreur de lecture passagère ne doit pas être mémorisée
      b.catch(() => this.boards.delete(file));
    }
    return b;
  }

  private async load(file: string): Promise<ScoreEntry[]> {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    try {
      const raw = (JSON.parse(text) as { entries?: unknown }).entries;
      if (!Array.isArray(raw)) throw new Error('liste absente');
      const entries = raw.map(readEntry).filter((e) => e !== null);
      if (entries.length !== raw.length) console.error(`[scores] ${file} : ${raw.length - entries.length} ligne(s) illisible(s) ignorée(s)`);
      return entries.sort(byRank).slice(0, KEPT);
    } catch (e) {
      // on met le fichier de côté au lieu de l'écraser : il reste réparable à la main
      const aside = `${file}.abime-${Date.now()}`;
      await rename(file, aside);
      console.error(`[scores] fichier illisible mis de côté : ${aside} (${(e as Error).message})`);
      return [];
    }
  }

  private async insert(level: string, hash: string, run: Run): Promise<Placed> {
    const old = await this.board(level, hash);
    const key = ownerKey(run.names, run.bikes);
    const mine = old.find((e) => ownerKey(e.names, e.bikes) === key);
    if (mine && !better(run, mine)) return { id: mine.id, rank: old.indexOf(mine) + 1 };

    const entry: ScoreEntry = { id: newId(), names: run.names, bikes: run.bikes, ticks: run.ticks, faults: run.faults, at: new Date().toISOString() };
    const all = [...old.filter((e) => e !== mine), entry].sort(byRank);
    const kept = all.slice(0, KEPT);
    if (!kept.includes(entry)) return { id: '', rank: all.length };

    // ordre voulu : à aucun moment le classement ne désigne un fantôme absent
    const ghost: GhostData = { id: entry.id, names: entry.names, bikes: entry.bikes, tracks: run.tracks, ticks: entry.ticks };
    await writeAtomic(this.ghostFile(entry.id), JSON.stringify(ghost));
    try {
      await writeAtomic(this.file(level, hash), `${JSON.stringify({ level, hash, entries: kept }, null, 1)}\n`);
    } catch (e) {
      await rm(this.ghostFile(entry.id), { force: true });
      throw e;
    }
    this.boards.set(this.file(level, hash), Promise.resolve(kept));
    for (const gone of [...(mine ? [mine] : []), ...all.slice(KEPT)]) await rm(this.ghostFile(gone.id), { force: true });
    return { id: entry.id, rank: kept.indexOf(entry) + 1 };
  }
}

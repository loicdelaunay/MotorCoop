import type { IncomingMessage, ServerResponse } from 'node:http';
import { levelHash, type ScoreAccepted, type ScoreList, type ScoreMode } from '../shared/api';
import { BIKE_IDS } from '../shared/bikes';
import { cleanName } from '../shared/cosmetics';
import { LEVELS } from '../shared/levels';
import { TICK_RATE, type BikeId } from '../shared/types';
import type { Config } from './config';
import { BodyTooLarge, originAllowed, readBody, sendError, sendJson } from './http';
import { RateLimiter } from './ratelimit';
import { clientAddress } from './rooms';
import { NotRanked, ScoreStore, type Placed } from './scores';
import { Verifier } from './verifier';

/**
 * Pire cas honnête : deux joueurs à la manette analogique dont l'entrée change à chaque tick
 * pendant une demi-heure, soit moins de 600 Ko chacun une fois encodée.
 */
export const MAX_BODY = 1280 * 1024;
/** Le jeu coupe à 14 caractères. Il faut borner avant normalize(), dont le coût est quadratique sur les accents empilés. */
const MAX_NAME = 64;

/** Les empreintes sont calculées une fois : les niveaux ne changent pas pendant la vie du serveur. */
const BOARDS = new Map(LEVELS.map((l) => [l.id, { hash: levelHash(l), mode: (l.kind === 'race' ? 'solo' : 'duo') as ScoreMode }]));

export interface ApiOptions extends Pick<Config, 'dataDir' | 'trustProxy' | 'allowedOrigins'> {
  version: string;
  roomStats(): { rooms: number; clients: number };
  /** remplacé dans les tests */
  verifier?: Verifier;
}

interface Submission {
  level: string;
  hash: string;
  names: string[];
  bikes: BikeId[];
  tracks: string[];
}

/** Vérifie la forme de l'envoi. Les temps qu'il pourrait contenir ne sont même pas lus. */
function parseSubmission(text: string): Submission | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const { level, hash, names, bikes, tracks } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof level !== 'string' || typeof hash !== 'string') return null;
  if (!Array.isArray(names) || !Array.isArray(bikes) || !Array.isArray(tracks)) return null;
  const n = tracks.length;
  if (n < 1 || n > 2 || names.length !== n || bikes.length !== n) return null;
  if (!names.every((s) => typeof s === 'string' && s.length <= MAX_NAME) || !bikes.every((b) => BIKE_IDS.includes(b as BikeId))) return null;
  if (!tracks.every((t) => typeof t === 'string' && /^[\w-]+$/.test(t))) return null;
  return {
    level,
    hash,
    // les caractères invisibles (sens d'écriture, largeur nulle) serviraient à usurper un pseudo
    names: names.map((s: string) => cleanName(s.normalize('NFC').replace(/\p{C}/gu, ''))),
    bikes: bikes as BikeId[],
    tracks: tracks as string[],
  };
}

/**
 * Durée d'une piste en ticks, sans la décoder : dix minutes sans bouger tiennent en sept caractères, la taille
 * de l'envoi ne dit donc rien du calcul demandé. Une piste abîmée donne un nombre quelconque, le rejeu la refusera.
 */
export function trackTicks(track: string): number {
  const bytes = Buffer.from(track, 'base64url');
  let ticks = 0;
  for (let p = 0; p < bytes.length; ) {
    // une durée puis une entrée, sept bits par octet et quatre octets au plus (voir decodeTrack)
    for (let weight = 1; weight < 2 ** 28; weight *= 128) {
      const b = bytes[p++] ?? 0;
      ticks += (b & 127) * weight;
      if (b < 128) break;
    }
    while (bytes[p++] > 127);
  }
  return ticks;
}

/** Réserve de temps de jeu d'un visiteur : deux parties des plus longues. */
const PLAY_BURST = 60 * 60 * TICK_RATE;

export class Api {
  private readonly store: ScoreStore;
  private readonly verifier: Verifier;
  /** une partie dure au moins dix secondes : dix envois d'avance puis un toutes les six secondes */
  private readonly submits = new RateLimiter(10, 10);
  private readonly reads = new RateLimiter(60, 120);
  /**
   * Ticks de jeu à rejouer. Personne ne joue plus vite que le temps réel : trois minutes rendues par minute
   * suffisent à plusieurs joueurs derrière la même adresse, et n'occupent que quelques centièmes d'un cœur.
   */
  private readonly play = new RateLimiter(PLAY_BURST, 3 * 60 * TICK_RATE);
  /** lignes ouvertes par visiteur et par niveau, douze par jour : un tricheur ne remplit pas un classement seul */
  private readonly lines = new RateLimiter(12, 12 / (24 * 60));
  /** vérifications en attente par visiteur, pour que personne n'occupe toute la file */
  private readonly pending = new Map<string, number>();
  private readonly started = Date.now();

  constructor(private readonly o: ApiOptions) {
    this.store = new ScoreStore(o.dataDir);
    this.verifier = o.verifier ?? new Verifier();
  }

  init(): Promise<void> {
    return this.store.init();
  }

  async close(): Promise<void> {
    await this.verifier.close();
    await this.store.flush();
  }

  /** `path` commence par /api/. */
  async handle(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams): Promise<void> {
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (path === '/api/health') return read ? this.health(res) : this.wrongMethod(res, 'GET, HEAD');
    const ghost = /^\/api\/ghost\/([^/]+)$/.exec(path);
    if (path !== '/api/scores' && !ghost) return sendError(res, 'not-found');

    if (req.method === 'POST' && !ghost) return this.submit(req, res);
    if (!read) return this.wrongMethod(res, ghost ? 'GET, HEAD' : 'GET, HEAD, POST');
    if (limited(res, this.reads.take(clientAddress(req, this.o.trustProxy)))) return;
    return ghost ? this.ghost(res, ghost[1]) : this.scores(res, query);
  }

  private wrongMethod(res: ServerResponse, allow: string): void {
    sendError(res, 'invalid', 405, { Allow: allow });
  }

  private health(res: ServerResponse): void {
    sendJson(res, 200, {
      ok: true,
      version: this.o.version,
      uptime: Math.round((Date.now() - this.started) / 1000),
      levels: BOARDS.size,
      checking: this.verifier.load,
      ...this.o.roomStats(),
    });
  }

  private async scores(res: ServerResponse, query: URLSearchParams): Promise<void> {
    const level = query.get('level') ?? '';
    const board = BOARDS.get(level);
    if (!board) return sendError(res, 'not-found');
    const mode = query.get('mode') ?? board.mode;
    if (mode !== 'solo' && mode !== 'duo') return sendError(res, 'invalid');
    // un niveau n'a qu'un classement ; demander l'autre mode n'est pas une erreur, il est vide
    const entries = mode === board.mode ? await this.store.list(level, board.hash) : [];
    sendJson(res, 200, { level, hash: board.hash, mode, entries } satisfies ScoreList, { 'Cache-Control': 'no-cache' });
  }

  private async ghost(res: ServerResponse, id: string): Promise<void> {
    const g = await this.store.ghost(id);
    if (!g) return sendError(res, 'not-found');
    // un fantôme ne change jamais : un meilleur temps reçoit un nouvel identifiant
    sendJson(res, 200, g, { 'Cache-Control': 'private, max-age=86400' });
  }

  private async submit(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!originAllowed(req, this.o.allowedOrigins)) return sendError(res, 'invalid', 403);
    const who = clientAddress(req, this.o.trustProxy);
    if (limited(res, this.submits.take(who))) return;
    let text: string;
    try {
      text = (await readBody(req, MAX_BODY)).toString('utf8');
    } catch (e) {
      if (!(e instanceof BodyTooLarge)) return; // connexion perdue : plus personne à qui répondre
      return sendError(res, 'invalid', 413);
    }
    const s = parseSubmission(text);
    if (!s) return sendError(res, 'invalid');
    const board = BOARDS.get(s.level);
    if (!board) return sendError(res, 'not-found');
    if (s.hash !== board.hash) return sendError(res, 'outdated');
    // les courses se classent seul, les niveaux d'entraide et mixtes à deux
    if (s.tracks.length !== (board.mode === 'solo' ? 1 : 2)) return sendError(res, 'invalid');

    const waiting = this.pending.get(who) ?? 0;
    if (waiting >= 2) return sendError(res, 'rate-limited', 429, { 'Retry-After': '10' });
    if (limited(res, this.play.take(who, undefined, Math.min(PLAY_BURST, Math.max(...s.tracks.map(trackTicks)))))) return;
    this.pending.set(who, waiting + 1);
    try {
      const r = await this.verifier.verify({ level: s.level, bikes: s.bikes, tracks: s.tracks }, this.play.used(who));
      if (!r.ok) {
        if (r.reason === 'invalid' || r.reason === 'not-finished') return sendError(res, r.reason);
        if (r.reason === 'busy') return sendError(res, 'rate-limited', 503, { 'Retry-After': '20' });
        console.error(`[scores] vérification abandonnée sur ${s.level} (${r.reason})`);
        return sendError(res, 'server');
      }
      const run = { names: s.names, bikes: s.bikes, ticks: r.ticks, faults: r.faults, tracks: r.tracks, print: r.print };
      let wait = 0;
      let placed: Placed;
      try {
        placed = await this.store.add(s.level, board.hash, run, () => (wait = this.lines.take(`${s.level} ${who}`)) === 0);
      } catch (e) {
        if (!(e instanceof NotRanked)) throw e;
        if (!limited(res, wait)) sendError(res, 'invalid');
        return;
      }
      sendJson(res, 200, { ...placed, ticks: r.ticks, faults: r.faults } satisfies ScoreAccepted);
    } finally {
      const left = (this.pending.get(who) ?? 1) - 1;
      if (left > 0) this.pending.set(who, left);
      else this.pending.delete(who);
    }
  }
}

/** Répond « plus tard » si le visiteur doit attendre `wait` secondes ; false s'il peut continuer. */
function limited(res: ServerResponse, wait: number): boolean {
  if (wait > 0) sendError(res, 'rate-limited', 429, { 'Retry-After': String(wait) });
  return wait > 0;
}

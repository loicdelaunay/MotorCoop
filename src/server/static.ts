/** Fichiers du jeu : types, cache, compression précalculée, reprises de lecture (Range). */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { sendText } from './http';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.binarypb': 'application/octet-stream',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

/** Nom produit par Vite : « assets/index-Bx3f9aKq.js ». Les images du jeu vivent dans des sous-dossiers. */
const HASHED = /^\/assets\/[^/]+-[\w-]{8}\.\w+$/;

export function cacheControl(path: string): string {
  if (HASHED.test(path)) return 'public, max-age=31536000, immutable';
  // une police gardée un mois de trop se lit quand même, et la redemander retarderait le texte
  if (path.endsWith('.woff2')) return 'public, max-age=2592000';
  // Le reste a un nom fixe et un contenu qui va avec d'autres fichiers : images et leurs tailles dans le
  // manifeste, WebAssembly de la webcam et son chargeur. Le navigateur les garde mais redemande à chaque
  // fois s'ils ont changé, sinon une mise à jour du jeu mélangerait deux versions.
  return 'no-cache';
}

/** Chemin relatif sûr, ou null. Tout ce qui sort du dossier, est caché ou ambigu est refusé. */
export function safePath(path: string): string | null {
  if (path.includes('\0') || path.includes('\\')) return null;
  const parts = path.split('/').slice(1);
  if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html';
  if (parts.some((p) => p === '' || p.startsWith('.'))) return null;
  // les variantes compressées ne sont servies que par négociation
  return /\.(br|gz)$/.test(path) ? null : parts.join('/');
}

/** Encodages acceptés par le navigateur, du plus compact au moins compact. */
function acceptedEncodings(header: string | string[] | undefined): ('br' | 'gzip')[] {
  const q = new Map<string, number>();
  for (const part of String(header ?? '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    const weight = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
    q.set(name, weight === undefined ? 1 : Number(weight));
  }
  const any = q.get('*') ?? 0;
  return (['br', 'gzip'] as const).filter((e) => (q.get(e) ?? any) > 0);
}

interface Opened {
  file: FileHandle;
  size: number;
  mtimeMs: number;
}
/** Ouvre puis mesure le même descripteur : une mise à jour du jeu ne peut pas mélanger deux versions. */
async function openFile(path: string): Promise<Opened | null> {
  let file: FileHandle;
  try {
    // O_NOFOLLOW : un lien symbolique glissé dans dist ne donne accès à rien
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' || code === 'ENAMETOOLONG') return null;
    throw e;
  }
  const s = await file.stat();
  if (s.isFile()) return { file, size: s.size, mtimeMs: s.mtimeMs };
  await file.close();
  return null;
}

const prints = new Map<string, { mtimeMs: number; size: number; print: Promise<string> }>();
/**
 * Empreinte du contenu, calculée une fois par fichier. La date ne suffit pas : la construction du jeu la
 * change partout, et chaque mise à jour ferait retélécharger 50 Mo qui n'ont pas bougé.
 */
function contentPrint(path: string, f: Opened): Promise<string> {
  const known = prints.get(path);
  if (known?.mtimeMs === f.mtimeMs && known.size === f.size) return known.print;
  const print = (async () => {
    const h = createHash('sha256');
    for await (const chunk of f.file.createReadStream({ start: 0, autoClose: false })) h.update(chunk as Buffer);
    return h.digest('base64url').slice(0, 22);
  })();
  const entry = { mtimeMs: f.mtimeMs, size: f.size, print };
  prints.set(path, entry);
  // une lecture ratée ne doit pas être mémorisée
  print.catch(() => prints.get(path) === entry && prints.delete(path));
  return print;
}

/** « bytes=a-b » → bornes incluses ; null = pas de plage exploitable ; 'out' = hors du fichier. */
export function parseRange(header: string | undefined, size: number): [number, number] | null | 'out' {
  // plusieurs plages à la fois : la norme autorise à répondre par le fichier entier
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    const n = Math.min(Number(m[2]), size);
    return n === 0 ? 'out' : [size - n, size - 1];
  }
  const from = Number(m[1]);
  const to = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (m[2] !== '' && Number(m[2]) < from) return null;
  return from >= size ? 'out' : [from, to];
}

export async function serveStatic(req: IncomingMessage, res: ServerResponse, root: string, path: string): Promise<void> {
  const rel = safePath(path);
  const type = rel === null ? undefined : TYPES[extname(rel).toLowerCase()];
  if (rel === null || type === undefined) return sendText(res, 404, 'Introuvable.');

  const full = join(root, rel);
  const wantsRange = req.headers.range !== undefined;
  let encoding: 'br' | 'gzip' | null = null;
  let from = full;
  let f: Opened | null = null;
  // une plage porte sur le fichier d'origine : on ne la mélange pas avec la compression
  if (!wantsRange)
    for (const e of acceptedEncodings(req.headers['accept-encoding'])) {
      const packed = `${full}.${e === 'br' ? 'br' : 'gz'}`;
      f = await openFile(packed);
      if (f) {
        encoding = e;
        from = packed;
        break;
      }
    }
  f ??= await openFile(full);
  if (!f) return sendText(res, 404, 'Introuvable.');

  try {
    const etag = `"${await contentPrint(from, f)}"`;
    const modified = Math.floor(f.mtimeMs / 1000) * 1000;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', cacheControl(`/${rel}`));
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', new Date(modified).toUTCString());
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Accept-Ranges', 'bytes');

    if (notModified(req, etag, modified)) {
      res.writeHead(304).end();
      return;
    }
    let range: [number, number] | null = null;
    const ifRange = req.headers['if-range'];
    if (wantsRange && (ifRange === undefined || ifRange === etag || Date.parse(String(ifRange)) === modified)) {
      const r = parseRange(req.headers.range, f.size);
      if (r === 'out') {
        res.writeHead(416, { 'Content-Range': `bytes */${f.size}`, 'Content-Length': 0 }).end();
        return;
      }
      range = r;
    }
    if (encoding) res.setHeader('Content-Encoding', encoding);
    if (range) res.setHeader('Content-Range', `bytes ${range[0]}-${range[1]}/${f.size}`);
    res.setHeader('Content-Length', range ? range[1] - range[0] + 1 : f.size);
    res.writeHead(range ? 206 : 200);
    if (req.method === 'HEAD' || f.size === 0) {
      res.end();
      return;
    }
    await pipeline(f.file.createReadStream({ start: range?.[0] ?? 0, end: range?.[1] ?? f.size - 1, autoClose: false }), res);
  } catch (e) {
    // le joueur a fermé l'onglet ou changé de page pendant le téléchargement : rien d'anormal
    if ((e as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') throw e;
  } finally {
    await f.file.close();
  }
}

function notModified(req: IncomingMessage, etag: string, modified: number): boolean {
  const match = req.headers['if-none-match'];
  if (match !== undefined) {
    // nginx affaiblit l'ETag (préfixe W/) quand il recompresse : la comparaison faible l'accepte
    return match.trim() === '*' || match.split(',').some((t) => t.trim().replace(/^W\//, '') === etag);
  }
  const since = Date.parse(req.headers['if-modified-since'] ?? '');
  return Number.isFinite(since) && modified <= since;
}

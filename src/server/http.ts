/** Petits outils HTTP communs au statique, à l'API et aux salons. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiError } from '../shared/api';

export type Route = { type: 'path'; path: string; query: URLSearchParams } | { type: 'redirect'; to: string } | { type: 'bad' };

/**
 * Ramène l'URL reçue à un chemin interne, que nginx ait retiré le préfixe public ou non :
 * « /moto-coop/api/health », « /api/health » et « //api/health » désignent la même chose.
 * « /moto-coop » sans barre finale est redirigé, sinon le navigateur résoudrait les URL relatives
 * du jeu à la racine du domaine, chez une autre application.
 */
export function route(url: string | undefined, basePath: string): Route {
  if (!url?.startsWith('/')) return { type: 'bad' };
  const cut = url.indexOf('?');
  const search = cut < 0 ? '' : url.slice(cut);
  let path: string;
  try {
    path = decodeURIComponent(cut < 0 ? url : url.slice(0, cut));
  } catch {
    return { type: 'bad' };
  }
  path = path.replace(/^\/+/, '/');
  if (basePath) {
    if (path === basePath) return { type: 'redirect', to: `${basePath}/${search}` };
    if (path.startsWith(`${basePath}/`)) path = path.slice(basePath.length).replace(/^\/+/, '/');
  }
  return { type: 'path', path, query: new URLSearchParams(search) };
}

const HOST = /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:]+\](:\d{1,5})?$/i;

/** Domaine vu par le navigateur, ou null s'il est absent ou suspect (il finit dans la CSP). */
export function publicHost(req: IncomingMessage): string | null {
  const h = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    .split(',')[0]
    .trim();
  return HOST.test(h) ? h.toLowerCase() : null;
}

/**
 * Refuse les écritures et les salons demandés par un autre site. Un client sans en-tête Origin
 * (curl, supervision) passe : il n'agit au nom d'aucun visiteur, et le serveur n'a pas de cookie.
 */
export function originAllowed(req: IncomingMessage, allowed: string[]): boolean {
  const origin = req.headers.origin;
  if (origin === undefined || req.headers['sec-fetch-site'] === 'same-origin') return true;
  if (allowed.includes(origin)) return true;
  return URL.canParse(origin) && new URL(origin).host.toLowerCase() === publicHost(req);
}

/**
 * Politique de contenu. Chaque ouverture correspond à un besoin réel du jeu :
 * - wasm-unsafe-eval : Rapier et MediaPipe sont en WebAssembly ;
 * - blob: en script et worker : AudioWorklet et workers de PixiJS créés à la volée ;
 * - data: et blob: en image et en connexion : visages webcam (data URL) relus par PixiJS via fetch ;
 * - ws/wss vers notre propre domaine : les anciens Safari n'incluent pas les WebSockets dans 'self' ;
 * - styles en ligne : l'interface pose des styles calculés. Aucun script en ligne n'est accepté.
 */
export function contentSecurityPolicy(host: string | null): string {
  const sockets = host ? ` ws://${host} wss://${host}` : '';
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' blob:",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' data: blob:${sockets}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

export function securityHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('Content-Security-Policy', contentSecurityPolicy(publicHost(req)));
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

const STATUS: Record<ApiError['error'], number> = {
  invalid: 400,
  'not-found': 404,
  outdated: 409,
  'not-finished': 422,
  'rate-limited': 429,
  server: 500,
};
export function sendError(res: ServerResponse, error: ApiError['error'], status = STATUS[error], headers: Record<string, string> = {}): void {
  sendJson(res, status, { error } satisfies ApiError, headers);
}

export function sendText(res: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

export class BodyTooLarge extends Error {}

/**
 * Lit le corps sans jamais garder plus de `limit` octets en mémoire. Le surplus continue d'être lu
 * et jeté : couper la connexion en plein envoi empêcherait le navigateur de recevoir notre refus.
 */
export function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        chunks.length = 0;
        reject(new BodyTooLarge());
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    // une connexion coupée en plein envoi n'émet ni 'end' ni toujours 'error'
    req.on('close', () => reject(new Error('envoi interrompu')));
  });
}

/** Assemble le serveur : statique, API et salons sur un seul port. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { Api, type ApiOptions } from './api';
import type { Config } from './config';
import { originAllowed, route, securityHeaders, sendError, sendText } from './http';
import { attachRooms } from './rooms';
import { serveStatic } from './static';

export interface AppOptions {
  version?: string;
  verifier?: ApiOptions['verifier'];
}
export interface App {
  server: Server;
  close(): Promise<void>;
}

export async function createApp(config: Config, o: AppOptions = {}): Promise<App> {
  /**
   * Les salons écoutent un serveur interne qui n'ouvre aucun port : il ne reçoit que les demandes
   * déjà contrôlées et ramenées à « /ws ». La règle d'origine (même domaine, ou liste) est ainsi la
   * même pour les salons et pour les scores, et la liste passée au module réseau reste vide.
   */
  const gate = createServer();
  const rooms = attachRooms(gate, {
    path: '/ws',
    maxRooms: config.maxRooms,
    origins: [],
    trustProxy: config.trustProxy,
    stun: config.stunUrls,
  });
  const api = new Api({
    dataDir: config.dataDir,
    trustProxy: config.trustProxy,
    allowedOrigins: config.allowedOrigins,
    version: o.version ?? 'dev',
    roomStats: () => rooms.stats(),
    verifier: o.verifier,
  });
  await api.init();

  const respond = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    securityHeaders(req, res);
    const r = route(req.url, config.basePath);
    if (r.type === 'bad') return sendText(res, 400, 'Adresse invalide.');
    if (r.type === 'redirect') return sendText(res, 308, 'Le jeu est un cran plus loin.', { Location: r.to });
    if (r.path.startsWith('/api/')) return api.handle(req, res, r.path, r.query);
    if (r.path === '/ws') return sendText(res, 426, 'Cette adresse attend un WebSocket.', { Upgrade: 'websocket' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Méthode refusée.', { Allow: 'GET, HEAD' });
    return serveStatic(req, res, config.clientDir, r.path);
  };

  const server = createServer(
    {
      // un client lent ne peut pas garder une connexion ouverte sans rien envoyer
      headersTimeout: 15_000,
      requestTimeout: 60_000,
      // plus long que les 60 s de nginx : c'est lui qui ferme, jamais nous au moment où il réutilise
      keepAliveTimeout: 65_000,
    },
    (req, res) => {
      respond(req, res).catch((e: unknown) => {
        console.error('[http]', req.method, e instanceof Error ? (e.stack ?? e.message) : e);
        if (res.headersSent) res.destroy();
        else sendError(res, 'server');
      });
    },
  );

  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    // sans cet écouteur, une coupure au mauvais moment deviendrait une exception non gérée
    socket.on('error', () => socket.destroy());
    const r = route(req.url, config.basePath);
    const refuse = (status: string): void => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    if (r.type !== 'path' || r.path !== '/ws') return refuse('404 Not Found');
    if (!originAllowed(req, config.allowedOrigins)) return refuse('403 Forbidden');
    const search = r.query.toString();
    req.url = `/ws${search ? `?${search}` : ''}`;
    gate.emit('upgrade', req, socket, head);
  });
  server.on('clientError', (_e, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    else socket.destroy();
  });

  let closing: Promise<void> | null = null;
  return {
    server,
    close() {
      closing ??= (async () => {
        const stopped = new Promise<void>((done) => server.close(() => done()));
        rooms.close();
        await api.close();
        server.closeIdleConnections();
        // ce qui reste (téléchargements, sockets muettes) n'a pas à retenir l'arrêt
        setTimeout(() => server.closeAllConnections(), 2_000).unref();
        await stopped;
      })();
      return closing;
    },
  };
}

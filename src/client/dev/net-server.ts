/** Serveur de salons seul, pour la page de démonstration : npx tsx src/client/dev/net-server.ts [port] */
import { createServer } from 'node:http';
import { attachRooms } from '../../server/rooms';

const port = Number(process.argv[2] ?? 8791);
const server = createServer((_q, r) => r.writeHead(404).end());
const rooms = attachRooms(server, { path: '/ws' });
server.listen(port, () => console.log(`salons sur ws://localhost:${port}/ws`));
process.on('SIGTERM', () => {
  rooms.close();
  server.close();
  server.closeAllConnections();
});

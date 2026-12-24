/**
 * Page de contrôle : exerce dans un vrai navigateur tout ce que la politique de sécurité (CSP) et le
 * serveur doivent laisser passer. À servir par le serveur du jeu, pas par Vite qui n'envoie pas de CSP.
 */
import 'pixi.js/unsafe-eval';
import { Application, Assets, Graphics, Sprite } from 'pixi.js';
import { levelHash, type GhostData, type ScoreAccepted, type ScoreList } from '@shared/api';
import { encodeTrack } from '@shared/input';
import { LEVELS } from '@shared/levels';
import { gameVersion } from '@shared/net/protocol';
import { initPhysics } from '@shared/sim/sim';
import { autopilot } from './server-autopilot';

// la page vit dans dev/ : le jeu, lui, est un dossier plus haut
const at = (path: string): string => new URL(`../${path}`, document.baseURI).href;
const rows = document.getElementById('rows')!;
const violations: string[] = [];
document.addEventListener('securitypolicyviolation', (e) => violations.push(`${e.effectiveDirective} → ${e.blockedURI}`));

let failed = 0;
async function check(name: string, run: () => Promise<string>): Promise<void> {
  const tr = rows.appendChild(document.createElement('tr'));
  const [state, label, detail] = [0, 1, 2].map(() => tr.appendChild(document.createElement('td')));
  label.textContent = name;
  state.textContent = 'En cours';
  try {
    detail.textContent = await Promise.race([run(), new Promise<never>((_, no) => setTimeout(() => no(new Error('pas de réponse après 20 s')), 20_000))]);
    tr.dataset.state = 'ok';
    state.textContent = 'Correct';
  } catch (e) {
    failed++;
    detail.textContent = e instanceof Error ? e.message : String(e);
    tr.dataset.state = 'ko';
    state.textContent = 'Échec';
  }
}
function must(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(at(path), init);
  must(r.ok, `${path} a répondu ${r.status} : ${await r.clone().text()}`);
  return (await r.json()) as T;
};
const fromWorker = (w: Worker): Promise<string> =>
  new Promise((ok, no) => {
    w.onmessage = (e: MessageEvent<string>) => ok(e.data);
    w.onerror = (e) => no(new Error(e.message || 'worker refusé'));
  }).finally(() => w.terminate()) as Promise<string>;
const blobUrl = (code: string): string => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));

await check('Politique de sécurité', async () => {
  const csp = (await fetch(location.href)).headers.get('content-security-policy');
  must(csp, 'aucune CSP : cette page doit être servie par le serveur du jeu');
  must(!/script-src[^;]*'unsafe-(inline|eval)'/.test(csp), 'la CSP autorise les scripts en ligne');
  return csp;
});
await check('Script en ligne refusé', async () => {
  const s = document.createElement('script');
  s.textContent = 'window.__pirate = true';
  document.head.append(s);
  await new Promise((r) => setTimeout(r, 50));
  must(!('__pirate' in window), 'un script injecté a été exécuté');
  must(violations.length === 1, 'le blocage n’a pas été signalé');
  violations.length = 0; // celui-ci était voulu
  return 'bloqué par le navigateur, comme prévu';
});
await check('État du serveur', async () => JSON.stringify(await json('api/health')));
await check('WebAssembly', async () => {
  await initPhysics();
  return 'Rapier chargé dans la page';
});
await check('Worker du jeu', () => fromWorker(new Worker(new URL('./server.worker.ts', import.meta.url), { type: 'module' })));
await check('Worker créé à la volée', () => fromWorker(new Worker(blobUrl('postMessage("blob: accepté")'))));
await check('AudioWorklet créé à la volée', async () => {
  const ctx = new OfflineAudioContext(1, 128, 48_000);
  await ctx.audioWorklet.addModule(blobUrl('registerProcessor("un",class extends AudioWorkletProcessor{process(i,[o]){o[0].fill(1);return false}})'));
  new AudioWorkletNode(ctx, 'un').connect(ctx.destination);
  must((await ctx.startRendering()).getChannelData(0)[5] === 1, 'le processeur n’a pas tourné');
  return 'blob: accepté, son calculé';
});
await check('PixiJS et image en data URL', async () => {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5fae6b';
  g.arc(48, 48, 44, 0, 7);
  g.fill();
  const app = new Application();
  await app.init({ width: 420, height: 120, background: 0x2c3f48, preference: 'webgl' });
  document.getElementById('scene')!.append(app.canvas);
  const face = new Sprite(await Assets.load({ src: c.toDataURL('image/png'), parser: 'loadTextures' }));
  face.position.set(12, 12);
  app.stage.addChild(face, new Graphics().roundRect(130, 30, 270, 60, 8).fill(0xdce4e0));
  app.render();
  return `rendu ${app.renderer.name}, texture ${face.texture.width} × ${face.texture.height}`;
});
await check('Polices', async () => {
  await document.fonts.load("800 44px 'Big Shoulders Stencil'");
  must(document.fonts.check("800 44px 'Big Shoulders Stencil'"), 'police absente');
  return `${[...document.fonts].filter((f) => f.status === 'loaded').length} fichiers chargés`;
});
await check('Musique par morceaux', async () => {
  const m = await json<{ music: Record<string, unknown> }>('assets/manifest.json');
  const name = Object.keys(m.music)[0];
  if (!name) return 'aucune musique livrée pour l’instant';
  const r = await fetch(at(`assets/music/${name}.mp3`), { headers: { range: 'bytes=0-1023' } });
  must(r.status === 206 && (await r.arrayBuffer()).byteLength === 1024, `réponse ${r.status} au lieu de 206`);
  return `${name}.mp3, ${r.headers.get('content-range')}`;
});
await check('Salon', async () => {
  const u = new URL(at('ws'));
  u.protocol = u.protocol.replace('http', 'ws');
  const ws = new WebSocket(u);
  const first = await new Promise<{ t: string; code: string }>((ok, no) => {
    ws.onopen = () => ws.send(JSON.stringify({ t: 'create', v: gameVersion() }));
    ws.onmessage = (e: MessageEvent<string>) => ok(JSON.parse(e.data));
    ws.onerror = () => no(new Error('WebSocket refusé'));
  });
  ws.close();
  must(first.t === 'room', `réponse inattendue : ${JSON.stringify(first)}`);
  return `${u.href}, salon ${first.code}`;
});
await check('Classement', async () => {
  const run = await autopilot();
  if (!run) return 'le pilote automatique n’a fini aucune course : rien à envoyer';
  const level = LEVELS.find((l) => l.id === run.level)!;
  const body = JSON.stringify({ level: level.id, hash: levelHash(level), names: ['Contrôle'], bikes: ['puce'], tracks: [encodeTrack(run.track)] });
  const t0 = performance.now();
  const sent = await json<ScoreAccepted>('api/scores', { method: 'POST', body });
  const ms = Math.round(performance.now() - t0);
  must(sent.ticks === run.ticks, `temps différents : ${run.ticks} ici, ${sent.ticks} sur le serveur`);
  const list = await json<ScoreList>(`api/scores?level=${level.id}&mode=solo`);
  must(list.entries.some((e) => e.id === sent.id), 'le score n’est pas dans la liste');
  const ghost = await json<GhostData>(`api/ghost/${sent.id}`);
  must(ghost.ticks === sent.ticks, 'fantôme différent');
  return `${level.id} en ${sent.ticks} ticks, même temps ici et sur le serveur, rang ${sent.rank}, vérifié en ${ms} ms`;
});

const summary = document.getElementById('summary')!;
summary.textContent = violations.length
  ? `Blocages inattendus : ${violations.join(', ')}`
  : failed
    ? `${failed} contrôle(s) en échec.`
    : 'Tout passe, sans aucun blocage de la politique de sécurité.';
document.documentElement.dataset.done = violations.length || failed ? 'ko' : 'ok';

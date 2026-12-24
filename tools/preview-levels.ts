/**
 * Aperçu d'un niveau en PNG, avec la trajectoire de la preuve si elle existe.
 *   npx tsx tools/preview-levels.ts docks-1 [--from 0 --to 80]   → tools/out/levels/docks-1.png
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { initPhysics } from '../src/shared/sim/sim';
import { LEVELS } from '../src/shared/levels';
import { decodeTrack } from '../src/shared/input';
import type { BikeId, LevelDef } from '../src/shared/types';
import { Sim } from '../src/shared/sim/sim';

const COLORS: Record<string, string> = {
  concrete: '#8a8f92', asphalt: '#5b6166', brick: '#8f4a3c', dirt: '#6f5338', slag: '#4a3a3a', steel: '#6d7f8c', grate: '#7d8f86', beam: '#a65a3a',
  container: '#3d7a8c', scaffold: '#a88b5a', pipe: '#6a7a6a', wood: '#a07040', pallet: '#b08050', spool: '#b08a50', tire: '#333', wet: '#4a6a7a', hazard: '#d0a020',
};
const args = process.argv.slice(2);
const num = (n: string) => (args.includes(`--${n}`) ? Number(args[args.indexOf(`--${n}`) + 1]) : undefined);
const ids = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
await initPhysics();
mkdirSync('tools/out/levels', { recursive: true });
const poly = (p: number[], fill: string, extra = '') => {
  let s = '';
  for (let i = 0; i < p.length; i += 2) s += `${p[i].toFixed(2)},${(-p[i + 1]).toFixed(2)} `;
  return `<polygon points="${s}" fill="${fill}" ${extra}/>`;
};
const text = (x: number, y: number, t: string, c = '#fff', s = 0.9) => `<text x="${x}" y="${-y}" fill="${c}" font-size="${s}" font-family="sans-serif">${t}</text>`;
function svg(l: LevelDef, x0: number, x1: number): string {
  const y0 = Math.max(l.bounds.y0, l.killY - 1);
  const y1 = l.bounds.y1 - 6;
  let s = '';
  for (let x = Math.ceil(x0 / 10) * 10; x <= x1; x += 10) s += `<line x1="${x}" x2="${x}" y1="${-y1}" y2="${-y0}" stroke="#ffffff22" stroke-width=".05"/>` + text(x + 0.1, y0 + 0.3, String(x), '#ffffff88', 0.9);
  for (const p of l.solids) s += poly(p.pts, COLORS[p.skin] ?? '#888', p.ghost ? 'opacity=".3"' : 'stroke="#0008" stroke-width=".04"');
  const sim = new Sim(l, [{ bike: 'mistral' }]);
  const v = sim.view();
  l.mechs.forEach((m, i) => {
    const at = v.mechs[i].pose;
    if (m.kind === 'plate') s += `<rect x="${m.x - m.w / 2}" y="${-m.y - 0.15}" width="${m.w}" height=".2" fill="#5fae6b"/>` + text(m.x - 0.6, m.y - 1, m.signal, '#5fae6b');
    else if (m.kind === 'dyno') s += `<circle cx="${m.x}" cy="${-m.y + 0.2}" r=".5" fill="#5fae6b"/>` + text(m.x - 0.6, m.y - 1.4, m.signal, '#5fae6b');
    else if (m.kind === 'mover') m.path.forEach(([px, py], k) => (s += `<g transform="translate(${px},${-py})" opacity="${k ? 0.35 : 1}">${poly(m.shape, m.hazard ? '#c0392b' : '#5fae6b')}</g>`));
    else if (m.kind === 'rotor') for (const [a, o] of [[m.from, 1], [m.to, 0.35]]) s += `<g transform="translate(${m.x},${-m.y}) rotate(${(-a * 180) / Math.PI})" opacity="${o}">${poly(m.shape, '#5fae6b')}</g>`;
    else if (m.kind === 'seesaw') s += `<g transform="translate(${m.x},${-m.y}) rotate(${(-at.a * 180) / Math.PI})"><rect x="${(m.offset ?? 0) * m.len - m.len / 2}" y="-.11" width="${m.len}" height=".22" fill="#e0a040"/></g><circle cx="${m.x}" cy="${-m.y}" r=".15" fill="#fff"/>`;
    else if (m.kind === 'balance') for (const [cx, cy] of [m.a, m.b]) s += `<rect x="${cx - m.w / 2}" y="${-cy}" width="${m.w}" height=".2" fill="#e0a040"/><line x1="${cx}" x2="${cx}" y1="${-cy - m.travel}" y2="${-cy + m.travel}" stroke="#e0a040" stroke-width=".08" stroke-dasharray=".3"/>`;
    else if (m.kind === 'bridge') s += `<line x1="${m.from[0]}" y1="${-m.from[1]}" x2="${m.to[0]}" y2="${-m.to[1]}" stroke="#a07040" stroke-width=".15" stroke-dasharray=".6 .1"/>`;
    else if (m.kind === 'pendulum') s += `<circle cx="${m.x}" cy="${-(m.y - m.len)}" r="${m.r}" fill="${m.hazard ? '#c0392b' : '#999'}"/><line x1="${m.x}" y1="${-m.y}" x2="${m.x}" y2="${-(m.y - m.len)}" stroke="#999" stroke-width=".06"/>`;
    else if (m.kind === 'hazard') s += `<rect x="${m.x}" y="${-m.y - m.h}" width="${m.w}" height="${m.h}" fill="#ff5a2a88"/>`;
  });
  for (const p of l.props) {
    const h = p.h ?? p.w;
    s += p.kind === 'barrel' || p.kind === 'ball' ? `<circle cx="${p.x}" cy="${-p.y}" r="${p.w / 2}" fill="#d08a4a" stroke="#000" stroke-width=".04"/>` : `<rect x="${p.x - p.w / 2}" y="${-p.y - h / 2}" width="${p.w}" height="${h}" fill="#d08a4a" stroke="#000" stroke-width=".04"/>`;
    s += text(p.x - 0.5, p.y, `${p.mass}`, '#000', 0.6);
  }
  l.checkpoints.forEach((c, i) => {
    s += `<line x1="${c.x}" x2="${c.x}" y1="${-c.y}" y2="${-c.y - 3.5}" stroke="#ffe066" stroke-width=".08"/>` + text(c.x + 0.1, c.y + 3, `CP${i}`, '#ffe066');
    for (const q of [c.spawn, c.spawnB]) if (q) s += `<circle cx="${q[0]}" cy="${-q[1]}" r=".18" fill="#ffe066"/>`;
  });
  for (const k of l.kills) s += `<rect x="${k.x}" y="${-k.y - k.h}" width="${k.w}" height="${k.h}" fill="#ff000044"/>`;
  s += `<rect x="${l.finish.x}" y="${-l.finish.y - l.finish.h}" width="${l.finish.w}" height="${l.finish.h}" fill="#ffffff22" stroke="#fff" stroke-width=".06"/>`;
  [l.spawn, l.spawnB].forEach((p, i) => p && (s += `<circle cx="${p[0]}" cy="${-p[1] - 0.6}" r=".4" fill="${i ? '#3fa7d6' : '#f2b91d'}"/>`));
  for (const d of l.decor) s += text(d.x, d.y + 0.2, d.kind, '#ffffff55', 0.6);
  sim.free();
  const f = `tests/proofs/${l.id}.json`;
  if (existsSync(f)) {
    const runs = JSON.parse(readFileSync(f, 'utf8')).runs as Record<string, { tracks: string[] }>;
    const cols = { puce: ['#ffd54a', '#4ac3ff'], mistral: ['#ffb000', '#3fa7d6'], mule: ['#ff7b00', '#2070d0'] } as Record<string, string[]>;
    for (const [bike, r] of Object.entries(runs)) {
      const tr = r.tracks.map((t) => decodeTrack(t));
      const q = new Sim(l, tr.map(() => ({ bike: bike as BikeId })));
      const pts = tr.map(() => '');
      for (let t = 0; t < tr[0].length && !q.over; t++) {
        q.step(tr.map((x) => x[t]));
        if (t % 4 === 0) q.view().bikes.forEach((b, i) => (pts[i] += `${b.chassis.x.toFixed(2)},${(-b.chassis.y).toFixed(2)} `));
      }
      q.free();
      pts.forEach((p, i) => (s += `<polyline points="${p}" fill="none" stroke="${cols[bike][i]}" stroke-width=".07"/>`));
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${-y1} ${x1 - x0} ${y1 - y0}" width="1800">${s}</svg>`;
}
// Playwright n'est pas une dépendance du jeu : `npm i -D playwright` si besoin.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { chromium } = createRequire(import.meta.url)('playwright') as any;
const br = await chromium.launch();
const page = await br.newPage({ viewport: { width: 1840, height: 1400 } });
for (const l of LEVELS.filter((x) => !ids.length || ids.includes(x.id))) {
  const a = num('from') ?? l.bounds.x0;
  const b = num('to') ?? l.bounds.x1;
  // découpé en bandes d'environ 75 m pour rester lisible
  const n = Math.max(1, Math.ceil((b - a) / 75));
  let html = `<body style="margin:20px;background:#16232b;color:#fff;font-family:sans-serif"><h2>${l.id} : ${l.name.fr} (${l.kind})</h2>`;
  for (let k = 0; k < n; k++) html += svg(l, a + ((b - a) * k) / n - 1, a + ((b - a) * (k + 1)) / n + 1) + '<br>';
  await page.setContent(html);
  await page.screenshot({ path: `tools/out/levels/${l.id}.png`, fullPage: true });
  console.log(`tools/out/levels/${l.id}.png`);
}
await br.close();

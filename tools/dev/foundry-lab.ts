/** Outils de mise au point du monde « La fonderie » : tranches de niveau, dessin rapide (sharp), bancs d'essai. */
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { COUNTDOWN_TICKS, Sim } from '../../src/shared/sim/sim';
import { Builder } from '../../src/shared/levels/builder';
import { mk, type InputBits } from '../../src/shared/input';
import type { BikeId, LevelDef, LevelKind, WorldView } from '../../src/shared/types';

export const OUT = 'tools/out/foundry';
mkdirSync(OUT, { recursive: true });

export const labLevel = (f: (b: Builder) => void, kind: LevelKind = 'coop', o: Partial<LevelDef> = {}): LevelDef => {
  const b = new Builder();
  f(b);
  return {
    ...b.build({
      id: 'lab', world: 'foundry', index: 1, kind, name: { fr: '', en: '' }, hint: { fr: '', en: '' },
      spawn: [0, 0], finish: { x: 900, y: -20, w: 6, h: 60 }, killY: -12, medals: { gold: 1, silver: 2, bronze: 3 },
    }),
    ...o,
  };
};

const COLORS: Record<string, string> = {
  concrete: '#8a8f92', asphalt: '#5b6166', brick: '#8f4a3c', dirt: '#6f5338', slag: '#5a4a4a', steel: '#6d7f8c', grate: '#7d8f86', beam: '#a65a3a',
  container: '#3d7a8c', scaffold: '#a88b5a', pipe: '#6a7a6a', wood: '#a07040', pallet: '#b08050', spool: '#b08a50', tire: '#333', wet: '#4a6a7a', hazard: '#d0a020',
};
const poly = (p: number[], fill: string, extra = '') => {
  let s = '';
  for (let i = 0; i < p.length; i += 2) s += `${p[i].toFixed(3)},${(-p[i + 1]).toFixed(3)} `;
  return `<polygon points="${s}" fill="${fill}" ${extra}/>`;
};
const at = (x: number, y: number, a: number, inner: string) => `<g transform="translate(${x.toFixed(3)},${(-y).toFixed(3)}) rotate(${((-a * 180) / Math.PI).toFixed(2)})">${inner}</g>`;

/** Contenu SVG d'un instant de la simulation. */
export function worldSvg(l: LevelDef, v: WorldView, path: [number, number][][] = []): string {
  let s = '';
  for (const p of l.solids) s += poly(p.pts, COLORS[p.skin] ?? '#888', p.ghost ? 'opacity=".3"' : 'stroke="#000a" stroke-width=".04"');
  l.mechs.forEach((m, i) => {
    const mv = v.mechs[i];
    const { x, y, a } = mv.pose;
    if (m.kind === 'plate') s += `<rect x="${m.x - m.w / 2}" y="${-m.y - 0.12}" width="${m.w}" height=".16" fill="${v.signals[m.signal] ? '#9f9' : '#5fae6b'}"/><text x="${m.x - 0.5}" y="${-m.y + 0.8}" font-size=".6" fill="#9f9">${m.signal}</text>`;
    else if (m.kind === 'dyno') s += `<circle cx="${m.x - 0.3}" cy="${-m.y + 0.16}" r=".22" fill="#5fae6b"/><circle cx="${m.x + 0.3}" cy="${-m.y + 0.16}" r=".22" fill="#5fae6b"/><text x="${m.x - 0.5}" y="${-m.y + 1.2}" font-size=".6" fill="#9f9">${mv.value.toFixed(2)}</text>`;
    else if (m.kind === 'mover') {
      m.path.forEach(([px, py]) => (s += at(px, py, 0, poly(m.shape, 'none', `stroke="${m.hazard ? '#f66' : '#5fae6b'}" stroke-width=".05" stroke-dasharray=".2"`))));
      s += at(x, y, a, poly(m.shape, m.hazard ? '#c0392b' : '#5fae6b'));
    } else if (m.kind === 'rotor') s += at(m.x, m.y, m.to, poly(m.shape, 'none', 'stroke="#5fae6b" stroke-width=".05"')) + at(x, y, a, poly(m.shape, '#5fae6b'));
    else if (m.kind === 'seesaw') { const t = m.thick ?? 0.22; s += at(x, y, a, `<rect x="${(m.offset ?? 0) * m.len - m.len / 2}" y="${-t / 2}" width="${m.len}" height="${t}" fill="#e0a040"/><circle r=".12" fill="#fff"/>`); }
    else if (m.kind === 'balance') for (const p of [mv.pose, mv.pose2!]) s += `<rect x="${p.x - m.w / 2}" y="${-p.y}" width="${m.w}" height=".2" fill="#e0a040"/>`;
    else if (m.kind === 'bridge') for (const q of mv.links!) s += at(q.x, q.y, q.a, '<rect x="-.45" y="-.05" width=".9" height=".13" fill="#a07040"/>');
    else if (m.kind === 'pendulum') s += `<line x1="${m.x}" y1="${-m.y}" x2="${x}" y2="${-y}" stroke="#999" stroke-width=".06"/><circle cx="${x}" cy="${-y}" r="${m.r}" fill="${m.hazard ? '#c0392b' : '#999'}"/>`;
    else if (m.kind === 'hazard') s += `<rect x="${m.x}" y="${-m.y - m.h}" width="${m.w}" height="${m.h}" fill="#ff5a2a" opacity="${0.18 + 0.5 * mv.value}"/>`;
  });
  l.props.forEach((p, i) => {
    const q = v.props[i];
    const h = p.h ?? p.w;
    s += at(q.x, q.y, q.a, p.kind === 'barrel' || p.kind === 'ball' ? `<circle r="${p.w / 2}" fill="#d08a4a" stroke="#000" stroke-width=".04"/><line x2="${p.w / 2}" stroke="#000" stroke-width=".04"/>` : `<rect x="${-p.w / 2}" y="${-h / 2}" width="${p.w}" height="${h}" fill="#d08a4a" stroke="#000" stroke-width=".04"/>`);
  });
  l.checkpoints.forEach((c, i) => {
    s += `<line x1="${c.x}" x2="${c.x}" y1="${-c.y}" y2="${-c.y - 3.5}" stroke="#ffe066" stroke-width=".08"/><text x="${c.x + 0.1}" y="${-c.y - 3}" font-size=".9" fill="#ffe066">CP${i}</text>`;
    for (const q of [c.spawn, c.spawnB]) if (q) s += `<circle cx="${q[0]}" cy="${-q[1]}" r=".18" fill="#ffe066"/>`;
  });
  for (const k of l.kills) s += `<rect x="${k.x}" y="${-k.y - k.h}" width="${k.w}" height="${k.h}" fill="#f004"/>`;
  s += `<rect x="${l.finish.x}" y="${-l.finish.y - l.finish.h}" width="${l.finish.w}" height="${l.finish.h}" fill="#fff2" stroke="#fff" stroke-width=".06"/>`;
  for (const d of l.decor) s += `<text x="${d.x}" y="${-d.y - 0.2}" fill="#ffffff66" font-size=".55">${d.kind}</text>`;
  path.forEach((p, i) => (s += `<polyline points="${p.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ')}" fill="none" stroke="${['#ffb000', '#3fa7d6'][i]}" stroke-width=".07"/>`));
  v.bikes.forEach((b, i) => {
    const c = ['#f2b91d', '#3fa7d6'][i];
    s += `<circle cx="${b.rear.x}" cy="${-b.rear.y}" r=".335" fill="#222" stroke="${c}" stroke-width=".07"/><circle cx="${b.front.x}" cy="${-b.front.y}" r=".335" fill="#222" stroke="${c}" stroke-width=".07"/>`;
    s += at(b.chassis.x, b.chassis.y, b.chassis.a, `<rect x="-.6" y="-.3" width="1.3" height=".45" fill="${b.status === 'crashed' ? '#f33' : c}"/>`);
    if (b.status !== 'crashed') s += at(b.rider.x, b.rider.y, b.rider.a, `<line x1="-.2" y1="-.5" x2=".08" y2="-.98" stroke="${c}" stroke-width=".2"/><circle cx=".2" cy="-1.24" r=".16" fill="#fff"/>`);
  });
  return s;
}
export interface Shot { x0: number; x1: number; y0: number; y1: number; body: string; title?: string }
/** Planche de vignettes empilées → PNG. */
export async function sheet(file: string, shots: Shot[], width = 1500, cols = 1): Promise<void> {
  let y = 0;
  let out = '';
  let rowH = 0;
  const w = Math.floor(width / cols);
  shots.forEach((q, i) => {
    const h = Math.round((w * (q.y1 - q.y0)) / (q.x1 - q.x0));
    const cx = (i % cols) * w;
    let g = '';
    const st = q.x1 - q.x0 > 40 ? 10 : 2;
    for (let x = Math.ceil(q.x0 / st) * st; x <= q.x1; x += st) g += `<line x1="${x}" x2="${x}" y1="${-q.y1}" y2="${-q.y0}" stroke="#fff" stroke-opacity=".12" stroke-width=".04"/><text x="${x + 0.05}" y="${-q.y0 - 0.1}" fill="#fff9" font-size="${(q.x1 - q.x0) / 75}">${x}</text>`;
    for (let yy = Math.ceil(q.y0 / st) * st; yy <= q.y1; yy += st) g += `<text x="${q.x0 + 0.1}" y="${-yy}" fill="#fff9" font-size="${(q.x1 - q.x0) / 90}">${yy}</text>`;
    out += `<svg x="${cx}" y="${y}" width="${w - 4}" height="${h}" viewBox="${q.x0} ${-q.y1} ${q.x1 - q.x0} ${q.y1 - q.y0}" font-family="sans-serif"><rect x="${q.x0}" y="${-q.y1}" width="${q.x1 - q.x0}" height="${q.y1 - q.y0}" fill="#16232b"/>${g}${q.body}</svg>`;
    if (q.title) out += `<text x="${cx + 8}" y="${y + 18}" fill="#fff" font-size="15" font-family="sans-serif">${q.title}</text>`;
    rowH = Math.max(rowH, h + 6);
    if (i % cols === cols - 1 || i === shots.length - 1) { y += rowH; rowH = 0; }
  });
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}">${out}</svg>`), { unlimited: true }).png().toFile(`${OUT}/${file}.png`);
  console.log(`${OUT}/${file}.png`);
}

export const setups = (n: 1 | 2, bike: BikeId = 'mistral') => Array.from({ length: n }, () => ({ bike }));
/** Lance un essai scripté et rend une planche d'instants. */
export async function film(file: string, l: LevelDef, n: 1 | 2, ticks: number, every: number, box: [number, number, number, number], f: (v: WorldView, t: number) => InputBits[], bikes: BikeId[] = ['mistral', 'mistral'], cols = 3): Promise<WorldView> {
  const sim = new Sim(l, bikes.slice(0, n).map((bike) => ({ bike })));
  for (let t = 0; t < COUNTDOWN_TICKS; t++) sim.step([mk(0), mk(0)]);
  const shots: Shot[] = [];
  let v = sim.view();
  for (let t = 0; t < ticks; t++) {
    if (t % every === 0) shots.push({ x0: box[0], x1: box[1], y0: box[2], y1: box[3], body: worldSvg(l, v), title: `t=${(t / 60).toFixed(1)}s` });
    sim.step(f(v, t));
    for (const e of sim.events) if (['crash', 'plateOn', 'plateOff', 'checkpoint', 'reset', 'finish'].includes(e.type)) console.log(`  ${(t / 60).toFixed(2)}s ${e.type} j${e.player ?? '-'} ${e.id ?? ''} x=${e.x.toFixed(1)} y=${e.y.toFixed(1)}`);
    v = sim.view();
  }
  if (file) await sheet(file, shots, 1500, cols);
  sim.free();
  return v;
}

/** Tranche d'un niveau : du checkpoint `from` (-1 = départ) au checkpoint `to` (longueur = arrivée). */
export function slice(l: LevelDef, from: number, to: number): LevelDef {
  const cps = l.checkpoints;
  const a = from < 0 ? { x: l.spawn[0], y: l.spawn[1], spawn: l.spawn, spawnB: l.spawnB } : cps[from];
  const last = to >= cps.length;
  const end = last ? l.finish.x + l.finish.w : cps[to].x;
  const x0 = a.x - 16;
  const x1 = end + 30;
  const keep = (lo: number, hi: number) => hi > x0 && lo < x1;
  const race = l.kind === 'race';
  return {
    ...l,
    spawn: a.spawn ?? [a.x, a.y],
    spawnB: a.spawnB ?? a.spawn ?? [a.x, a.y],
    solids: l.solids.filter((s) => { let lo = 1e9, hi = -1e9; for (let i = 0; i < s.pts.length; i += 2) { lo = Math.min(lo, s.pts[i]); hi = Math.max(hi, s.pts[i]); } return keep(lo, hi); }),
    mechs: l.mechs.filter((m) => {
      if (m.kind === 'mover') return m.path.some(([px]) => keep(px - 6, px + 6));
      if (m.kind === 'balance') return keep(Math.min(m.a[0], m.b[0]), Math.max(m.a[0], m.b[0]));
      if (m.kind === 'bridge') return keep(m.from[0], m.to[0]);
      return keep(m.x - 6, m.x + 6);
    }),
    props: l.props.filter((p) => keep(p.x, p.x)),
    checkpoints: race ? [] : cps.slice(from + 1, last ? cps.length : to + 1),
    finish: last ? l.finish : race ? { x: cps[to].x - 1.2, y: cps[to].y - 1, w: 3, h: 5.5 } : { x: 9000, y: 0, w: 1, h: 1 },
  };
}

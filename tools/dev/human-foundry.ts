/**
 * Pilote « humain moyen » pour jauger la difficulté du monde fonderie (indicateur, pas une vérité).
 * Il voit avec ~200 ms de retard, roule plein gaz par défaut, corrige l'assiette par à-coups, se trompe un peu
 * sur le rythme des machines, et lève le pied après une chute.
 *   npx tsx tools/dev/human-foundry.ts foundry-1 [--seeds 10] [--gas]   (--gas : plein gaz sans se pencher)
 * Niveaux à deux : il joue le plan (tools/plans-foundry.ts) objectif par objectif, l'autre fait ce que dit le plan.
 */
import { fileURLToPath } from 'node:url';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '../../src/shared/sim/sim';
import { mk, type InputBits } from '../../src/shared/input';
import { foundry } from '../../src/shared/levels/foundry';
import { raceGoal, type Goal } from '../lib/solver';
import { slice } from './foundry-lab';
import { foundrySections } from '../plans-foundry';
import type { BikeId, BikeView, LevelDef, MechDef, SimEvent, WorldView } from '../../src/shared/types';

const DELAY = 12; // 200 ms
export type FGoal = Goal & { /** se garer autour de ce x */ park?: number; /** allure maximale */ slow?: number; /** entrée constante */ idle?: InputBits };

export const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const wrap = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

/** Plus haute surface sous (x, yMax). */
function surface(l: LevelDef, v: WorldView, x: number, yMax: number): number {
  let best = -1e9;
  const scan = (pts: number[], ox: number, oy: number, a: number) => {
    const c = Math.cos(a), s = Math.sin(a);
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = ox + pts[i * 2] * c - pts[i * 2 + 1] * s, y0 = oy + pts[i * 2] * s + pts[i * 2 + 1] * c;
      const x1 = ox + pts[j * 2] * c - pts[j * 2 + 1] * s, y1 = oy + pts[j * 2] * s + pts[j * 2 + 1] * c;
      if ((x0 <= x && x1 > x) || (x1 <= x && x0 > x)) {
        const y = y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
        if (y <= yMax && y > best) best = y;
      }
    }
  };
  for (const s of l.solids) if (!s.ghost) scan(s.pts, 0, 0, 0);
  l.mechs.forEach((m, i) => {
    const p = v.mechs[i].pose;
    if ((m.kind === 'mover' && !m.hazard) || m.kind === 'rotor') scan(m.shape, p.x, p.y, p.a);
    else if (m.kind === 'seesaw') { const o = (m.offset ?? 0) * m.len; scan([o - m.len / 2, 0, o + m.len / 2, 0, o + m.len / 2, 0.11, o - m.len / 2, 0.11], p.x, p.y, p.a); }
    else if (m.kind === 'balance') for (const q of [p, v.mechs[i].pose2!]) scan([-m.w / 2, -0.2, m.w / 2, -0.2, m.w / 2, 0, -m.w / 2, 0], q.x, q.y, 0);
    else if (m.kind === 'bridge') for (const q of v.mechs[i].links!) scan([-0.5, -0.08, 0.5, -0.08, 0.5, 0.05, -0.5, 0.05], q.x, q.y, q.a);
  });
  l.props.forEach((q, i) => { const h = q.h ?? q.w; scan([-q.w / 2, -h / 2, q.w / 2, -h / 2, q.w / 2, h / 2, -q.w / 2, h / 2], v.props[i].x, v.props[i].y, v.props[i].a); });
  return best;
}
/** Le danger temporisé m est-il fermé (mortel) à l'instant `tick` ? */
function closed(m: MechDef, tick: number, v: WorldView, i: number): boolean {
  if (m.kind === 'hazard') {
    const on = m.on ?? 1.2, off = m.off ?? 1.6;
    if (m.disable !== undefined && v.mechs[i].value < 0.05) { // éteint par un signal ou simple pause : on regarde l'état
      if (off <= 0) return false;
    }
    if (off <= 0) return v.mechs[i].value > 0.3;
    let t = tick / 60 / (on + off) + (m.phase ?? 0);
    t = (t - Math.floor(t)) * (on + off);
    return t < on + 0.1;
  }
  if (m.kind === 'pendulum') return Math.abs(m.len * Math.sin(m.amp * Math.sin(2 * Math.PI * (tick / 60 / m.period + (m.phase ?? 0))))) < m.r + 2.1;
  if (m.kind === 'mover' && m.drive.type === 'cycle') {
    let len = 0;
    for (let k = 1; k < m.path.length; k++) len += Math.hypot(m.path[k][0] - m.path[k - 1][0], m.path[k][1] - m.path[k - 1][1]);
    const travel = len / m.speed, pause = m.drive.pause ?? 0, T = 2 * (travel + pause);
    let t = tick / 60 / T + (m.drive.phase ?? 0);
    t = (t - Math.floor(t)) * T;
    const sm = (q: number) => q * q * (3 - 2 * q);
    const s = t < travel ? sm(t / travel) : t < travel + pause ? 1 : t < 2 * travel + pause ? 1 - sm((t - travel - pause) / travel) : 0;
    const y = m.path[0][1] + (m.path[m.path.length - 1][1] - m.path[0][1]) * s;
    const low = Math.min(...m.path.map((q) => q[1]));
    return y < low + 2.3;
  }
  return false;
}

export class Pilot {
  private hist: WorldView[] = [];
  private lean = 0;
  private thr = 1;
  private brk = 0;
  private hold = 0;
  private commit = new Map<number, number>();
  private vmax = 99;
  private stuck = 0;
  private back = 0;
  private bestX = -1e9;
  private bias = 0;
  resp = false;
  constructor(private l: LevelDef, private p: number, private rnd: () => number, private gas: boolean, private delay = DELAY) {}
  crashed(): void {
    this.vmax = 8 + this.rnd() * 8;
    this.commit.clear();
    this.stuck = 0;
    this.bestX = -1e9;
  }
  sectionDone(): void {
    this.vmax = 99;
    this.bestX = -1e9;
  }
  act(now: WorldView, park?: number, slow?: number): InputBits {
    this.hist.push(now);
    if (this.hist.length > this.delay + 1) this.hist.shift();
    const v = this.hist[0];
    const b: BikeView = v.bikes[this.p];
    const x = now.bikes[this.p].chassis.x;
    if (now.bikes[this.p].status !== 'riding') return mk(0);
    if (this.gas) return mk(1, 0);
    // coincé : on recule un peu, puis on repart ; au bout du compte on réapparaît
    if (x > this.bestX + 0.5) { this.bestX = x; this.stuck = 0; } else this.stuck++;
    if (this.stuck > 60 * 14 || (this.stuck > 80 && Math.abs(wrap(now.bikes[this.p].chassis.a)) > 1)) { this.stuck = 0; this.bestX = -1e9; this.resp = true; this.vmax = 8 + this.rnd() * 8; return mk(0, 0, 0, true); }
    if (this.back > 0) { this.back--; return mk(0, 0, 1); }
    if (this.hold-- > 0) return mk(this.thr, this.lean, this.brk);
    this.hold = 4 + Math.floor(this.rnd() * 5);
    if (this.rnd() < 0.2) this.bias = (this.rnd() - 0.5) * 0.35;

    const a = wrap(b.chassis.a);
    // vitesse de rotation perçue (rad/s), avec l'œil en retard : l'humain anticipe un peu, pas parfaitement
    const rate = Math.max(-6, Math.min(6, wrap(this.hist[Math.min(this.hist.length - 1, 5)].bikes[this.p].chassis.a - b.chassis.a) * 12));
    const g = (px: number, top = b.chassis.y + 1.2) => surface(this.l, v, px, top);
    const air = b.airTicks > 4;
    this.brk = 0;
    if (air) {
      // vise la pente de l'endroit où l'on va retomber
      let target = 0.1;
      for (let t = 0.1; t < 1.8; t += 0.08) {
        const px = b.chassis.x + b.vx * t, py = b.chassis.y + b.vy * t - 7.75 * t * t;
        const s = g(px, py + 1);
        if (s > py - 0.6) { target = Math.max(-0.55, Math.min(0.55, Math.atan2(g(px + 0.7, py + 1.5) - g(px - 0.7, py + 1.5), 1.4) || 0)); break; }
      }
      const e = wrap(a + rate * 0.32 - target) + this.bias;
      this.lean = Math.abs(e) < 0.18 ? 0 : Math.sign(e) * (Math.abs(e) < 0.45 ? 0.6 : 1);
      this.thr = Math.abs(e) < 0.5 ? 1 : 0;
      return mk(this.thr, this.lean);
    }
    const s0 = Math.atan2(g(b.chassis.x + 1.5) - g(b.chassis.x - 1.5), 3); // la pente d'ensemble, pas chaque bosse
    const ahead = Math.atan2(g(b.chassis.x + 2.6) - g(b.chassis.x + 0.7), 1.9);
    const rel = wrap(a + rate * 0.15 - Math.max(-0.3, s0)) + this.bias;
    this.thr = 1;
    this.lean = 0.1;
    if (rel > 0.75) { this.lean = 1; this.thr = 0; }
    else if (rel > 0.32) { this.lean = 1; this.thr = 0.6; }
    else if (rel < -0.45) { this.lean = -0.6; this.thr = 0.6; }
    else if (ahead > 0.45) this.lean = 0.7;
    else if (ahead > 0.2) this.lean = 0.3;
    else if (ahead < -0.5) { this.lean = -0.9; this.thr = 0.6; } // rebord : poids en arrière, filet de gaz
    // un trou sans plateforme devant : même échaudé, il sait qu'il faut de l'élan
    let cap = this.vmax;
    for (let d = 1; d < 16 && cap < 99; d += 0.5) if (g(b.chassis.x + d, b.chassis.y + 5) < b.chassis.y - 0.6 - 2.2) cap = 99;
    if (slow !== undefined) cap = slow; // consigne du plan : ici, on ne saute pas, on se laisse descendre
    if (b.speed > cap) this.thr = 0;
    if (b.speed > cap + (slow !== undefined ? 1 : 3)) this.brk = 0.4;

    // dangers temporisés devant : on estime si le passage sera libre, à ±0,25 s près
    const dStop = (b.speed * b.speed) / 15 + b.speed * 0.2 + 1.6;
    for (let i = 0; i < this.l.mechs.length; i++) {
      const m = this.l.mechs[i];
      let left: number, w: number;
      if (m.kind === 'hazard' && m.h > 1 && m.look !== 'metal') { left = m.x; w = m.w; if (m.y > b.chassis.y + 3 || m.y + m.h < b.chassis.y - 1.5) continue; }
      else if (m.kind === 'mover' && m.hazard && m.drive.type === 'cycle') { const hw = Math.max(...m.shape.filter((_, k) => k % 2 === 0)); left = m.path[0][0] - hw; w = 2 * hw; if (Math.min(...m.path.map((q) => q[1])) > b.chassis.y + 3) continue; }
      else if (m.kind === 'pendulum' && m.hazard && Math.abs(m.y - m.len - b.chassis.y) < 3) { left = m.x - 1.6; w = 3.2; }
      else continue;
      const d = left - (m.kind === 'hazard' ? 0.3 : 1.2) - b.chassis.x;
      if (d < -0.2 || d > dStop + 2 || (this.commit.get(i) ?? -1) > now.tick) continue;
      const reach = (q: number) => { // accélère de ~7 m/s² jusqu'à ~12 m/s
        let s = Math.max(b.speed, 0), z = 0, k = 0;
        while (z < q && k < 400) { s = Math.max(s, Math.min(12, s + 7 / 60)); z += s / 60; k++; }
        return k;
      };
      const eta = reach(Math.max(d, 0)) + (this.rnd() - 0.5) * 30;
      const cross = Math.max(6, reach(Math.max(d, 0) + w + 1) - reach(Math.max(d, 0)));
      const bad = closed(m, v.tick + eta, v, i) || closed(m, v.tick + eta + cross, v, i) || closed(m, v.tick + eta + cross / 2, v, i);
      if (!bad) { this.commit.set(i, now.tick + eta + cross + 20); continue; }
      if (d < dStop) { this.thr = 0; this.brk = b.speed > 0.7 ? 1 : 0.4; this.lean = b.speed > 5 ? -0.4 : 0; this.stuck = Math.max(0, this.stuck - this.hold - 1); }
      break;
    }
    // vide devant avec une plateforme mobile : attendre qu'elle soit à portée
    if (this.brk === 0) {
      const y0 = b.chassis.y - 0.6;
      for (const m of this.l.mechs) {
        if (m.kind !== 'mover' || m.hazard) continue;
        const i = this.l.mechs.indexOf(m);
        const xs = m.shape.filter((_, k) => k % 2 === 0);
        const q = v.mechs[i].pose;
        if (m.drive.type !== 'cycle') {
          // vanne, herse ou porte : on s'arrête devant tant qu'elle barre la voie
          const ys = m.shape.filter((_, k) => k % 2 === 1);
          const lo = q.y + Math.min(...ys), hi = q.y + Math.max(...ys);
          const d = q.x + Math.min(...xs) - 1.15 - b.chassis.x;
          if (hi - lo > 2 && Math.abs(a) < 0.25 && lo < b.chassis.y + 1.5 && hi > b.chassis.y + 0.3 && d > -0.6 && d < dStop) { this.thr = 0; this.brk = b.speed > 0.7 ? 1 : 0.4; this.stuck = Math.max(0, this.stuck - this.hold - 1); }
          continue;
        }
        const lo = q.x + Math.min(...xs);
        const reachLo = Math.min(...m.path.map((r) => r[0])) + Math.min(...xs);
        const d = reachLo - 1.3 - b.chassis.x;
        if (d < -0.3 || d > dStop + 1) continue;
        const gap = lo - reachLo;
        const dy = q.y - y0;
        if (gap > 1.6 || dy > 0.5 || dy < -1.6) { if (d < dStop) { this.thr = 0; this.brk = b.speed > 0.7 ? 1 : 0.4; this.stuck = Math.max(0, this.stuck - this.hold - 1); } }
      }
    }
    if (park !== undefined) {
      const d = park - b.chassis.x - b.speed * 0.2;
      const stop = (b.speed * b.speed) / 14 + 0.3;
      if (Math.abs(d) < 0.7 && Math.abs(b.speed) < 1) { this.thr = 0; this.brk = 0.4; }
      else if (d < -0.7) { this.thr = 0; this.brk = 1; }
      else if (d < stop + 0.4) { this.thr = 0; this.brk = 0.8; }
      else if (b.speed > 6 && d < 9) this.thr = 0;
    }
    if (this.stuck > 60 * 4 && this.stuck % (60 * 4) < 9 && this.thr > 0) { this.back = 40 + Math.floor(this.rnd() * 50); this.vmax = 99; }
    return mk(this.thr, Math.max(-1, Math.min(1, this.lean + (this.rnd() - 0.5) * 0.3)), this.brk);
  }
}

export interface HumanRun { where: number[]; /** abandons volontaires (coincé trop longtemps) */ stalls: string[]; crashes: number[]; time: number; sec: number[]; ok: boolean }
export function humanRun(l: LevelDef, goals: Goal[], seed: number, gas = false, bikes: BikeId[] = ['mistral', 'mistral'], maxS = 240, starts: number[] = [], spy?: (v: WorldView, bits: InputBits[], name: string, ev: SimEvent[], t: number) => void): HumanRun {
  const n = l.kind === 'race' ? 1 : 2;
  const rnd = rng(seed * 7919 + 13);
  const sim = new Sim(l, bikes.slice(0, n).map((bike) => ({ bike })));
  const wait = COUNTDOWN_TICKS + Math.floor(rnd() * 20);
  for (let t = 0; t < wait; t++) sim.step([mk(0), mk(0)]);
  const N = l.checkpoints.length + 1;
  const crashes = new Array(N).fill(0);
  const where: number[] = [];
  const stalls: string[] = [];
  const sec = new Array(N).fill(0);
  const pilots = Array.from({ length: n }, (_, i) => new Pilot(l, i, rnd, gas));
  let v = sim.view();
  let gi = 0;
  let last = -1;
  let t = 0;
  for (; t < maxS * 60 && gi < goals.length && !sim.over; t++) {
    const g = goals[gi] as FGoal;
    const inp: InputBits[] = [];
    for (let i = 0; i < n; i++) inp.push(i === g.player || (g.name === 'arrivée' && l.kind === 'mixed') ? g.idle ?? pilots[i].act(v, g.park, g.slow) : typeof g.other === 'function' ? g.other(v) : (g.other ?? mk(0, 0, 0.4)));
    sim.step(inp);
    const lost = pilots.map((q) => { const r = q.resp; q.resp = false; return r; });
    const cp = Math.max(-1, ...sim.view().bikes.map((b) => b.checkpoint)) ;
    const at = Math.min(N - 1, (l.kind === 'race' ? cp : v.teamCheckpoint) + 1);
    sec[at] += 1 / 60;
    lost.forEach((r, i) => { if (r) { crashes[at]++; stalls.push(`${g.name}@${v.bikes[i].chassis.x.toFixed(0)}`); } });
    for (const e of sim.events) if (e.type === 'crash') { crashes[at]++; where.push(e.x); pilots[e.player!].crashed(); }
    v = sim.view();
    spy?.(v, inp, g.name ?? '', sim.events, t);
    const team = l.kind === 'race' ? cp : v.teamCheckpoint;
    if (team !== last) { last = team; pilots.forEach((q) => q.sectionDone()); }
    // à deux : après une chute, l'équipe se remet en place (maintien de R) et reprend le plan de la section
    if (n === 2 && (g.name !== 'arrivée' || l.kind === 'coop') && (sim.events.some((e) => e.type === 'crash') || lost.some(Boolean))) {
      const raw = sim as unknown as { resetSection(): void; respawn(i: number): void };
      raw.resetSection();
      raw.respawn(0);
      raw.respawn(1);
      for (let k = 0; k < 130; k++) sim.step([mk(0, 0, 0.4), mk(0, 0, 0.4)]);
      sec[at] += 130 / 60;
      t += 130;
      v = sim.view();
      gi = starts[v.teamCheckpoint + 1] ?? gi;
      continue;
    }
    if (g.done(v) && (!g.settle || Math.abs(v.bikes[g.player].speed) < 0.6)) gi++;
  }
  const ok = gi >= goals.length;
  sim.free();
  return { where, stalls, crashes, time: t / 60, sec, ok };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : undefined);
  await initPhysics();

  for (const l of foundry().filter((q) => args.includes(q.id))) {
    const seeds = Number(opt('seeds') ?? 10);
    const goals = l.kind === 'race' ? [raceGoal()] : foundrySections[l.id].flat();
    const gas = args.includes('--gas');
    if (gas && l.kind === 'race') {
      // plein gaz sans se pencher, section par section : combien de chutes avant de passer (3 essais décalés dans le temps)
      const out: string[] = [];
      for (let k = 0; k <= l.checkpoints.length; k++) {
        const r = Array.from({ length: 4 }, (_, s) => humanRun(slice(l, k - 1, k), [raceGoal()], s + 1, true, [(opt('bike') ?? 'mistral') as BikeId], 25));
        out.push(`${k}: ${r.map((q) => (q.ok ? q.crashes[0] : `${q.crashes[0]}+`)).join(' ')}`);
      }
      console.log(`${l.id} plein gaz sans se pencher, chutes par section → ${out.join('   ')}`);
      continue;
    }
    const starts: number[] = [];
    if (l.kind !== 'race') foundrySections[l.id].reduce((a, q) => (starts.push(a), a + q.length), 0);
    const runs = Array.from({ length: seeds }, (_, s) => humanRun(l, goals, s + 1, gas, [(opt('bike') ?? 'mistral') as BikeId, (opt('bike') ?? 'mistral') as BikeId], Number(opt('max') ?? (gas ? 90 : 240)), starts));
    const avg = (f: (r: HumanRun) => number) => (runs.reduce((a, r) => a + f(r), 0) / seeds).toFixed(1);
    console.log(`${l.id} ${gas ? 'plein gaz' : 'humain'} : arrive ${runs.filter((r) => r.ok).length}/${seeds}, temps moyen ${avg((r) => r.time)} s, chutes ${avg((r) => r.crashes.reduce((a, c) => a + c, 0))}`);
    for (let k = 0; k <= l.checkpoints.length; k++) console.log(`   section ${k} : ${avg((r) => r.crashes[k])} chutes, ${avg((r) => r.sec[k])} s   [${runs.map((r) => r.crashes[k]).join(' ')}]`);
    if (args.includes('--where')) { const h = new Map<number, number>(); for (const r of runs) for (const x of r.where) h.set(Math.round(x), (h.get(Math.round(x)) ?? 0) + 1); console.log('   coincé :', runs.flatMap((r) => r.stalls).join(' ')); console.log('   chutes à x =', [...h].sort((a, c) => a[0] - c[0]).map(([x, n]) => `${x}:${n}`).join(' ')); }
  }
  process.exit(0);
}

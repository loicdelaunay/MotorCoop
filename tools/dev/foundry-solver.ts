/**
 * Variante du bot (tools/lib/solver.ts) pour un monde où le TIMING compte.
 * Le faisceau d'origine ne garde que les nœuds les plus avancés : devant une flamme allumée ils meurent tous
 * ensemble. Ici chaque étape garde une réserve de nœuds en retrait ; si le faisceau s'éteint ou piétine,
 * on repart de la réserve la plus récente. Mêmes objectifs (Goal) et mêmes pistes que l'original.
 */
import { COUNTDOWN_TICKS, Sim, type SimState } from '../../src/shared/sim/sim';
import { mk, type InputBits } from '../../src/shared/input';
import type { LevelDef, PlayerSetup, WorldView } from '../../src/shared/types';
import type { Goal, Solution } from '../lib/solver';
import { Pilot, rng, type FGoal } from './human-foundry';

const ACTIONS: InputBits[] = [mk(1, 0), mk(1, 1), mk(1, -1), mk(0.5, 0.4), mk(0.5, -0.5), mk(0, 0), mk(0, 1), mk(0, -1), mk(0, 0, 1), mk(0, 0.7, 0.5), mk(0, -0.7, 0.5)];

interface Node {
  state: SimState;
  parent: Node | null;
  input: InputBits;
  other: InputBits[];
  score: number;
  view: WorldView;
  depth: number;
}

export function solve(level: LevelDef, setups: PlayerSetup[], goals: Goal[], o: { beam?: number; hold?: number; reserve?: number; pilot?: boolean; /** entrées jouées après le compte à rebours, avant le plan (essais de remise en place) */ prefix?: InputBits[][]; log?: (s: string) => void } = {}): Solution {
  const beam = o.beam ?? 14;
  const hold = o.hold ?? 9;
  const reserve = o.reserve ?? 10;
  const sim = new Sim(level, setups);
  const n = setups.length;
  const tracks: InputBits[][] = setups.map(() => []);
  for (let t = 0; t < COUNTDOWN_TICKS; t++) {
    sim.step(setups.map(() => mk(0)));
    tracks.forEach((q) => q.push(mk(0)));
  }
  for (let t = 0; t < (o.prefix?.[0].length ?? 0); t++) {
    const inp = o.prefix!.map((q) => q[t]);
    sim.step(inp);
    tracks.forEach((q, i) => q.push(inp[i]));
  }
  const root = (state: SimState, view: WorldView): Node => ({ state, view, parent: null, input: 0, other: [], score: 0, depth: 0 });
  let start = root(sim.save(), sim.view());

  for (const g of goals) {
    const p = g.player;
    // 1. un pilote scripté (réflexes rapides) suffit pour la plupart des étapes des plans à deux : quasi gratuit
    if (o.pilot) {
      const idle0 = (g as FGoal).idle;
      const limit = Math.min(g.maxTicks ?? 900, 900);
      let win: { tr: InputBits[][]; v: WorldView } | null = null;
      for (let seed = 1; seed <= (idle0 !== undefined ? 1 : win ? 4 : 7); seed++) {
        let far = -1e9, idle = 0;
        sim.load(start.state);
        const pilot = new Pilot(level, p, rng(seed * 31), false, 2 + (seed % 3) * 2);
        const tr: InputBits[][] = setups.map(() => []);
        let v = sim.view();
        for (let t = 0; t < (win ? Math.min(limit, win.tr[0].length - 1) : limit); t++) {
          const inp: InputBits[] = [];
          for (let i = 0; i < n; i++) inp.push(i === p ? idle0 ?? pilot.act(v, (g as FGoal).park, (g as FGoal).slow) : typeof g.other === 'function' ? g.other(v) : (g.other ?? mk(0, 0, 0.4)));
          if (inp[p] & (1 << 13)) break;
          sim.step(inp);
          inp.forEach((q, i) => tr[i].push(q));
          if (sim.events.some((e) => e.type === 'crash')) break;
          v = sim.view();
          const sc = g.score ? g.score(v) : v.bikes[p].chassis.x;
          if (sc > far + 0.2) { far = sc; idle = 0; } else if (++idle > 330 && idle0 === undefined) break;
          if (g.done(v) && (!g.settle || Math.abs(v.bikes[p].speed) < 0.6)) {
            win = { tr, v };
            break;
          }
        }
      }
      if (win) {
        // on rejoue la meilleure pour retrouver son état exact
        sim.load(start.state);
        for (let t = 0; t < win.tr[0].length; t++) sim.step(win.tr.map((q) => q[t]));
        win.tr.forEach((q, i) => { for (const b of q) tracks[i].push(b); });
        start = root(sim.save(), sim.view());
        o.log?.(`ok pilote ${g.name ?? ''} joueur ${p} en ${(win.tr[0].length / 60).toFixed(1)} s`);
        continue;
      }
    }
    const score = g.score ?? ((v: WorldView) => v.bikes[p].chassis.x);
    const evalNode = (v: WorldView) => {
      const b = v.bikes[p];
      return score(v) + 0.12 * Math.min(b.speed, 12) + 0.5 * Math.cos(b.chassis.a) - 0.02 * Math.abs(b.lean);
    };
    const maxDepth = Math.ceil((g.maxTicks ?? 60 * 90) / hold);
    let front: Node[] = [root(start.state, start.view)];
    const stock: Node[][] = [];
    const tried = new Set<string>();
    let found: Node | null = null;
    let best = { x: -1e9, y: 0, s: -1e9 };
    let peak = -1e9;
    let stale = 0;
    let backs = 0;
    for (let guard = 0; guard < maxDepth * 6 && !found; guard++) {
      // faisceau éteint, à bout de temps, ou sans progrès depuis ~4 s : on reprend une réserve
      if (!front.length || front[0].depth >= maxDepth || stale > 26) {
        while (stock.length && !stock[stock.length - 1].length) stock.pop();
        const back = stock.pop();
        if (!back || ++backs > 160) break;
        front = back;
        stale = 0;
        peak = -1e9;
      }
      const next: Node[] = [];
      for (const node of front) {
        for (const input of ACTIONS) {
          sim.load(node.state);
          const other: InputBits[] = [];
          let dead = false;
          let v = node.view;
          for (let k = 0; k < hold; k++) {
            const ob = n > 1 ? (typeof g.other === 'function' ? g.other(v) : (g.other ?? mk(0, 0, 0.4))) : 0;
            const inp: InputBits[] = [];
            for (let i = 0; i < n; i++) inp.push(i === p ? input : ob);
            other.push(ob);
            sim.step(inp);
            for (const e of sim.events) if (e.type === 'crash') dead = true;
            if (dead) break;
            if (n > 1 && typeof g.other === 'function') v = sim.view();
          }
          if (dead) continue;
          v = sim.view();
          const nd: Node = { state: sim.save(), parent: node, input, other, score: evalNode(v), view: v, depth: node.depth + 1 };
          if (g.done(v) && (!g.settle || Math.abs(v.bikes[p].speed) < 0.6)) {
            if (!found || nd.score > found.score) found = nd;
          } else next.push(nd);
          if (nd.score > best.s) best = { x: v.bikes[p].chassis.x, y: v.bikes[p].chassis.y, s: nd.score };
        }
      }
      next.sort((a, b) => b.score - a.score);
      const seen = new Set<string>();
      const kept: Node[] = [];
      const spare: Node[] = [];
      let lastX = Infinity;
      for (const nd of next) {
        const b = nd.view.bikes[p];
        const key = [Math.round(b.chassis.x / 0.35), Math.round(b.chassis.y / 0.35), Math.round(b.chassis.a / 0.22), Math.round(b.speed / 1.2), Math.round(b.vy / 1.5)].join();
        if (seen.has(key)) continue;
        seen.add(key);
        if (kept.length < beam) {
          kept.push(nd);
          lastX = b.chassis.x;
        } else if (spare.length < reserve && b.chassis.x < lastX - 0.25) {
          const k2 = `${nd.depth}|${key}`;
          if (tried.has(k2)) continue;
          tried.add(k2);
          spare.push(nd);
          lastX = b.chassis.x;
        }
      }
      stock.push(spare);
      if (stock.length > 60) stock[stock.length - 61] = [];
      front = kept;
      if (kept.length && kept[0].score > peak + 0.4) {
        peak = kept[0].score;
        stale = 0;
      } else stale++;
    }
    if (!found) {
      o.log?.(`échec phase ${g.name ?? ''} joueur ${p} : bloqué vers x=${best.x.toFixed(1)} y=${best.y.toFixed(1)}`);
      sim.free();
      return { ok: false, tracks, ticks: -1, best, phase: g.name };
    }
    const chain: Node[] = [];
    for (let nd: Node | null = found; nd && nd.parent; nd = nd.parent) chain.push(nd);
    chain.reverse();
    for (const nd of chain) for (let k = 0; k < hold; k++) for (let i = 0; i < n; i++) tracks[i].push(i === p ? nd.input : nd.other[k]);
    start = found;
    o.log?.(`ok phase ${g.name ?? ''} joueur ${p} en ${(chain.length * hold) / 60} s${backs ? ` (${backs} reprises)` : ''}`);
  }
  const v = start.view;
  const best = { x: v.bikes[0].chassis.x, y: v.bikes[0].chassis.y };
  const ticks = Math.max(...v.bikes.map((b) => b.finishTick));
  sim.free();
  return { ok: true, tracks, ticks, best };
}

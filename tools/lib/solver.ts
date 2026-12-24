/**
 * Bot solveur : recherche en faisceau sur la vraie simulation.
 * Il sert à prouver qu'un niveau est faisable, à fixer les temps de médailles
 * et à produire les replays de non-régression.
 */
import { Sim, COUNTDOWN_TICKS, type SimState } from '../../src/shared/sim/sim';
import { mk, type InputBits } from '../../src/shared/input';
import type { LevelDef, PlayerSetup, WorldView } from '../../src/shared/types';

export interface Goal {
  /** joueur piloté par la recherche */
  player: number;
  /** atteint quand vrai */
  done: (v: WorldView) => boolean;
  /** score à maximiser (défaut : x) */
  score?: (v: WorldView) => number;
  /** entrée constante (ou calculée) de l'autre joueur pendant la phase */
  other?: InputBits | ((v: WorldView) => InputBits);
  /** ticks max de la phase */
  maxTicks?: number;
  name?: string;
  /** s'arrêter à vitesse faible (pour se garer sur une plaque) */
  settle?: boolean;
}

export interface SolveOpts {
  beam?: number;
  hold?: number;
  log?: (s: string) => void;
}

const ACTIONS: InputBits[] = [
  mk(1, 0),
  mk(1, 1),
  mk(1, -1),
  mk(0.5, 0.4),
  mk(0.5, -0.5),
  mk(0, 0),
  mk(0, 1),
  mk(0, -1),
  mk(0, 0, 1),
  mk(0, 0.7, 0.5),
  mk(0, -0.7, 0.5),
];

interface Node {
  state: SimState;
  track: { parent: Node | null; input: InputBits; other: InputBits[] };
  score: number;
  view: WorldView;
}

export interface Solution {
  ok: boolean;
  tracks: InputBits[][];
  /** ticks de course */
  ticks: number;
  /** meilleure position atteinte en cas d'échec, pour corriger le niveau */
  best: { x: number; y: number };
  phase?: string;
}

export function solve(level: LevelDef, setups: PlayerSetup[], goals: Goal[], o: SolveOpts = {}): Solution {
  const beam = o.beam ?? 28;
  const hold = o.hold ?? 9;
  const sim = new Sim(level, setups);
  const n = setups.length;
  const tracks: InputBits[][] = setups.map(() => []);
  for (let t = 0; t < COUNTDOWN_TICKS; t++) {
    const inp = setups.map(() => mk(0));
    sim.step(inp);
    inp.forEach((v, i) => tracks[i].push(v));
  }
  let start: Node = { state: sim.save(), track: { parent: null, input: 0, other: [] }, score: 0, view: sim.view() };

  for (const g of goals) {
    const p = g.player;
    const score = g.score ?? ((v: WorldView) => v.bikes[p].chassis.x);
    const evalNode = (v: WorldView) => {
      const b = v.bikes[p];
      const a = b.chassis.a;
      const upright = Math.cos(a);
      return score(v) + 0.12 * Math.min(b.speed, 12) + 0.5 * upright - 0.02 * Math.abs(b.lean);
    };
    let front: Node[] = [{ ...start, track: { parent: null, input: 0, other: [] } }];
    let found: Node | null = null;
    let best = { x: -1e9, y: 0, s: -1e9 };
    const max = g.maxTicks ?? 60 * 90;
    for (let t = 0; t < max && !found && front.length; t += hold) {
      const next: Node[] = [];
      for (const node of front) {
        for (const input of ACTIONS) {
          sim.load(node.state);
          const other: InputBits[] = [];
          let dead = false;
          let done = false;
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
          done = g.done(v) && (!g.settle || Math.abs(v.bikes[p].speed) < 0.6);
          const nd: Node = { state: sim.save(), track: { parent: node, input, other }, score: evalNode(v), view: v };
          if (done) {
            if (!found || nd.score > found.score) found = nd;
          } else next.push(nd);
          if (nd.score > best.s) best = { x: v.bikes[p].chassis.x, y: v.bikes[p].chassis.y, s: nd.score };
        }
      }
      next.sort((a, b) => b.score - a.score);
      // diversité : un seul nœud par case (position, assiette, vitesse, vrille)
      const seen = new Set<string>();
      front = [];
      for (const nd of next) {
        const b = nd.view.bikes[p];
        const key = [
          Math.round(b.chassis.x / 0.35),
          Math.round(b.chassis.y / 0.35),
          Math.round(b.chassis.a / 0.22),
          Math.round(b.speed / 1.2),
          Math.round(nd.view.bikes[p].vy / 1.5),
        ].join();
        if (seen.has(key)) continue;
        seen.add(key);
        front.push(nd);
        if (front.length >= beam) break;
      }
    }
    if (!found) {
      o.log?.(`échec phase ${g.name ?? ''} joueur ${p} : bloqué vers x=${best.x.toFixed(1)} y=${best.y.toFixed(1)}`);
      sim.free();
      return { ok: false, tracks, ticks: -1, best, phase: g.name };
    }
    const chain: Node[] = [];
    for (let nd: Node | null = found; nd && nd.track.parent; nd = nd.track.parent) chain.push(nd);
    chain.reverse();
    for (const nd of chain)
      for (let k = 0; k < hold; k++) for (let i = 0; i < n; i++) tracks[i].push(i === p ? nd.track.input : nd.track.other[k]);
    start = found;
    o.log?.(`ok phase ${g.name ?? ''} joueur ${p} en ${(chain.length * hold) / 60} s`);
  }
  const v = start.view;
  const best = { x: v.bikes[0].chassis.x, y: v.bikes[0].chassis.y };
  const ticks = Math.max(...v.bikes.map((b) => b.finishTick));
  sim.free();
  return { ok: true, tracks, ticks, best };
}

/** Course solo : aller du départ à l'arrivée. */
export const raceGoal = (player = 0): Goal => ({
  player,
  name: 'course',
  done: (v) => v.bikes[player].status === 'finished',
});

/** Rejoue des pistes et renvoie la sim finale + les évènements (à libérer par l'appelant). */
export function replay(level: LevelDef, setups: PlayerSetup[], tracks: ArrayLike<InputBits>[]) {
  const sim = new Sim(level, setups);
  const events = [];
  const n = Math.max(...tracks.map((t) => t.length));
  for (let t = 0; t < n && !sim.over; t++) {
    sim.step(tracks.map((tr) => tr[t] ?? mk(0)));
    events.push(...sim.events);
  }
  return { sim, events };
}

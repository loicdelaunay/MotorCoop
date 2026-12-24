/**
 * Bot solveur : il cherche, sur la vraie simulation, une partie qui atteint une suite de buts.
 * Il sert à prouver qu'un niveau est faisable, à fixer les temps de médailles et à produire les parties rejouées par
 * les tests. L'outil en ligne de commande est tools/solve.ts.
 *
 * Pour chaque but, dans l'ordre :
 * 1. le pilote scripté (pilot.ts) essaie d'abord, si on l'autorise : presque gratuit, il suffit pour se garer ;
 * 2. sinon une recherche en faisceau : à chaque pas on essaie toutes les ACTIONS depuis chaque état gardé, et on ne
 *    garde que les plus prometteurs ;
 * 3. si elle échoue, on recommence le même but avec un faisceau plus large, puis un autre pas (TRIES).
 * Un but atteint est acquis : `onGoal` permet de le sauver, `resume` d'en repartir.
 */
import { decodeInput, mk, type InputBits } from '../../src/shared/input';
import { COUNTDOWN_TICKS, Sim, type SimState } from '../../src/shared/sim/sim';
import type { LevelDef, PlayerSetup, SimEvent, WorldView } from '../../src/shared/types';
import { Pilot, random, type Hints } from './pilot';

/** Une étape d'un plan : un joueur agit, l'autre tient son rôle. */
export interface Goal extends Hints {
  name: string;
  /** joueur piloté par le bot */
  player: number;
  /** atteint quand vrai */
  done: (v: WorldView) => boolean;
  /** exiger en plus d'être arrêté (se garer sur une plaque) */
  settle?: boolean;
  /** ce que la recherche maximise (défaut : x) */
  score?: (v: WorldView) => number;
  /** entrée de l'autre joueur pendant l'étape (défaut : HOLD) */
  other?: InputBits | ((v: WorldView) => InputBits);
  /** durée maximale de l'étape, en ticks (défaut : 90 s) */
  maxTicks?: number;
}

/** Frein tenu à l'arrêt : assez pour ne pas rouler, pas assez pour enclencher la marche arrière. */
export const HOLD = mk(0, 0, 0.4);
/** Vitesse (m/s) sous laquelle une moto est considérée arrêtée. */
const STOPPED = 0.6;
export const reached = (g: Goal, v: WorldView): boolean => g.done(v) && (!g.settle || Math.abs(v.bikes[g.player].speed) < STOPPED);
/** Les entrées des n joueurs quand celui du but joue `input`. */
export const inputs = (g: Goal, v: WorldView, input: InputBits, n: number): InputBits[] => {
  const other = typeof g.other === 'function' ? g.other(v) : (g.other ?? HOLD);
  return Array.from({ length: n }, (_, i) => (i === g.player ? input : other));
};
/** Course : aller du départ à l'arrivée. */
export const raceGoal = (player = 0): Goal => ({ player, name: 'course', done: (v) => v.bikes[player].status === 'finished' });

/** Les buts déjà atteints, dans l'ordre. */
export interface Progress {
  names: string[];
  /** longueur des pistes à la fin de chaque but */
  cuts: number[];
  /** entrées de chaque joueur depuis le premier tick, compte à rebours compris */
  tracks: InputBits[][];
}
export interface SolveOptions {
  /** états gardés à chaque pas (défaut 14) ; les essais suivants l'élargissent */
  beam?: number;
  /** laisser le pilote scripté tenter chaque but avant la recherche */
  pilot?: boolean;
  /** repartir d'une recherche interrompue ; ce qui ne tient plus sur ce niveau ou ce plan est refait */
  resume?: Progress;
  /** appelé après chaque but atteint */
  onGoal?: (p: Progress) => void;
  log?: (s: string) => void;
}
export interface Solution {
  ok: boolean;
  tracks: InputBits[][];
  /** ticks de course du dernier arrivé, -1 en cas d'échec */
  ticks: number;
  /** en cas d'échec : le but manqué, et le meilleur endroit atteint, pour savoir quoi corriger dans le niveau */
  phase?: string;
  best: { x: number; y: number };
}

export function solve(level: LevelDef, setups: PlayerSetup[], goals: Goal[], o: SolveOptions = {}): Solution {
  const n = setups.length;
  const sim = new Sim(level, setups);
  const p = replayGoals(sim, goals, n, o.resume);
  if (p.names.length) o.log?.(`reprise après ${p.names.length} buts sur ${goals.length}`);
  for (const [k, g] of goals.entries()) {
    if (k < p.names.length) continue;
    const from = sim.save();
    const label = `but ${k + 1}/${goals.length}, J${g.player + 1} : ${g.name}`;
    let how = 'pilote';
    let leg = o.pilot ? drive(sim, level, from, g, n) : null;
    let best = { x: 0, y: 0 };
    for (const [wide, hold] of leg ? [] : TRIES) {
      const beam = (o.beam ?? 14) * wide;
      const t0 = performance.now();
      const s = search(sim, from, g, n, beam, hold);
      how = `faisceau ${beam}, pas ${hold}, ${((performance.now() - t0) / 1000).toFixed(0)} s de calcul`;
      leg = s.leg;
      best = s.best;
      if (leg) break;
      o.log?.(`échec ${label} : bloqué vers x=${best.x.toFixed(1)} y=${best.y.toFixed(1)} (${how})`);
    }
    if (!leg) {
      sim.free();
      return { ok: false, tracks: p.tracks, ticks: -1, phase: g.name, best };
    }
    sim.load(from);
    for (let t = 0; t < leg[0].length; t++) sim.step(leg.map((q) => q[t]));
    leg.forEach((q, i) => (p.tracks[i] = p.tracks[i].concat(q)));
    p.names.push(g.name);
    p.cuts.push(p.tracks[0].length);
    o.log?.(`ok ${label}, ${(leg[0].length / 60).toFixed(1)} s (${how})`);
    o.onGoal?.(p);
  }
  const { bikes } = sim.view();
  sim.free();
  const { x, y } = bikes[0].chassis;
  return { ok: true, tracks: p.tracks, ticks: Math.max(...bikes.map((b) => b.finishTick)), best: { x, y } };
}

/**
 * Joue le compte à rebours puis les buts déjà atteints, tant qu'ils tiennent. On ne compare pas d'empreinte : après une
 * retouche du niveau ou du plan, tout ce qui précède la retouche reste bon à prendre.
 */
function replayGoals(sim: Sim, goals: Goal[], n: number, old?: Progress): Progress {
  const start = Array.from({ length: n }, () => new Array<InputBits>(COUNTDOWN_TICKS).fill(mk(0)));
  for (let t = 0; t < COUNTDOWN_TICKS; t++) sim.step(start.map((q) => q[t]));
  let keep = 0;
  let safe = sim.save();
  let t = COUNTDOWN_TICKS;
  while (old && old.tracks.length === n && keep < goals.length && old.names[keep] === goals[keep].name) {
    let fell = false;
    for (; t < old.cuts[keep] && !fell; t++) {
      sim.step(old.tracks.map((q) => q[t]));
      fell = sim.events.some((e) => e.type === 'crash');
    }
    if (fell || !reached(goals[keep], sim.view())) break;
    safe = sim.save();
    keep++;
  }
  sim.load(safe);
  if (!old || !keep) return { names: [], cuts: [], tracks: start };
  return { names: old.names.slice(0, keep), cuts: old.cuts.slice(0, keep), tracks: old.tracks.map((q) => q.slice(0, old.cuts[keep - 1])) };
}

/** Le pilote scripté tente l'étape : on garde la plus rapide de quatre parties, avec trois de plus si aucune n'aboutit. */
function drive(sim: Sim, level: LevelDef, from: SimState, g: Goal, n: number): InputBits[][] | null {
  const score = g.score ?? ((v: WorldView) => v.bikes[g.player].chassis.x);
  let win: InputBits[][] | null = null;
  // tenir une entrée constante donne toujours la même partie : une seule suffit
  for (let seed = 1; seed <= (typeof g.idle === 'number' ? 1 : win ? 4 : 7); seed++) {
    // réflexes de 2 à 6 ticks : sept conduites vraiment différentes, plutôt que sept fois la même
    const pilot = new Pilot(level, g.player, random(seed * 31), 2 + (seed % 3) * 2);
    const leg: InputBits[][] = Array.from({ length: n }, () => []);
    const limit = win ? win[0].length - 1 : Math.min(g.maxTicks ?? 900, 900);
    sim.load(from);
    let v = sim.view();
    let far = -1e9;
    let idle = 0;
    // plus de 5,5 s sans mieux faire : ce but demande une vraie recherche (sauf s'il consiste à attendre)
    for (let t = 0; t < limit && (idle < 330 || g.idle !== undefined); t++) {
      const input = pilot.act(v, g);
      if (decodeInput(input).respawn) break;
      const all = inputs(g, v, input, n);
      sim.step(all);
      all.forEach((q, i) => leg[i].push(q));
      if (sim.events.some((e) => e.type === 'crash')) break;
      v = sim.view();
      if (reached(g, v)) {
        win = leg;
        break;
      }
      if (score(v) > far + 0.2) {
        far = score(v);
        idle = 0;
      } else idle++;
    }
  }
  return win;
}

/** Ce que le bot peut faire pendant un pas : gaz, corps, frein. Peu d'actions, mais assez pour tout le jeu. */
const ACTIONS: InputBits[] = [mk(1, 0), mk(1, 1), mk(1, -1), mk(0.5, 0.4), mk(0.5, -0.5), mk(0, 0), mk(0, 1), mk(0, -1), mk(0, 0, 1), mk(0, 0.7, 0.5), mk(0, -0.7, 0.5)];
/**
 * Essais successifs sur un même but : [largeur du faisceau, durée d'un pas en ticks]. Élargir suffit en général ;
 * changer le pas décale tous les gestes et débloque les passages où le bon instant tombait entre deux décisions.
 */
const TRIES = [[1, 9], [2, 9], [2, 7], [3, 11], [3, 5]];
/** États en retrait mis de côté à chaque pas, et nombre de pas dont on se souvient. */
const RESERVE = 10;
const MEMORY = 60;
/** Pas sans progrès (~4 s) avant de reprendre une réserve, et reprises avant d'abandonner. */
const STALE = 26;
const MAX_BACKS = 160;

interface Node {
  state: SimState;
  view: WorldView;
  score: number;
  depth: number;
  /** ce qui a mené ici depuis `parent` : une entrée par tick, pour chaque joueur */
  played: InputBits[][];
  parent: Node | null;
}

/**
 * Recherche en faisceau « patiente ». Un faisceau ordinaire ne garde que les états les plus avancés : devant une
 * flamme allumée, ils meurent tous ensemble alors qu'il suffisait d'arriver une seconde plus tard. Ici, chaque pas met
 * de côté quelques états en retrait ; quand le faisceau s'éteint ou piétine, on repart des plus récents.
 */
function search(sim: Sim, from: SimState, g: Goal, n: number, beam: number, hold: number): { leg: InputBits[][] | null; best: { x: number; y: number } } {
  const score = g.score ?? ((v: WorldView) => v.bikes[g.player].chassis.x);
  /** à score voisin, on préfère une moto lancée, droite et le corps au neutre : elle a plus d'avenir */
  const promise = (v: WorldView) => {
    const b = v.bikes[g.player];
    return score(v) + 0.12 * Math.min(b.speed, 12) + 0.5 * Math.cos(b.chassis.a) - 0.02 * Math.abs(b.lean);
  };
  sim.load(from);
  const maxDepth = Math.ceil((g.maxTicks ?? 60 * 90) / hold);
  let front: Node[] = [{ state: from, view: sim.view(), score: 0, depth: 0, played: [], parent: null }];
  const reserves: Node[][] = [];
  const setAside = new Set<string>();
  let best = { x: -1e9, y: 0, score: -1e9 };
  let peak = -1e9;
  let stale = 0;
  let backs = 0;
  for (let step = 0; step < maxDepth * 6; step++) {
    if (!front.length || front[0].depth >= maxDepth || stale > STALE) {
      while (reserves.at(-1)?.length === 0) reserves.pop();
      const back = reserves.pop();
      if (!back || ++backs > MAX_BACKS) break;
      front = back;
      peak = -1e9;
      stale = 0;
    }
    let found: Node | null = null;
    const next: Node[] = [];
    for (const node of front)
      for (const action of ACTIONS) {
        const nd = advance(sim, g, node, action, n, hold, promise);
        if (!nd) continue;
        if (nd.score > best.score) best = { ...nd.view.bikes[g.player].chassis, score: nd.score };
        if (!reached(g, nd.view)) next.push(nd);
        else if (!found || nd.score > found.score) found = nd;
      }
    if (found) return { leg: unroll(found, n), best };

    // un seul état par case (position, assiette, vitesse) : sinon le faisceau se remplit de jumeaux
    next.sort((a, b) => b.score - a.score);
    const cells = new Set<string>();
    const kept: Node[] = [];
    const reserve: Node[] = [];
    let lastX = Infinity;
    for (const nd of next) {
      const { chassis, speed, vy } = nd.view.bikes[g.player];
      const cell = [chassis.x / 0.35, chassis.y / 0.35, chassis.a / 0.22, speed / 1.2, vy / 1.5].map(Math.round).join();
      if (cells.has(cell)) continue;
      cells.add(cell);
      if (kept.length < beam) kept.push(nd);
      else {
        // en réserve : des états échelonnés vers l'arrière, jamais deux fois le même au même moment
        const key = `${nd.depth}|${cell}`;
        if (reserve.length >= RESERVE || chassis.x >= lastX - 0.25 || setAside.has(key)) continue;
        setAside.add(key);
        reserve.push(nd);
      }
      lastX = chassis.x;
    }
    reserves.push(reserve);
    if (reserves.length > MEMORY) reserves.shift();
    front = kept;
    if (kept.length && kept[0].score > peak + 0.4) {
      peak = kept[0].score;
      stale = 0;
    } else stale++;
  }
  return { leg: null, best };
}

/** Joue une action pendant un pas entier ; null si quelqu'un tombe. */
function advance(sim: Sim, g: Goal, node: Node, action: InputBits, n: number, hold: number, promise: (v: WorldView) => number): Node | null {
  sim.load(node.state);
  const played: InputBits[][] = [];
  let v = node.view;
  for (let k = 0; k < hold; k++) {
    // la vue coûte cher : on ne la relit en cours de pas que si l'autre joueur réagit à ce qu'il voit
    if (k > 0 && n > 1 && typeof g.other === 'function') v = sim.view();
    const all = inputs(g, v, action, n);
    played.push(all);
    sim.step(all);
    if (sim.events.some((e) => e.type === 'crash')) return null;
  }
  v = sim.view();
  return { state: sim.save(), view: v, score: promise(v), depth: node.depth + 1, played, parent: node };
}

/** Remonte d'un état à l'origine : les pistes de chaque joueur. */
function unroll(end: Node, n: number): InputBits[][] {
  const chain: InputBits[][][] = [];
  for (let nd: Node | null = end; nd; nd = nd.parent) chain.push(nd.played);
  const ticks = chain.reverse().flat();
  return Array.from({ length: n }, (_, i) => ticks.map((all) => all[i]));
}

/** Rejoue des pistes et renvoie la simulation finale (à libérer par l'appelant) et ses évènements. */
export function replay(level: LevelDef, setups: PlayerSetup[], tracks: ArrayLike<InputBits>[]): { sim: Sim; events: SimEvent[] } {
  const sim = new Sim(level, setups);
  const events: SimEvent[] = [];
  const n = Math.max(...tracks.map((t) => t.length));
  for (let t = 0; t < n && !sim.over; t++) {
    sim.step(tracks.map((tr) => tr[t] ?? mk(0)));
    events.push(...sim.events);
  }
  return { sim, events };
}

import { mk, type InputBits } from '../src/shared/input';
import { foundry } from '../src/shared/levels/foundry';
import type { BalanceDef, LevelDef, WorldView } from '../src/shared/types';
import type { Goal } from './lib/solver';

/**
 * Plans de coopération de la fonderie, découpés par section : foundrySections[niveau][k] mène au checkpoint k.
 * Une tranche isolée (tools/dev/foundry-run.ts) n'a ni les mêmes objets ni les mêmes numéros de checkpoint :
 * tout passe donc par les identifiants, relus dans le niveau courant.
 */
const levels = foundry();
interface Ctx {
  level: LevelDef;
  cp: number;
}
const ctx: Record<string, Ctx> = Object.fromEntries(levels.map((level) => [level.id, { level, cp: 0 }]));
export const setSlice = (id: string, level: LevelDef, cp: number): void => {
  ctx[id] = { level, cp };
};

/** Objectif enrichi pour le pilote moyen : `park` = où s'arrêter. */
export type FoundryGoal = Goal & { park?: number; /** allure maximale conseillée */ slow?: number; /** entrée constante à essayer d'abord */ idle?: InputBits };

const HOLD = mk(0, 0, 0.4);
const X = (v: WorldView, p: number) => v.bikes[p].chassis.x;
/** les deux roues au sol, moto à peu près dans la pente : elle ne basculera plus */
const posed = (v: WorldView, p: number) => v.bikes[p].rearGround !== null && v.bikes[p].frontGround !== null && Math.abs(v.bikes[p].chassis.a) < 0.6;
const near = (v: number, x: number, tol: number) => Math.abs(v - x) < tol;

function planner(id: string) {
  const full = levels.find((l) => l.id === id)!;
  const mechX = (m: string): number => {
    const d = full.mechs.find((q) => q.id === m)!;
    return 'x' in d ? d.x : 'path' in d ? d.path[0][0] : 0;
  };
  return {
    x: mechX,
    cpX: (k: number) => full.checkpoints[k].x,
    prop: (v: WorldView, p: string) => v.props[ctx[id].level.props.findIndex((q) => q.id === p)],
    mech: (v: WorldView, m: string) => v.mechs[ctx[id].level.mechs.findIndex((q) => q.id === m)],
    /** se garer autour de x (un nombre, ou l'identifiant d'une plaque) */
    park(player: number, at: number | string, o: Partial<FoundryGoal> & { minY?: number } = {}): FoundryGoal {
      const floor = o.minY ?? -1e9;
      const x = typeof at === 'string' ? mechX(at) : at;
      return { player, name: `garer ${at}`, park: x, settle: true, score: (v) => { const u = v.bikes[player].speed; return -Math.abs(X(v, player) + (u * Math.abs(u)) / 18 - x) - 0.1 * Math.abs(X(v, player) - x) - 0.1 * Math.min(12, u) - 4 * Math.max(0, floor - v.bikes[player].chassis.y); }, done: (v) => near(X(v, player), x, 0.75) && posed(v, player) && v.bikes[player].chassis.y > floor, other: HOLD, maxTicks: 60 * 25, ...o };
    },
    /** dépasser x */
    go(player: number, x: number, o: Partial<FoundryGoal> = {}): FoundryGoal {
      return { player, name: `passer x=${x.toFixed(0)}`, done: (v) => X(v, player) > x && v.bikes[player].airTicks < 6, other: HOLD, maxTicks: 60 * 25, ...o };
    },
    /** rester en place (garé en x) jusqu'à ce qu'une condition soit vraie */
    wait(player: number, name: string, done: (v: WorldView) => boolean, o: Partial<FoundryGoal> = {}): FoundryGoal {
      return { player, name, done, score: (v) => -Math.abs(v.bikes[player].speed), other: HOLD, maxTicks: 60 * 12, idle: HOLD, ...o };
    },
    /** atteindre le checkpoint d'équipe k */
    team(player: number, k: number, o: Partial<FoundryGoal> & { short?: boolean } = {}): FoundryGoal {
      return { player, name: `checkpoint ${k}`, park: full.checkpoints[k].x - (o.short ? 0.4 : 0.2), done: (v) => v.teamCheckpoint >= k - ctx[id].cp && posed(v, player) && v.bikes[player].speed < 5, other: HOLD, maxTicks: 60 * 25, ...o };
    },
    finish(player: number, o: Partial<FoundryGoal> = {}): FoundryGoal {
      return { player, name: 'arrivée', done: (v) => v.bikes[player].status === 'finished', other: HOLD, maxTicks: 60 * 40, ...o };
    },
  };
}
/** plein gaz sur les rouleaux, poids vers l'avant */
const SPIN = mk(1, 0.6);
/** l'autre joueur entretient la dynamo tant qu'il est calé dessus, et freine dès que la cale s'efface */
const spinAt = (p: number, x: number) => (v: WorldView): InputBits => (near(X(v, p), x, 0.5) ? SPIN : HOLD);

// ───────────────────────── foundry-3 ─────────────────────────
const f3 = planner('foundry-3');
const scale = levels.find((l) => l.id === 'foundry-3')!.mechs.find((m) => m.id === 'scale')! as BalanceDef;
const SCALE_A = scale.a[0];
const SCALE_B = scale.b[0];
/** niveau du plancher haut */
const SCALE_Y = scale.b[1] + scale.travel;
const F3: FoundryGoal[][] = [
  // 1. brûleurs : 0 devant, 1 derrière
  [
    f3.park(0, 11),
    f3.park(1, 'a1'),
    f3.park(0, 'a2'),
    f3.park(1, 16.3),
    f3.park(0, f3.x('a3') + 10.6),
    f3.park(1, 'a3'),
    f3.park(0, 'a4'),
    f3.park(1, f3.x('a4') - 3),
    f3.park(0, f3.cpX(0) + 2.4),
    f3.team(1, 0, { short: true }),
  ],
  // 2. wagonnet
  [
    { player: 0, name: 'pousser', score: (v) => f3.prop(v, 'cart').x * 3 + X(v, 0) * 0.1, done: (v) => (v.signals.cart ?? 0) > 0, other: mk(1, 0), maxTicks: 60 * 20 },
    f3.wait(0, 'la rampe se relève', (v) => f3.mech(v, 'cart-ramp').value > 0.98),
    f3.park(0, f3.cpX(1) + 2.8),
    f3.team(1, 1),
  ],
  // 3. balance : 0 saute la trémie, 1 descend et sert de poids, 0 lâche la bobine, 1 remonte
  [
    f3.park(0, SCALE_B - 6, { minY: SCALE_Y }),
    { player: 1, name: 'descendre', slow: 4, score: (v) => -v.bikes[1].chassis.y * 2 + Math.min(X(v, 1), SCALE_B - 6) * 0.6, done: (v) => v.bikes[1].chassis.y < SCALE_Y - 3.6 && posed(v, 1), other: HOLD, maxTicks: 60 * 15 },
    f3.park(1, SCALE_A, { name: 'peser sur la nacelle', slow: 6, done: (v) => near(X(v, 1), SCALE_A, 0.9) && f3.mech(v, 'scale').value < 0.02 }),
    f3.park(0, 'drop', { minY: SCALE_Y, maxTicks: 60 * 8 }),
    f3.wait(1, 'remonter', (v) => f3.mech(v, 'scale').value > 0.985),
    f3.park(1, SCALE_A + 4.2),
    f3.park(0, f3.cpX(2) + 2.8),
    f3.team(1, 2),
  ],
  // 4. dynamos : 1 charge pour 0, puis 0 charge pour 1
  [
    f3.park(0, 'valve'),
    f3.park(1, f3.x('d1') + 0.66, { name: 'caler la roue sur la dynamo 1', slow: 5, done: (v) => near(X(v, 1), f3.x('d1') + 0.66, 0.25) && posed(v, 1) }),
    f3.wait(1, 'charger 1', (v) => f3.mech(v, 'gate').value > 0.95, { idle: SPIN }),
    f3.park(0, f3.x('d2') + 0.66, { name: 'passer la vanne et caler la dynamo 2', slow: 7, other: spinAt(1, f3.x('d1') + 0.66), done: (v) => near(X(v, 0), f3.x('d2') + 0.66, 0.3) && posed(v, 0) }),
    f3.park(1, 'valve'),
    f3.wait(0, 'charger 2', (v) => f3.mech(v, 'gate').value > 0.95, { idle: SPIN }),
    f3.park(1, f3.x('gate') + 2.6, { other: spinAt(0, f3.x('d2') + 0.66), slow: 6, name: 'passer la vanne' }),
    f3.park(0, f3.cpX(3) + 2.8),
    f3.team(1, 3),
  ],
  // 5. le pont tenu par l'autre
  [
    f3.park(0, f3.x('e1') + 3),
    f3.park(1, 'e1'),
    f3.wait(1, 'baisser le pont', (v) => f3.mech(v, 'span').value > 0.985),
    f3.park(0, 'e2'),
    f3.go(1, f3.x('span') + 8.5),
    f3.park(0, f3.cpX(4) + 3),
    f3.team(1, 4),
  ],
  // 6. sortie, chacun à son tour
  [f3.finish(0), f3.finish(1)],
];

// ───────────────────────── foundry-4 ─────────────────────────
const f4 = planner('foundry-4');
const F4: FoundryGoal[][] = [
  // 1. bascule : 1 fait contrepoids, 0 monte puis sort le vérin
  [
    f4.park(0, f4.x('herse') - 2.6, { slow: 9 }),
    f4.park(1, 'weight', { slow: 4, done: (v) => near(X(v, 1), f4.x('weight'), 0.9) && (v.signals.weight ?? 0) > 0 }),
    f4.park(0, 'jack-plate'),
    f4.wait(0, 'sortir le vérin', (v) => f4.mech(v, 'jack').value > 0.98),
    f4.park(1, f4.x('herse') + 3, { slow: 9 }),
    f4.park(0, f4.cpX(0) + 2.4),
    f4.team(1, 0, { short: true }),
  ],
  // 2. lingot sur la plaque, pont
  [
    { player: 0, name: 'pousser', score: (v) => f4.prop(v, 'ingot').x * 3 + X(v, 0) * 0.1, done: (v) => (v.signals.weigh ?? 0) > 0, other: mk(1, 0), maxTicks: 60 * 20 },
    f4.wait(0, 'le pont descend', (v) => f4.mech(v, 'span').value > 0.985),
    f4.park(0, f4.cpX(1) + 2.8),
    f4.team(1, 1),
  ],
  // 3. la butte et son brûleur
  [f4.park(0, f4.cpX(2) + 2.8), f4.team(1, 2)],
  // 4. monte-charge : 0 à la dynamo, 1 monte et ouvre la grille
  [
    f4.park(0, f4.x('dyno') + 0.66, { name: 'caler la dynamo', slow: 5, done: (v) => near(X(v, 0), f4.x('dyno') + 0.66, 0.25) && posed(v, 0) }),
    f4.park(1, 'lift', { slow: 5 }),
    f4.wait(0, 'faire monter le monte-charge', (v) => f4.mech(v, 'lift').value > 0.99, { idle: SPIN }),
    f4.park(1, 'grid-plate', { other: spinAt(0, f4.x('dyno') + 0.66) }),
    f4.wait(1, 'ouvrir la grille', (v) => f4.mech(v, 'grid').value > 0.98),
    f4.park(0, f4.cpX(3) + 2.8),
    f4.team(1, 3),
  ],
  // 5. la porte du four, puis chacun son sprint
  [
    f4.park(0, f4.x('go-plate') + 1.6),
    f4.park(1, f4.x('go-plate') - 1.6, { done: (v) => (v.signals.go ?? 0) > 0 && posed(v, 1) }),
    f4.finish(0),
    f4.finish(1),
  ],
];

export const foundrySections: Record<string, FoundryGoal[][]> = { 'foundry-3': F3, 'foundry-4': F4 };

export const foundryPlans: Record<string, Goal[]> = Object.fromEntries(Object.entries(foundrySections).map(([id, s]) => [id, s.flat()]));

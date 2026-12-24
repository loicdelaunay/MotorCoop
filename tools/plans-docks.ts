import { mk, type InputBits } from '../src/shared/input';
import type { WorldView } from '../src/shared/types';
import { docks } from '../src/shared/levels/docks';
import type { Goal } from './lib/solver';

/** Étape lisible aussi par le pilote moyen (tools/dev/docks-duo.ts) : où aller, quand patienter. */
export interface Step extends Goal {
  target?: number;
  tol?: number;
  /** rester immobile tant que c'est vrai */
  still?: (v: WorldView) => boolean;
  /** vitesse maximale raisonnable */
  vmax?: number;
}
/** Frein tenu à l'arrêt, sans enclencher la marche arrière. */
const HOLD = mk(0, 0, 0.4);
type Other = InputBits | ((v: WorldView) => InputBits);
const X = (v: WorldView, p: number) => v.bikes[p].chassis.x;
const Y = (v: WorldView, p: number) => v.bikes[p].chassis.y;

/** Position d'un mécanisme par son identifiant. */
const pose = (level: string, id: string) => {
  const k = docks()
    .find((l) => l.id === level)!
    .mechs.findIndex((m) => m.id === id);
  return (v: WorldView) => v.mechs[k].pose;
};
const cover = pose('docks-3', 'panneau');
const lift = pose('docks-3', 'monte-charge');
const hatch = pose('docks-4', 'panneau');
const crane = pose('docks-4', 'grue');

/** p roule jusqu'à dépasser x (pendant que l'autre fait `other`). */
export const go = (p: number, x: number, name: string, other: Other = HOLD, minY = -99, maxTicks = 60 * 25): Step => ({
  player: p,
  name,
  target: x + 1.5,
  other,
  maxTicks,
  done: (v) => X(v, p) > x && Y(v, p) > minY && v.bikes[p].status === 'riding' && tilt(v, p) < 0.45,
  score: (v) => X(v, p),
});
/** Les deux roues au sol, moto calme : sinon elle bascule dès que le bot passe à l'autre joueur. */
const tilt = (v: WorldView, p: number): number => Math.abs(Math.atan2(Math.sin(v.bikes[p].chassis.a), Math.cos(v.bikes[p].chassis.a)));
const stable = (v: WorldView, p: number): boolean => {
  const b = v.bikes[p];
  return b.rearGround !== null && b.frontGround !== null && Math.abs(b.vy) < 0.8 && Math.abs(b.rearSpin) < 6 && b.throttle < 0.6;
};
/** p se gare à x (±tol), à l'arrêt. */
export const park = (p: number, x: number, name: string, other: Other = HOLD, tol = 0.6, minY = -99, decel = 4, maxTicks = 60 * 20): Step => ({
  player: p,
  name,
  target: x,
  tol,
  other,
  maxTicks,
  settle: true,
  done: (v) => Math.abs(X(v, p) - x) < tol && Y(v, p) > minY && stable(v, p),
  score: (v) => {
    const d = Math.abs(X(v, p) - x);
    const s = Math.abs(v.bikes[p].speed);
    // freiner à temps vaut mieux qu'arriver le plus près le plus vite
    const b = v.bikes[p];
    const lifted = (b.rearGround === null ? 1 : 0) + (b.frontGround === null ? 1 : 0);
    return -d - (d < 5 ? 3 * tilt(v, p) : 0) - 6 * Math.max(0, tilt(v, p) - 0.6) - (d < 25 ? 0.8 * lifted : 0) - 1.6 * Math.max(0, s - Math.sqrt(decel * d)) - (d < tol ? 0.4 * s : 0) - 0.12 * Math.min(v.bikes[p].speed, 12);
  },
});
/** p attend qu'une condition soit vraie en restant sur place. */
export const wait = (p: number, name: string, ok: (v: WorldView) => boolean, other: Other = HOLD, maxTicks = 60 * 12): Step => {
  let x0: number | null = null;
  return {
    player: p,
    name,
    other,
    maxTicks,
    still: () => true,
    done: ok,
    score: (v) => {
      x0 ??= X(v, p);
      return -Math.abs(X(v, p) - x0) - 0.12 * Math.min(v.bikes[p].speed, 12);
    },
  };
};

/** a = moto de tête, b = moto de derrière au début de la section. */
const s3bridge = (a: number, b: number): Step[] => [
  park(a, 16.5, 'pont : elle attend au bord'),
  park(b, 10.5, 'pont : la seconde tient la plaque'),
  park(a, 34.6, 'pont : la première passe et prend la plaque d’en face'),
  park(b, 30, 'pont : la seconde passe', HOLD, 1),
  park(a, 42.4, 'pont : libère la place'),
];
const s3seesaw = (a: number, b: number): Step[] => [
  park(a, 52.6, 'bascule : la première près du pivot', HOLD, 0.6),
  park(b, 48, 'bascule : la seconde fait contrepoids', HOLD, 0.5),
  park(a, 68, 'bascule : la première monte et tient le vérin', HOLD, 0.6, 3),
  park(b, 64.2, 'bascule : la seconde traverse', HOLD, 0.8, 3),
  park(a, 87.7, 'bloc : au contact', HOLD, 0.9),
  park(b, 85.2, 'bloc : juste derrière', HOLD, 1.1),
];
const PUSH = mk(1, -0.5);
const s3block = (a: number, b: number): Step[] => [
  {
    player: b,
    name: 'bloc : poussée à deux',
    target: 92.6,
    vmax: 1.6,
    other: (v) => (v.props[0].a < -0.25 || v.props[0].y < 0.3 || X(v, a) > 93.85 ? HOLD : v.bikes[a].speed > 1.5 ? mk(0.5, -0.2) : PUSH),
    maxTicks: 60 * 25,
    done: (v) => v.signals.cale > 0.5,
    score: (v) => v.props[0].x * 3 + X(v, b) * 0.2 - Math.max(0, v.bikes[b].speed - 1.6) * 2 - Math.max(0, X(v, b) - 92) * 8,
  },
  park(a, 93, 'bloc : la première s’arrête au bord', HOLD, 1.5),
  wait(a, 'bloc : le panneau se referme', (v) => cover(v).x < 95.6),
];
const s3dyno = (a: number, b: number): Step[] => [
  park(a, 123.2, 'dynamo : la première sur les rouleaux', HOLD, 0.2),
  park(b, 108.4, 'dynamo : la seconde approche', HOLD, 1.2),
  park(b, 116.2, 'dynamo : la seconde sur le plateau', HOLD, 0.9, 0.5),
  { player: b, name: 'dynamo : montée', target: 123, still: (v) => lift(v).y < 4.58, other: mk(1, 0.6), maxTicks: 60 * 12, done: (v) => X(v, b) > 121 && Y(v, b) > 5 && stable(v, b), score: (v) => (Y(v, b) > 5 ? 20 + X(v, b) - 116 : Y(v, b) * 2 - Math.max(0, Math.abs(X(v, b) - 116.3) - 0.6) * 4) },
  park(b, 122.4, 'dynamo : laisse redescendre le plateau', mk(0), 1),
  wait(b, 'dynamo : plateau en bas', (v) => v.signals.dynamo < 0.02 && v.signals.passager < 0.5 && lift(v).y < 0.05),
  { player: a, name: 'dynamo : recule sur le plateau', target: 116.3, other: HOLD, settle: true, maxTicks: 60 * 12, done: (v) => X(v, a) > 115.4 && X(v, a) < 117.2, score: (v) => -Math.abs(X(v, a) - 116.3) - 0.12 * Math.min(v.bikes[a].speed, 12) - Math.max(0, v.bikes[a].speed) },
  // plaque « haut » : la seconde renvoie l'ascenseur
  { player: b, name: 'dynamo : la seconde prend la plaque du haut', target: 126.4, other: HOLD, maxTicks: 60 * 12, done: (v) => Math.abs(X(v, b) - 126.4) < 1.3 && v.signals.haut > 0.5 && lift(v).y > 4.58, score: (v) => -Math.abs(X(v, b) - 126.4) - 0.2 * Math.abs(v.bikes[b].speed) },
  park(a, 121.6, 'dynamo : la première sort en haut', HOLD, 0.9, 5),
];
const s3relay = (a: number, b: number): Step[] => [
  park(a, 144.2, 'relais : la première devant la porte 1', HOLD, 1),
  park(b, 140.4, 'relais : la seconde tient la plaque 1'),
  park(a, 159, 'relais : la première prend la plaque 2'),
  park(b, 151.8, 'relais : la seconde passe la porte 1', HOLD, 1),
  park(a, 164.8, 'relais : la première devant la porte 2'),
  park(b, 159, 'relais : la seconde tient la plaque 2'),
  park(a, 176.4, 'relais : la première prend la plaque 3'),
  park(b, 171.4, 'relais : la seconde passe la porte 2', HOLD, 1),
];
const finish = (p: number, name: string): Step => ({
  player: p,
  name,
  other: (v) => (v.bikes[1 - p].status === 'finished' ? mk(0) : HOLD),
  maxTicks: 60 * 40,
  done: (v) => v.bikes[p].status === 'finished',
  score: (v) => X(v, p),
});
const s3end = (a: number, b: number): Step[] => [park(a, 190.5, 'fin : la première attend'), park(b, 186.6, 'fin : dernier checkpoint', HOLD, 1), finish(a, 'fin : la première'), finish(b, 'fin : la seconde')];
/** docks-4 : a monte par la passerelle, pousse le lest ; b monte dans la nacelle. */
const s4board = (a: number, b: number): Step[] => [
  park(b, 1.2, 'embarquement : la seconde tient la plaque', HOLD, 1),
  park(a, 20.2, 'embarquement : la première monte la passerelle', HOLD, 0.8, 3, 9),
  park(b, 7.7, 'embarquement : la seconde dans la nacelle', HOLD, 0.6),
  {
    player: a,
    name: 'embarquement : la première pousse le lest',
    target: 24.6,
    vmax: 3,
    other: HOLD,
    maxTicks: 60 * 25,
    done: (v) => v.signals.lest > 0.5 && hatch(v).x < 28.95,
    score: (v) => Math.min(v.props[0].x, 30) * 3 - Math.max(0, X(v, a) - 27) * 6 - 0.5 * Math.max(0, v.bikes[a].speed - 2.5) - Math.max(0, v.props[0].y) + X(v, a) * 0.1,
  },
  park(a, 46.5, 'embarquement : la première avance', HOLD, 0.8),
  park(b, 42.6, 'embarquement : la seconde débarque', HOLD, 1, 2),
];
const s4gondola = (a: number, b: number): Step[] => [
  park(a, 54.4, 'grande nacelle : la première', HOLD, 0.6),
  park(b, 51.5, 'grande nacelle : la seconde', HOLD, 0.6),
  wait(a, 'grande nacelle : descente', (v) => Y(v, a) < 1.14 && tilt(v, b) < 0.3),
  // la seconde avance dans la foulée : seule à bord, elle remonterait doucement
  park(a, 66, 'grande nacelle : la première sort', (v) => (X(v, a) - X(v, b) > 2.8 && X(v, b) < 54.4 ? mk(0.4, 0) : HOLD), 0.8),
  park(b, 58.2, 'grande nacelle : la seconde sort', HOLD, 0.5, -99, 7),
];
/** p voyage sur la plateforme de grue : il reste au milieu, puis descend sur le pont quand elle accoste. */
const ride = (p: number, name: string): Step => ({
  target: 88.2,
  still: (v) => crane(v).x < 80.9,
  // bien arrêté avant sa plaque, sinon la grue ne revient jamais
  settle: true,
  player: p,
  name,
  other: HOLD,
  maxTicks: 60 * 25,
  done: (v) => X(v, p) > 87.2 && X(v, p) < 88.9 && Y(v, p) > 4.4 && stable(v, p),
  score: (v) => {
    const c = crane(v);
    const on = X(v, p) - (c.x + 2.3);
    const docked = c.x > 80.9;
    const d = Math.abs(X(v, p) - 88.2);
    return (docked ? 20 - d - 0.8 * Math.max(0, Math.abs(v.bikes[p].speed) - Math.sqrt(10 * d)) : c.y + c.x * 0.5 - 40 - 6 * Math.max(0, Math.abs(on) - 0.4) - 2 * tilt(v, p)) - 0.12 * Math.min(v.bikes[p].speed, 12) - (docked ? 0 : 0.5 * Math.abs(on));
  },
});
const s4crane = (a: number, b: number): Step[] => [
  park(a, 76.3, 'grue : la première embarque', HOLD, 0.6, 1),
  park(b, 61.2, 'grue : la seconde tient la plaque', HOLD, 0.8),
  ride(a, 'grue : la première est déposée'),
  // la première s'arrête avant sa plaque : la grue revient chercher l'autre
  park(b, 71, 'grue : la seconde relâche et attend', HOLD, 0.8),
  wait(b, 'grue : elle redescend', (v) => crane(v).y < 0.52),
  park(b, 76.3, 'grue : la seconde embarque', HOLD, 0.6, 1),
  park(a, 92, 'grue : la première prend la plaque du pont', HOLD, 0.9, 4),
  ride(b, 'grue : la seconde est déposée'),
];
const s4end = (a: number, b: number): Step[] => [park(a, 104.5, 'sprint : la première au départ', HOLD, 1), park(b, 100.6, 'sprint : la seconde au départ', HOLD, 1), finish(a, 'sprint : la première'), finish(b, 'sprint : la seconde')];
export const docksPlans: Record<string, Goal[]> = {
  'docks-3': [...s3bridge(0, 1), ...s3seesaw(0, 1), ...s3block(0, 1), ...s3dyno(0, 1), ...s3relay(1, 0), ...s3end(1, 0)],
  'docks-4': [...s4board(0, 1), ...s4gondola(0, 1), ...s4crane(0, 1), ...s4end(0, 1)],
};
export const parts = { s3bridge, s3seesaw, s3block, s3dyno, s3relay, s3end, s4board, s4gondola, s4crane, s4end };

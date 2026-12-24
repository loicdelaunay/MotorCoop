import { GEO } from '@shared/bikes';
import type { BikeView, Pose } from '@shared/types';
import type { Machine } from './machines';
import { drawnRider, TORSO } from '@shared/riderpose';
import type { RiderKit } from './suit';

export interface V {
  x: number;
  y: number;
}
/** Articulations du pilote, toutes dans le repère du monde. */
export interface Joints {
  hip: V;
  shoulder: V;
  /** creux du dos : le buste suit une courbe de Bézier hanche → dos → épaule */
  back: V;
  head: Pose;
  elbow: V;
  /** centre de la main */
  hand: V;
  knee: V;
  ankle: V;
  foot: number;
  /** côté opposé, légèrement décalé */
  farElbow: V;
  farHand: V;
  farKnee: V;
  farAnkle: V;
  farFoot: number;
}
const v = (): V => ({ x: 0, y: 0 });
export const makeJoints = (): Joints => ({
  hip: v(), shoulder: v(), back: v(), head: { x: 0, y: 0, a: 0 }, elbow: v(), hand: v(), knee: v(), ankle: v(), foot: 0,
  farElbow: v(), farHand: v(), farKnee: v(), farAnkle: v(), farFoot: 0,
});

export const wrap = (a: number): number => a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const mixv = (a: number, b: number, t: number): number => a + (b - a) * t;
const rot = (x: number, y: number, a: number): V => {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: x * c - y * s, y: x * s + y * c };
};
/** Point du repère p vers le monde. */
export function toWorld(p: Pose, x: number, y: number, out: V = v()): V {
  const r = rot(x, y, p.a);
  out.x = p.x + r.x;
  out.y = p.y + r.y;
  return out;
}
export function toLocal(p: Pose, x: number, y: number): V {
  return rot(x - p.x, y - p.y, -p.a);
}

/**
 * Cinématique inverse à deux segments. side = +1 : l'articulation sort à gauche du sens a → b.
 * Si b est trop loin, les deux segments s'allongent un peu au lieu de lâcher prise.
 */
export function twoBone(a: V, b: V, l1: number, l2: number, side: 1 | -1, out: V): void {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.max(1e-4, Math.hypot(dx, dy));
  const k = d > (l1 + l2) * 0.995 ? d / ((l1 + l2) * 0.995) : 1;
  const p = l1 * k, q = l2 * k;
  const m = clamp((p * p - q * q + d * d) / (2 * d), -p, p);
  const h = Math.sqrt(Math.max(0, p * p - m * m)) * side;
  out.x = a.x + (dx * m - dy * h) / d;
  out.y = a.y + (dy * m + dx * h) / d;
}

/** Hauteur de la selle, du réservoir ou du garde-boue à l'abscisse x. */
export function profile(top: Machine['top'], x: number): number {
  if (x >= top[0][0]) return top[0][1];
  for (let i = 1; i < top.length; i++)
    if (x >= top[i][0]) {
      const [x1, y1] = top[i], [x0, y0] = top[i - 1];
      return mixv(y1, y0, (x - x1) / (x0 - x1));
    }
  return top[top.length - 1][1];
}
/** décalage visuel de la jambe et du bras du côté opposé */
const FAR = { x: 0.055, y: 0.014 };
const REST = drawnRider(0);
const REST_NECK = Math.atan2(REST.head.y - REST.shoulder.y, REST.head.x - REST.shoulder.x);

/** Geste de la main proche (0 = sur la poignée) : cible dans le repère du monde, relative à l'épaule. */
export interface Gesture {
  k: number;
  x: number;
  y: number;
}

/**
 * Pose de conduite. Hanche, épaule et tête viennent de drawnRider, que la simulation utilise pour ses collisions :
 * seuls s'y ajoutent quelques centimètres de souplesse (bob) dans les chocs et la respiration.
 */
export function ride(j: Joints, b: BikeView, kit: RiderKit, bob: V, g: Gesture): void {
  const a = wrap(b.rider.a - b.chassis.a);
  const P = GEO.pegs, B = GEO.bars;
  const C = b.chassis;
  const pose = drawnRider(a);
  const at = (p: V, k: number): V => {
    const r = rot(p.x, p.y, a);
    return { x: P.x + r.x + bob.x * k, y: P.y + r.y + bob.y * k };
  };
  const hip = at(pose.hip, 0.55), sh = at(pose.shoulder, 0.8), head = at(pose.head, 0.65);
  toWorld(C, hip.x, hip.y, j.hip);
  toWorld(C, sh.x, sh.y, j.shoulder);
  const hump = 0.035 + 0.03 * clamp(-a, 0, 1);
  toWorld(C, (hip.x + sh.x) / 2 - ((sh.y - hip.y) / TORSO) * hump, (hip.y + sh.y) / 2 + ((sh.x - hip.x) / TORSO) * hump, j.back);
  const h = toWorld(C, head.x, head.y);
  j.head.x = h.x;
  j.head.y = h.y;
  // la tête cherche l'horizon, dans la limite de ce qu'un cou supporte
  const body = C.a + (Math.atan2(head.y - sh.y, head.x - sh.x) - REST_NECK) * 0.8;
  j.head.a = body + clamp(wrap(C.a * 0.45 - body), -0.42, 0.42);

  j.foot = a * (a < 0 ? 0.55 : 0.3);
  const ankle = rot(kit.ankle.x, kit.ankle.y, j.foot);
  toWorld(C, P.x + ankle.x, P.y + ankle.y, j.ankle);
  j.foot += C.a;
  toWorld(C, B.x, B.y, j.hand);
  if (g.k > 0) {
    j.hand.x = mixv(j.hand.x, j.shoulder.x + g.x, g.k);
    j.hand.y = mixv(j.hand.y, j.shoulder.y + g.y, g.k);
  }
  twoBone(j.shoulder, j.hand, GEO.armUpper, GEO.armLower + kit.palm, -1, j.elbow);
  twoBone(j.hip, j.ankle, GEO.thigh, GEO.shin, 1, j.knee);

  // côté opposé : mêmes angles vus d'un peu plus loin
  const f = rot(FAR.x, FAR.y, C.a);
  toWorld(C, B.x + FAR.x * 0.5, B.y + FAR.y, j.farHand);
  j.farAnkle.x = j.ankle.x + f.x;
  j.farAnkle.y = j.ankle.y + f.y;
  j.farFoot = j.foot;
  twoBone({ x: j.shoulder.x + f.x * 0.7, y: j.shoulder.y + f.y }, j.farHand, GEO.armUpper, GEO.armLower + kit.palm, -1, j.farElbow);
  twoBone({ x: j.hip.x + f.x, y: j.hip.y + f.y }, j.farAnkle, GEO.thigh, GEO.shin, 1, j.farKnee);
}

/** Angles retardés du bras et de la jambe opposés pendant une chute : ils battent en décalage. */
export interface Limp {
  arm: number;
  fore: number;
  thigh: number;
  shin: number;
}
export const angleOf = (a: V, b: V): number => Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
const reach = (from: V, a: number, len: number, out: V): V => {
  out.x = from.x + Math.sin(a) * len;
  out.y = from.y - Math.cos(a) * len;
  return out;
};

/** Pose de chute : les six corps physiques (RAGDOLL_PARTS), plus un second bras et une seconde jambe suggérés. */
export function tumble(j: Joints, parts: readonly Pose[], kit: RiderKit, far: Limp, dt: number, t: number): void {
  const [torso, head, armU, armL, thigh, shin] = parts;
  const U = GEO.armUpper, F = GEO.armLower, T = GEO.thigh, S = GEO.shin;
  toWorld(torso, 0, -0.275, j.hip);
  toWorld(torso, 0.01, 0.25, j.shoulder);
  toWorld(torso, -0.05, 0, j.back);
  j.head.x = head.x;
  j.head.y = head.y;
  j.head.a = head.a;
  toWorld(armU, 0, -U / 2, j.elbow);
  toWorld(armL, 0, -F / 2 - kit.palm, j.hand);
  toWorld(thigh, 0, -T / 2, j.knee);
  toWorld(shin, 0, -S / 2, j.ankle);
  j.foot = shin.a - 0.45 + Math.sin(t * 7) * 0.12;

  const k = 1 - Math.exp(-dt * 7);
  const lag = (cur: number, to: number) => cur + wrap(to - cur) * k;
  far.arm = lag(far.arm, armU.a - 0.75 + Math.sin(t * 9) * 0.35);
  far.fore = lag(far.fore, far.arm + 0.7 + Math.sin(t * 11 + 1) * 0.35);
  far.thigh = lag(far.thigh, thigh.a - 0.6 + Math.sin(t * 6) * 0.2);
  far.shin = lag(far.shin, far.thigh - 0.7 + Math.sin(t * 8 + 2) * 0.25);
  reach(j.shoulder, far.arm, U, j.farElbow);
  reach(j.farElbow, far.fore, F + kit.palm, j.farHand);
  reach(j.hip, far.thigh, T, j.farKnee);
  reach(j.farKnee, far.shin, S, j.farAnkle);
  j.farFoot = far.shin - 0.3;
}

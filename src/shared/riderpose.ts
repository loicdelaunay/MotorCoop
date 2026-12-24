import { GEO } from './bikes';
import { clamp, dcos, dsin, lerp } from './detmath';

/**
 * Pose dessinée du pilote, partagée par le dessin et par les colliders de la tête et du buste : ce qui se cogne est
 * exactement ce qu'on voit. Fonction pure et déterministe (+ - * / Math.sqrt et detmath) : la simulation peut l'appeler.
 *
 * Le corps physique est une barre rigide qui pivote autour des repose-pieds ; un vrai pilote, lui, garde les mains
 * sur le guidon et déplace son bassin. On traduit donc l'angle de la barre en une posture debout sur les repose-pieds,
 * entre trois postures réglées à l'œil : jeté en arrière, position d'attaque, couché sur le guidon.
 */
export interface RiderPose {
  head: { x: number; y: number };
  shoulder: { x: number; y: number };
  hip: { x: number; y: number };
}

const LX = GEO.rider.shoulder.x - GEO.rider.hip.x;
const LY = GEO.rider.shoulder.y - GEO.rider.hip.y;
/** Longueur du buste, de la hanche à l'épaule. */
export const TORSO = Math.sqrt(LX * LX + LY * LY);
/** Plage d'angles couverte ; au-delà, la posture ne bouge plus. */
export const LEAN_FWD = -0.7;
export const LEAN_BACK = 0.95;

/** Une posture : bassin, direction du buste (normalisée ensuite), cou. Origine aux repose-pieds, axes du châssis. */
interface Stance {
  hip: readonly [number, number];
  torso: readonly [number, number];
  neck: readonly [number, number];
}
const BACK: Stance = { hip: [-0.63, 0.55], torso: [0.8, 0.6], neck: [0.13, 0.275] };
const ATTACK: Stance = { hip: [-0.3, 0.69], torso: [0.78, 0.626], neck: [0.15, 0.262] };
const FRONT: Stance = { hip: [0.0, 0.78], torso: [0.93, 0.37], neck: [0.205, 0.222] };

/** leanAngle = rider.a - chassis.a (positif = en arrière). Résultat dans le repère PILOTE, comme GEO.rider. */
export function drawnRider(leanAngle: number): RiderPose {
  const a = clamp(leanAngle, LEAN_FWD, LEAN_BACK);
  const to = a >= 0 ? BACK : FRONT;
  const t = a >= 0 ? a / LEAN_BACK : a / LEAN_FWD;
  // départ vif, arrivée amortie : la posture répond tout de suite et se cale en fin de course
  const k = t * (1.45 - 0.45 * t);
  const mix = (p: readonly [number, number], q: readonly [number, number], i: 0 | 1): number => lerp(p[i], q[i], k);
  const hx = mix(ATTACK.hip, to.hip, 0), hy = mix(ATTACK.hip, to.hip, 1);
  const dx = mix(ATTACK.torso, to.torso, 0), dy = mix(ATTACK.torso, to.torso, 1);
  const s = TORSO / Math.sqrt(dx * dx + dy * dy);
  const sx = hx + dx * s, sy = hy + dy * s;
  const nx = sx + mix(ATTACK.neck, to.neck, 0), ny = sy + mix(ATTACK.neck, to.neck, 1);
  // des axes du châssis vers ceux de la barre pilote, inclinée de leanAngle (non borné) autour des repose-pieds
  const c = dcos(leanAngle), n = dsin(leanAngle);
  const local = (x: number, y: number) => ({ x: x * c + y * n, y: y * c - x * n });
  return { head: local(nx, ny), shoulder: local(sx, sy), hip: local(hx, hy) };
}

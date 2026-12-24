import type { BikeView, MechView, Pose } from '@shared/types';

/** Interpolation des vues de la simulation dans des objets réutilisés : rien n'est alloué pendant le jeu. */
const pose = (): Pose => ({ x: 0, y: 0, a: 0 });
export const newBike = (): BikeView => ({
  status: 'riding', chassis: pose(), rear: pose(), front: pose(), rider: pose(), ragdoll: [], vx: 0, vy: 0, speed: 0, rearSpin: 0, throttle: 0, brake: 0, lean: 0,
  rearGround: null, frontGround: null, slip: 0, emote: 0, emoteT: 0, checkpoint: -1, faults: 0, finishTick: -1, solid: false, crashT: 0, airTicks: 0,
});

const TAU = Math.PI * 2;
export function lerpPose(o: Pose, a: Pose, b: Pose, t: number): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // une réapparition n'est pas un mouvement : on ne glisse pas à travers le décor
  if (dx * dx + dy * dy > 6) t = 1;
  o.x = a.x + dx * t;
  o.y = a.y + dy * t;
  let d = b.a - a.a;
  d -= Math.round(d / TAU) * TAU;
  o.a = a.a + d * t;
}
export function lerpBike(o: BikeView, a: BikeView, b: BikeView, t: number): void {
  const jump = Math.abs(b.chassis.x - a.chassis.x) + Math.abs(b.chassis.y - a.chassis.y) > 2.5;
  const k = jump ? 1 : t;
  lerpPose(o.chassis, a.chassis, b.chassis, k);
  lerpPose(o.rear, a.rear, b.rear, k);
  lerpPose(o.front, a.front, b.front, k);
  lerpPose(o.rider, a.rider, b.rider, k);
  while (o.ragdoll.length < b.ragdoll.length) o.ragdoll.push(pose());
  o.ragdoll.length = b.ragdoll.length;
  for (let i = 0; i < b.ragdoll.length; i++) lerpPose(o.ragdoll[i], a.ragdoll[i] ?? b.ragdoll[i], b.ragdoll[i], k);
  const m = (x: number, y: number) => x + (y - x) * k;
  o.vx = m(a.vx, b.vx);
  o.vy = m(a.vy, b.vy);
  o.speed = m(a.speed, b.speed);
  o.rearSpin = m(a.rearSpin, b.rearSpin);
  o.lean = m(a.lean, b.lean);
  o.slip = m(a.slip, b.slip);
  o.status = b.status;
  o.throttle = b.throttle;
  o.brake = b.brake;
  o.rearGround = b.rearGround;
  o.frontGround = b.frontGround;
  o.emote = b.emote;
  o.emoteT = b.emoteT;
  o.checkpoint = b.checkpoint;
  o.faults = b.faults;
  o.finishTick = b.finishTick;
  o.solid = b.solid;
  o.crashT = b.crashT;
  o.airTicks = b.airTicks;
}
export function lerpMech(o: MechView, a: MechView, b: MechView, t: number): void {
  lerpPose(o.pose, a.pose, b.pose, t);
  if (b.pose2) lerpPose((o.pose2 ??= pose()), a.pose2 ?? b.pose2, b.pose2, t);
  if (b.links) {
    const l = (o.links ??= b.links.map(pose));
    for (let i = 0; i < b.links.length; i++) lerpPose(l[i], a.links?.[i] ?? b.links[i], b.links[i], t);
  }
  o.value = a.value + (b.value - a.value) * t;
}

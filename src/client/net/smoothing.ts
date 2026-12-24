/**
 * Lissage des corrections. Quand un retour en arrière déplace une moto, l'écart entre ce qui était
 * affiché et la nouvelle vérité est gardé, ajouté à l'image, puis résorbé en quelques ticks : l'œil
 * voit une trajectoire qui se courbe au lieu d'un saut. La simulation, elle, est déjà corrigée.
 */
import type { BikeView, Pose, WorldView } from '../../shared/types';

/** part de l'écart conservée à chaque tick : 90 % résorbés en ~0,17 s */
const KEEP = 0.8;
/** au-delà, c'est une réapparition ou une resynchronisation : glisser à travers le décor serait pire */
const SNAP_M = 2.5;
const EPS = 1e-4;

const wrap = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const zero = (): Pose => ({ x: 0, y: 0, a: 0 });
const tiny = (e: Pose): boolean => Math.abs(e.x) < EPS && Math.abs(e.y) < EPS && Math.abs(e.a) < EPS;

function fade(e: Pose): void {
  e.x *= KEEP;
  e.y *= KEEP;
  e.a *= KEEP;
}
/** null : trop loin pour glisser */
function gap(shown: Pose, truth: Pose): Pose | null {
  const e = { x: shown.x - truth.x, y: shown.y - truth.y, a: wrap(shown.a - truth.a) };
  return Math.abs(e.x) > SNAP_M || Math.abs(e.y) > SNAP_M ? null : e;
}

/** Objets et mécanismes, dans un ordre fixe pour un niveau donné. */
function scenery(v: WorldView): Pose[] {
  const out: Pose[] = [...v.props];
  for (const m of v.mechs) {
    out.push(m.pose);
    if (m.links) out.push(...m.links);
  }
  // les nacelles bougent toutes les deux ; pour la dynamo, pose2 ne porte qu'un angle de rouleau
  for (const m of v.mechs) if (m.pose2) out.push(m.pose2);
  return out;
}

/** Décale toute la moto d'un bloc : les roues restent dans leur fourche et le pilote sur sa selle. */
function moveBike(b: BikeView, e: Pose): void {
  const { x, y } = b.chassis;
  const c = Math.cos(e.a);
  const s = Math.sin(e.a);
  for (const p of [b.chassis, b.rear, b.front, b.rider]) {
    const dx = p.x - x;
    const dy = p.y - y;
    p.x = x + e.x + dx * c - dy * s;
    p.y = y + e.y + dx * s + dy * c;
    p.a += e.a;
  }
  for (const p of b.ragdoll) {
    p.x += e.x;
    p.y += e.y;
  }
}

export class Smoother {
  private bikes: Pose[] = [];
  private things: Pose[] | null = null;

  /**
   * Après un retour en arrière : `shown` est la dernière image affichée, `truth` la vue recalculée du
   * même tick. Renvoie true si un joueur a trop bougé pour être lissé (l'image doit sauter).
   */
  absorb(shown: WorldView, truth: WorldView): boolean {
    let jumped = false;
    this.bikes = truth.bikes.map((b, i) => {
      const e = gap(shown.bikes[i].chassis, b.chassis);
      if (!e) jumped = true;
      return e ?? zero();
    });
    const a = scenery(shown);
    const b = scenery(truth);
    const gaps = b.map((p, i) => gap(a[i], p) ?? zero());
    this.things = gaps.every(tiny) ? null : gaps;
    return jumped;
  }
  /** À chaque nouveau tick, avant apply(). */
  decay(): void {
    for (const e of this.bikes) fade(e);
    if (!this.things) return;
    for (const e of this.things) fade(e);
    if (this.things.every(tiny)) this.things = null;
  }
  /** Ajoute les écarts restants à une vue fraîche (modifiée sur place). */
  apply(v: WorldView): WorldView {
    this.bikes.forEach((e, i) => {
      if (!tiny(e)) moveBike(v.bikes[i], e);
    });
    if (this.things) {
      scenery(v).forEach((p, i) => {
        const e = this.things![i];
        p.x += e.x;
        p.y += e.y;
        p.a += e.a;
      });
    }
    return v;
  }
}

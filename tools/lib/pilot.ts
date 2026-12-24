/**
 * Pilote scripté : il conduit à vue, avec des réflexes, sans rien calculer d'avance.
 * Il a deux emplois :
 * - vif (0,03 à 0,1 s de retard), il avale les étapes faciles des plans à deux, là où la recherche de solver.ts
 *   passerait des minutes à explorer un simple « va te garer là » ;
 * - avec le temps de réaction d'une personne, il devient le joueur moyen de tools/difficulty.ts.
 * Il voit ce qu'un joueur voit : le sol, les machines et leur rythme. Il ne connaît aucun niveau par cœur.
 */
import { mk, type InputBits } from '../../src/shared/input';
import type { BikeView, LevelDef, MechDef, WorldView } from '../../src/shared/types';

/** Conseils qu'un plan donne au pilote. La recherche les ignore : elle ne connaît que `done` et `score`. */
export interface Hints {
  /** s'arrêter autour de cette abscisse */
  park?: number;
  /** allure à ne pas dépasser (m/s) : ici on ne saute pas, on se laisse descendre */
  slow?: number;
  /** entrée à tenir au lieu de conduire (attendre, tourner sur une dynamo) ; undefined = conduire */
  idle?: InputBits | ((v: WorldView) => InputBits | undefined);
}

/** 200 ms : temps de réaction courant devant un écran. */
export const HUMAN_DELAY = 12;

/** Hasard reproductible (mulberry32) : même graine, même partie. */
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const wrap = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const evens = (pts: number[]) => pts.filter((_, i) => i % 2 === 0);
const odds = (pts: number[]) => pts.filter((_, i) => i % 2 === 1);

/** Altitude de la plus haute surface sous (x, yMax), machines et objets compris ; -1e9 au-dessus du vide. */
function groundAt(l: LevelDef, v: WorldView, x: number, yMax: number): number {
  let best = -1e9;
  const scan = (pts: number[], ox = 0, oy = 0, a = 0) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    for (let i = 0; i < pts.length; i += 2) {
      const j = (i + 2) % pts.length;
      const x0 = ox + pts[i] * c - pts[i + 1] * s;
      const x1 = ox + pts[j] * c - pts[j + 1] * s;
      if (!((x0 <= x && x1 > x) || (x1 <= x && x0 > x))) continue;
      const y0 = oy + pts[i] * s + pts[i + 1] * c;
      const y1 = oy + pts[j] * s + pts[j + 1] * c;
      const y = y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
      if (y <= yMax && y > best) best = y;
    }
  };
  const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
  for (const s of l.solids) if (!s.ghost) scan(s.pts);
  l.mechs.forEach((m, i) => {
    const { pose, pose2, links } = v.mechs[i];
    if ((m.kind === 'mover' && !m.hazard) || m.kind === 'rotor') scan(m.shape, pose.x, pose.y, pose.a);
    else if (m.kind === 'seesaw') {
      const o = (m.offset ?? 0) * m.len;
      scan(box(o - m.len / 2, 0, o + m.len / 2, (m.thick ?? 0.22) / 2), pose.x, pose.y, pose.a);
    } else if (m.kind === 'balance') for (const q of [pose, pose2!]) scan(box(-m.w / 2, -0.2, m.w / 2, 0), q.x, q.y);
    else if (m.kind === 'bridge') for (const q of links!) scan(box(-0.5, -0.08, 0.5, 0.05), q.x, q.y, q.a);
  });
  l.props.forEach((p, i) => {
    const h = p.h ?? p.w;
    const q = v.props[i];
    scan(box(-p.w / 2, -h / 2, p.w / 2, h / 2), q.x, q.y, q.a);
  });
  return best;
}

/** La machine i sera-t-elle mortelle à l'instant `tick` ? Un joueur apprend son rythme en deux passages ; lui le lit. */
function deadlyAt(m: MechDef, i: number, tick: number, v: WorldView): boolean {
  if (m.kind === 'hazard') {
    const on = m.on ?? 1.2;
    const off = m.off ?? 1.6;
    if (off <= 0) return v.mechs[i].value > 0.3; // pas de rythme : seul un signal l'éteint
    const turn = tick / 60 / (on + off) + (m.phase ?? 0);
    return (turn - Math.floor(turn)) * (on + off) < on + 0.1;
  }
  if (m.kind === 'pendulum') return Math.abs(m.len * Math.sin(m.amp * Math.sin(2 * Math.PI * (tick / 60 / m.period + (m.phase ?? 0))))) < m.r + 2.1;
  if (m.kind === 'mover' && m.drive.type === 'cycle') {
    let len = 0;
    for (let k = 1; k < m.path.length; k++) len += Math.hypot(m.path[k][0] - m.path[k - 1][0], m.path[k][1] - m.path[k - 1][1]);
    const travel = len / m.speed;
    const pause = m.drive.pause ?? 0;
    const turn = tick / 60 / (2 * (travel + pause)) + (m.drive.phase ?? 0);
    const t = (turn - Math.floor(turn)) * 2 * (travel + pause);
    const smooth = (q: number) => q * q * (3 - 2 * q);
    const s = t < travel ? smooth(t / travel) : t < travel + pause ? 1 : t < 2 * travel + pause ? 1 - smooth((t - travel - pause) / travel) : 0;
    const ys = m.path.map((q) => q[1]);
    return ys[0] + (ys[ys.length - 1] - ys[0]) * s < Math.min(...ys) + 2.3;
  }
  return false;
}

/** Ticks pour parcourir d mètres en accélérant de 7 m/s² jusqu'à 12 m/s. */
function ticksToReach(d: number, speed: number): number {
  let s = Math.max(speed, 0);
  let z = 0;
  let k = 0;
  for (; z < d && k < 400; k++) {
    s = Math.max(s, Math.min(12, s + 7 / 60));
    z += s / 60;
  }
  return k;
}

export class Pilot {
  /** ce qu'il a vu récemment : il réagit à la plus ancienne de ces vues */
  private seen: WorldView[] = [];
  private throttle = 1;
  private lean = 0;
  private brake = 0;
  /** ticks avant la prochaine décision : on ne corrige pas son geste 60 fois par seconde */
  private grip = 0;
  /** erreur d'appréciation du moment sur l'assiette (rad) */
  private bias = 0;
  /** allure qu'il s'autorise : il lève le pied après une chute */
  private cap = 99;
  private bestX = -1e9;
  /** ticks sans avancer */
  private stuck = 0;
  /** ticks de marche arrière restants */
  private back = 0;
  /** dangers devant lesquels il a décidé de passer : machine → tick où la décision expire */
  private committed = new Map<number, number>();

  constructor(
    private readonly level: LevelDef,
    private readonly player: number,
    private readonly rnd: () => number,
    private readonly delay = HUMAN_DELAY,
  ) {}

  /** Il est tombé (ou il renonce) : il retente moins vite. */
  crashed(): void {
    this.cap = 8 + this.rnd() * 8;
    this.bestX = -1e9;
    this.stuck = 0;
    this.committed.clear();
  }

  /** Nouveau checkpoint : il reprend confiance. */
  sectionDone(): void {
    this.cap = 99;
    this.bestX = -1e9;
  }

  /** L'entrée du tick. Avec le bit « réapparaître », il se dit coincé pour de bon. */
  act(now: WorldView, goal: Hints = {}): InputBits {
    this.seen.push(now);
    if (this.seen.length > this.delay + 1) this.seen.shift();
    const idle = typeof goal.idle === 'function' ? goal.idle(now) : goal.idle;
    if (idle !== undefined) return idle;
    const me = now.bikes[this.player];
    if (me.status !== 'riding') return mk(0);

    if (me.chassis.x > this.bestX + 0.5) {
      this.bestX = me.chassis.x;
      this.stuck = 0;
    } else this.stuck++;
    if (this.stuck > 60 * 14 || (this.stuck > 80 && Math.abs(wrap(me.chassis.a)) > 1)) {
      this.crashed();
      return mk(0, 0, 0, true);
    }
    if (this.back > 0) {
      this.back--;
      return mk(0, 0, 1);
    }
    if (this.grip-- > 0) return mk(this.throttle, this.lean, this.brake);
    this.grip = 4 + Math.floor(this.rnd() * 5);
    if (this.rnd() < 0.2) this.bias = (this.rnd() - 0.5) * 0.35;

    const v = this.seen[0];
    const b = v.bikes[this.player];
    // rotation perçue (rad/s), avec l'œil en retard : il anticipe un peu, jamais parfaitement
    const spin = clamp(wrap(this.seen[Math.min(this.seen.length - 1, 5)].bikes[this.player].chassis.a - b.chassis.a) * 12, -6, 6);
    if (b.airTicks > 4) {
      this.fly(v, b, spin);
      return mk(this.throttle, this.lean);
    }
    this.ride(v, b, spin, goal.slow);
    this.waitForDangers(v, b, now.tick);
    if (this.brake === 0) this.waitForPlatforms(v, b);
    if (goal.park !== undefined) this.stopAt(goal.park, b);
    // toujours bloqué : un peu de recul pour reprendre de l'élan
    if (this.stuck > 60 * 4 && this.stuck % (60 * 4) < 9 && this.throttle > 0) {
      this.back = 40 + Math.floor(this.rnd() * 50);
      this.cap = 99;
    }
    return mk(this.throttle, clamp(this.lean + (this.rnd() - 0.5) * 0.3, -1, 1), this.brake);
  }

  /** En l'air : vise la pente de l'endroit où il va retomber. */
  private fly(v: WorldView, b: BikeView, spin: number): void {
    let target = 0.1;
    for (let t = 0.1; t < 1.8; t += 0.08) {
      const x = b.chassis.x + b.vx * t;
      const y = b.chassis.y + b.vy * t - 7.75 * t * t;
      if (groundAt(this.level, v, x, y + 1) <= y - 0.6) continue;
      target = clamp(Math.atan2(groundAt(this.level, v, x + 0.7, y + 1.5) - groundAt(this.level, v, x - 0.7, y + 1.5), 1.4), -0.55, 0.55);
      break;
    }
    const off = wrap(b.chassis.a + spin * 0.32 - target) + this.bias;
    this.lean = Math.abs(off) < 0.18 ? 0 : Math.sign(off) * (Math.abs(off) < 0.45 ? 0.6 : 1);
    this.throttle = Math.abs(off) < 0.5 ? 1 : 0;
    this.brake = 0;
  }

  /** Au sol : plein gaz, et le corps qui équilibre selon la pente sous la moto et devant elle. */
  private ride(v: WorldView, b: BikeView, spin: number, slow?: number): void {
    const { x, y, a } = b.chassis;
    // le plafond monte avec la distance : sinon une côte raide passe pour un vide, et il se jette en arrière dedans
    const ground = (dx: number) => groundAt(this.level, v, x + dx, y + 1.2 + Math.max(0, dx) * 0.9);
    const under = Math.atan2(ground(1.5) - ground(-1.5), 3); // la pente d'ensemble, pas chaque bosse
    const ahead = Math.atan2(ground(2.6) - ground(0.7), 1.9);
    const off = wrap(a + spin * 0.15 - Math.max(-0.3, under)) + this.bias;
    this.throttle = 1;
    this.brake = 0;
    this.lean = 0.1;
    if (off > 0.75) {
      this.lean = 1;
      this.throttle = 0;
    } else if (off > 0.32) {
      this.lean = 1;
      this.throttle = 0.6;
    } else if (off < -0.45) {
      this.lean = -0.6;
      this.throttle = 0.6;
    } else if (ahead > 0.45) this.lean = 0.7;
    else if (ahead > 0.2) this.lean = 0.3;
    else if (ahead < -0.5) {
      // rebord : poids en arrière, filet de gaz
      this.lean = -0.9;
      this.throttle = 0.6;
    }
    let cap = this.cap;
    // un trou devant : même échaudé par une chute, il sait qu'il faut de l'élan
    for (let d = 1; d < 16 && cap < 99; d += 0.5) if (groundAt(this.level, v, x + d, y + 5) < y - 2.8) cap = 99;
    if (slow !== undefined) cap = slow;
    if (b.speed > cap) this.throttle = 0;
    if (b.speed > cap + (slow !== undefined ? 1 : 3)) this.brake = 0.4;
  }

  /** Il s'arrête, et ce temps-là ne compte pas comme être coincé. */
  private halt(b: BikeView): void {
    this.throttle = 0;
    this.brake = b.speed > 0.7 ? 1 : 0.4;
    this.stuck = Math.max(0, this.stuck - this.grip - 1);
  }
  private stoppingDistance = (b: BikeView) => (b.speed * b.speed) / 15 + b.speed * 0.2 + 1.6;

  /** Flammes, pilons, boules : il estime, à un quart de seconde près, si le passage sera libre quand il y sera. */
  private waitForDangers(v: WorldView, b: BikeView, tick: number): void {
    const { x, y } = b.chassis;
    const stop = this.stoppingDistance(b);
    for (const [i, m] of this.level.mechs.entries()) {
      let left: number;
      let width: number;
      if (m.kind === 'hazard' && m.h > 1 && m.look !== 'metal') {
        if (m.y > y + 3 || m.y + m.h < y - 1.5) continue;
        left = m.x - 0.3;
        width = m.w;
      } else if (m.kind === 'mover' && m.hazard && m.drive.type === 'cycle') {
        if (Math.min(...m.path.map((q) => q[1])) > y + 3) continue;
        const half = Math.max(...evens(m.shape));
        left = m.path[0][0] - half - 1.2;
        width = 2 * half;
      } else if (m.kind === 'pendulum' && m.hazard && Math.abs(m.y - m.len - y) < 3) {
        left = m.x - 2.8;
        width = 3.2;
      } else continue;
      const d = left - x;
      if (d < -0.2 || d > stop + 2 || (this.committed.get(i) ?? -1) > tick) continue;
      const near = Math.max(d, 0);
      const enter = ticksToReach(near, b.speed) + (this.rnd() - 0.5) * 30;
      const cross = Math.max(6, ticksToReach(near + width + 1, b.speed) - ticksToReach(near, b.speed));
      if (![0, 0.5, 1].some((k) => deadlyAt(m, i, v.tick + enter + cross * k, v))) {
        this.committed.set(i, tick + enter + cross + 20);
        continue;
      }
      if (d < stop) {
        this.halt(b);
        this.lean = b.speed > 5 ? -0.4 : 0;
      }
      return;
    }
  }

  /** Porte qui barre la route, plateforme qui n'est pas encore à quai : il attend devant. */
  private waitForPlatforms(v: WorldView, b: BikeView): void {
    const { x, y } = b.chassis;
    const stop = this.stoppingDistance(b);
    for (const [i, m] of this.level.mechs.entries()) {
      if (m.kind !== 'mover' || m.hazard) continue;
      const { pose } = v.mechs[i];
      const left = Math.min(...evens(m.shape));
      if (m.drive.type === 'cycle') {
        const dock = Math.min(...m.path.map((q) => q[0])) + left;
        const d = dock - 1.3 - x;
        if (d < -0.3 || d >= stop) continue;
        const rise = pose.y - (y - 0.6);
        if (pose.x + left - dock > 1.6 || rise > 0.5 || rise < -1.6) this.halt(b);
      } else {
        const lo = pose.y + Math.min(...odds(m.shape));
        const hi = pose.y + Math.max(...odds(m.shape));
        const d = pose.x + left - 1.15 - x;
        if (hi - lo > 2 && Math.abs(wrap(b.chassis.a)) < 0.25 && lo < y + 1.5 && hi > y + 0.3 && d > -0.6 && d < stop) this.halt(b);
      }
    }
  }

  /** Se gare autour de x, en marche arrière s'il l'a dépassé. */
  private stopAt(x: number, b: BikeView): void {
    const d = x - b.chassis.x - b.speed * 0.2;
    const set = (brake: number) => {
      this.throttle = 0;
      this.brake = brake;
    };
    if (Math.abs(d) < 0.7 && Math.abs(b.speed) < 1) set(0.4);
    else if (d < -0.7) set(1);
    else if (d < (b.speed * b.speed) / 14 + 0.7) set(0.8);
    else if (b.speed > 6 && d < 9) this.throttle = 0;
  }
}

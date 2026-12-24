import RAPIER from '@dimforge/rapier2d-deterministic-compat';
import { BIKES, GEO, type BikeSpec } from '../bikes';
import { clamp, datan2, dcos, dsin, lerp, smooth, wrapAngle, PI, TAU } from '../detmath';
import { NEUTRAL, type InputBits } from '../input';
import { drawnRider, TORSO } from '../riderpose';
import {
  DT,
  SKINS,
  TICK_RATE,
  type BikeView,
  type Drive,
  type LevelDef,
  type LevelKind,
  type MechView,
  type PlayerResult,
  type PlayerSetup,
  type PlayerStatus,
  type Pose,
  type SignalExpr,
  type SimEvent,
  type SimEventType,
  type Skin,
  type WorldView,
} from '../types';
import { isConvex, triangulate } from './geometry';

let ready: Promise<void> | null = null;
/** À attendre une fois avant de créer une Sim (charge le WebAssembly de Rapier). */
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

export const GRAVITY = 15.5;
/**
 * Deux sous-pas par tick : à 60 Hz un pneu lancé s'enfonce de 3 cm, bute sur chaque facette
 * des tremplins et la moto y perd la moitié de sa vitesse. À 120 Hz le problème disparaît.
 */
const SUBSTEPS = 2;
export const COUNTDOWN_TICKS = 3 * TICK_RATE;
/** délai avant réapparition automatique après une chute */
export const AUTO_RESPAWN_TICKS = Math.round(2.2 * TICK_RATE);
const MIN_RESPAWN_TICKS = 18;
/**
 * Une fois le premier arrivé, le second a ce délai. Plus long dans un final : le sprint n'a pas de
 * checkpoint et l'équipe ne valide le niveau que si les deux arrivent.
 */
export const graceTicks = (kind: LevelKind): number => (kind === 'mixed' ? 60 : 25) * TICK_RATE;
/** maintien de la touche réapparaître pour remettre la section en place (niveaux d'entraide) */
export const RESET_HOLD_TICKS = Math.round(1.2 * TICK_RATE);
const EMOTE_TICKS = 110;
/** vitesse relative (m/s) à partir de laquelle l'autre moto désarçonne le pilote */
const BUMP_KO = 7;

// Groupes de collision (16 bits d'appartenance << 16 | 16 bits de filtre)
const G_TERRAIN = 1;
const G_PROP = 2;
const G_WHEEL = 4;
const G_CHASSIS = 8;
const G_RAGDOLL = 16;
const G_BUMPER = [32, 64];
const G_RIDER = [128, 256];
const ALL = 0xffff;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

/** Champs numériques par joueur, dans un Float64Array pour des sauvegardes rapides. */
const enum P {
  Status, // 0 roule, 1 tombé, 2 arrivé
  CrashT,
  Lean,
  Checkpoint,
  Faults,
  FinishTick,
  ReverseT,
  Air,
  Solid,
  ApartT,
  FlipAcc,
  PrevA,
  Emote,
  EmoteT,
  Throttle,
  Brake,
  RearG, // indice de Skin + 1
  FrontG,
  Slip,
  PrevVy,
  HoldR,
  PrevResp,
  LastBump,
  Slope, // pente lissée du sol sous la moto (rad)
  PrevVx,
  WantR, // réapparition demandée pendant le délai minimum après une chute
  _Size,
}
const enum W {
  Tick,
  TeamCp,
  Over,
  FirstFinish,
  _Size,
}
const STATUS: PlayerStatus[] = ['riding', 'crashed', 'finished'];
const SKIN_LIST = Object.keys(SKINS) as Skin[];

interface BikeHandles {
  chassis: number;
  axleR: number;
  axleF: number;
  wheelR: number;
  wheelF: number;
  rider: number;
  rag: number[];
  jSuspR: number;
  jSuspF: number;
  jSpinR: number;
  jSpinF: number;
  jRider: number;
  colWheelR: number;
  colWheelF: number;
  colBumper: number;
  colTorso: number;
  colHead: number;
  spec: BikeSpec;
  mass: number;
}

export interface SimState {
  phys: Uint8Array;
  vars: Float64Array;
}

const v2 = (x: number, y: number) => ({ x, y });

export class Sim {
  readonly level: LevelDef;
  readonly setups: PlayerSetup[];
  /** évènements du dernier step() */
  events: SimEvent[] = [];

  private world!: RAPIER.World;
  private bikes: BikeHandles[] = [];
  private propBodies: number[] = [];
  private mechBodies: (number[] | null)[] = [];
  private mechJoints: (number[] | null)[] = [];
  /** collider -> indice de Skin (sol) */
  private colSkin = new Map<number, number>();
  private hazardCols = new Set<number>();
  /** cibles des corps cinématiques pour ce tick : [corps, x, y, angle] */
  private kin: [number, number, number, number][] = [];
  private signalNames: string[] = [];
  private signalIdx = new Map<string, number>();

  /** W… | P… × joueurs | 4 × mechs | signaux | 7 × props (poses sauvegardées au checkpoint) */
  private v: Float64Array;
  private oP: number;
  private oM: number;
  private oS: number;
  private oR: number;
  private static readonly M = 4;

  constructor(level: LevelDef, setups: PlayerSetup[]) {
    this.level = level;
    this.setups = setups;
    const addSignal = (s: string) => {
      if (!this.signalIdx.has(s)) {
        this.signalIdx.set(s, this.signalNames.length);
        this.signalNames.push(s);
      }
    };
    for (const m of level.mechs) if (m.kind === 'plate' || m.kind === 'dyno') addSignal(m.signal);
    this.oP = W._Size;
    this.oM = this.oP + P._Size * setups.length;
    this.oS = this.oM + Sim.M * level.mechs.length;
    this.oR = this.oS + this.signalNames.length;
    this.v = new Float64Array(this.oR + 3 * level.props.length + 3 * level.mechs.length);
    this.build();
  }

  // ───────────────────────── accès aux variables ─────────────────────────
  private p(i: number, f: P): number {
    return this.v[this.oP + i * P._Size + f];
  }
  private sp(i: number, f: P, x: number): void {
    this.v[this.oP + i * P._Size + f] = x;
  }
  private m(i: number, f: number): number {
    return this.v[this.oM + i * Sim.M + f];
  }
  private sm(i: number, f: number, x: number): void {
    this.v[this.oM + i * Sim.M + f] = x;
  }
  get tick(): number {
    return this.v[W.Tick];
  }
  get over(): boolean {
    return this.v[W.Over] !== 0;
  }
  /** ticks de course écoulés depuis le GO */
  get raceTicks(): number {
    return Math.max(0, this.tick - COUNTDOWN_TICKS);
  }
  get coop(): boolean {
    return this.level.kind !== 'race' && this.setups.length > 1;
  }

  /**
   * La remise en place concerne les deux joueurs. Dans le sprint d'un final elle est coupée,
   * sinon le retardataire pourrait ramener celui qui mène au dernier checkpoint.
   */
  get canReset(): boolean {
    return this.coop && !(this.level.kind === 'mixed' && this.v[W.TeamCp] >= this.level.checkpoints.length - 1);
  }

  signal(e: SignalExpr): number {
    if (typeof e === 'string') {
      const i = this.signalIdx.get(e);
      return i === undefined ? 0 : this.v[this.oS + i];
    }
    if ('not' in e) return 1 - this.signal(e.not);
    if ('all' in e) {
      let r = 1;
      for (const s of e.all) r = Math.min(r, this.signal(s));
      return r;
    }
    let r = 0;
    for (const s of e.any) r = Math.max(r, this.signal(s));
    return r;
  }

  private body(h: number): RAPIER.RigidBody {
    return this.world.getRigidBody(h);
  }

  // ───────────────────────── construction ─────────────────────────
  private polyColliders(pts: ArrayLike<number>): RAPIER.ColliderDesc[] {
    const f = Float32Array.from(pts);
    if (isConvex(pts)) {
      const d = RAPIER.ColliderDesc.convexHull(f);
      if (d) return [d];
    }
    return [RAPIER.ColliderDesc.trimesh(f, triangulate(pts))];
  }

  private addSolidShape(
    pts: ArrayLike<number>,
    skin: Skin,
    body: RAPIER.RigidBody,
    member: number,
    mass?: number,
  ): RAPIER.Collider[] {
    const out: RAPIER.Collider[] = [];
    for (const d of this.polyColliders(pts)) {
      d.setFriction(SKINS[skin].friction).setRestitution(0).setCollisionGroups(groups(member, ALL));
      if (mass !== undefined) d.setMass(mass);
      const c = this.world.createCollider(d, body);
      this.colSkin.set(c.handle, SKIN_LIST.indexOf(skin));
      out.push(c);
    }
    return out;
  }

  private build(): void {
    const w = (this.world = new RAPIER.World(v2(0, -GRAVITY)));
    w.timestep = DT / SUBSTEPS;
    w.numSolverIterations = 6;
    const L = this.level;
    const ground = w.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (const s of L.solids) if (!s.ghost) this.addSolidShape(s.pts, s.skin, ground, G_TERRAIN);

    const kin = (x: number, y: number, a = 0) =>
      w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y).setRotation(a));

    L.mechs.forEach((m, i) => {
      let bodies: number[] | null = null;
      let joints: number[] | null = null;
      switch (m.kind) {
        case 'plate':
        case 'hazard':
          break;
        case 'mover': {
          if (m.drive.type === 'cycle') this.sm(i, 0, this.cyclePos(m.drive, 0, this.pathLen(m.path) / m.speed));
          const [x, y] = this.pathAt(m.path, this.m(i, 0));
          const b = kin(x, y);
          for (const c of this.addSolidShape(m.shape, m.skin, b, G_TERRAIN)) if (m.hazard) this.hazardCols.add(c.handle);
          bodies = [b.handle];
          break;
        }
        case 'rotor': {
          if (m.drive.type === 'cycle')
            this.sm(i, 0, this.cyclePos(m.drive, 0, Math.abs(m.to - m.from) / m.speed));
          const b = kin(m.x, m.y, lerp(m.from, m.to, this.m(i, 0)));
          this.addSolidShape(m.shape, m.skin, b, G_TERRAIN);
          bodies = [b.handle];
          break;
        }
        case 'seesaw': {
          const t = m.thick ?? 0.22;
          const ox = (m.offset ?? 0) * m.len;
          const mass = m.mass ?? 90;
          const b = w.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
              .setTranslation(m.x, m.y)
              .setRotation(m.angle ?? 0)
              .setAngularDamping(m.damping ?? 1.2)
              .setCanSleep(false),
          );
          const h = m.len / 2;
          this.addSolidShape([ox - h, -t / 2, ox + h, -t / 2, ox + h, t / 2, ox - h, t / 2], m.skin ?? 'steel', b, G_TERRAIN, mass);
          const j = w.createImpulseJoint(RAPIER.JointData.revolute(v2(m.x, m.y), v2(0, 0)), ground, b, true) as RAPIER.RevoluteImpulseJoint;
          const lim = m.limit ?? 0.45;
          j.setLimits(-lim, lim);
          bodies = [b.handle];
          joints = [j.handle];
          break;
        }
        case 'balance': {
          const s = m.start ?? 0;
          this.sm(i, 0, s);
          const hw = m.w / 2;
          // plancher avec petits rebords pour caler les roues
          const shape = [-hw, -0.2, hw, -0.2, hw, 0, -hw, 0];
          const a = kin(m.a[0], m.a[1] + s * m.travel);
          const b = kin(m.b[0], m.b[1] - s * m.travel);
          this.addSolidShape(shape, 'grate', a, G_TERRAIN);
          this.addSolidShape(shape, 'grate', b, G_TERRAIN);
          bodies = [a.handle, b.handle];
          break;
        }
        case 'bridge': {
          const [x0, y0] = m.from;
          const [x1, y1] = m.to;
          const n = m.links;
          const lx = (x1 - x0) / n;
          const ly = (y1 - y0) / n;
          const seg = Math.sqrt(lx * lx + ly * ly);
          const h = seg / 2;
          let prev: RAPIER.RigidBody = ground;
          bodies = [];
          joints = [];
          for (let k = 0; k < n; k++) {
            const b = w.createRigidBody(
              RAPIER.RigidBodyDesc.dynamic()
                .setTranslation(x0 + lx * (k + 0.5), y0 + ly * (k + 0.5))
                .setRotation(this.angleOf(lx, ly))
                .setLinearDamping(0.6)
                .setAngularDamping(1.5)
                .setCanSleep(false),
            );
            // légère surlongueur : les planches se chevauchent, pas de fente où coincer un pneu
            this.addSolidShape([-h - 0.02, -0.08, h + 0.02, -0.08, h + 0.02, 0.05, -h - 0.02, 0.05], m.skin ?? 'wood', b, G_TERRAIN, 26);
            const j = w.createImpulseJoint(
              RAPIER.JointData.revolute(k === 0 ? v2(x0, y0) : v2(h, 0), v2(-h, 0)),
              prev,
              b,
              true,
            );
            j.setContactsEnabled(false);
            joints.push(j.handle);
            bodies.push(b.handle);
            prev = b;
          }
          const j = w.createImpulseJoint(RAPIER.JointData.revolute(v2(h, 0), v2(x1, y1)), prev, ground, true);
          j.setContactsEnabled(false);
          joints.push(j.handle);
          break;
        }
        case 'pendulum': {
          const a = this.pendulumAngle(m, 0);
          const b = kin(m.x + m.len * dsin(a), m.y - m.len * dcos(a));
          const c = w.createCollider(
            RAPIER.ColliderDesc.ball(m.r).setFriction(0.3).setCollisionGroups(groups(G_TERRAIN, ALL)),
            b,
          );
          this.colSkin.set(c.handle, SKIN_LIST.indexOf('steel'));
          if (m.hazard) this.hazardCols.add(c.handle);
          bodies = [b.handle];
          break;
        }
        case 'dyno': {
          bodies = [];
          joints = [];
          for (const s of [-1, 1]) {
            const px = m.x + s * 0.3;
            const py = m.y - 0.16;
            const b = w.createRigidBody(
              RAPIER.RigidBodyDesc.dynamic().setTranslation(px, py).setAngularDamping(2.2).setCanSleep(false),
            );
            const c = w.createCollider(
              RAPIER.ColliderDesc.ball(0.22).setMass(40).setFriction(1.6).setCollisionGroups(groups(G_PROP, G_WHEEL)),
              b,
            );
            this.colSkin.set(c.handle, SKIN_LIST.indexOf('tire'));
            const j = w.createImpulseJoint(RAPIER.JointData.revolute(v2(px, py), v2(0, 0)), ground, b, true);
            bodies.push(b.handle);
            joints.push(j.handle);
          }
          break;
        }
      }
      this.mechBodies.push(bodies);
      this.mechJoints.push(joints);
    });

    L.props.forEach((p) => {
      const h = p.h ?? p.w;
      const b = w.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(p.x, p.y)
          .setRotation(p.angle ?? 0)
          .setLinearDamping(0.05)
          .setAngularDamping(0.3)
          .setCcdEnabled(true),
      );
      const skin = p.skin ?? 'wood';
      const fr = p.friction ?? SKINS[skin].friction;
      const cg = groups(G_PROP, ALL);
      const add = (d: RAPIER.ColliderDesc, mass: number, friction = fr) => {
        const c = w.createCollider(d.setMass(mass).setFriction(friction).setCollisionGroups(cg), b);
        this.colSkin.set(c.handle, SKIN_LIST.indexOf(skin));
      };
      if (p.kind === 'barrel' || p.kind === 'ball') {
        add(RAPIER.ColliderDesc.ball(p.w / 2), p.mass);
      } else if (p.kind === 'cart') {
        // wagonnet : caisse + 2 roues solidaires presque sans frottement
        add(RAPIER.ColliderDesc.cuboid(p.w / 2, h / 2 - 0.12).setTranslation(0, 0.12), p.mass * 0.9);
        for (const s of [-1, 1]) add(RAPIER.ColliderDesc.ball(0.18).setTranslation(s * (p.w / 2 - 0.3), -h / 2 + 0.18), p.mass * 0.05, p.friction ?? 0.05);
      } else {
        add(RAPIER.ColliderDesc.roundCuboid(p.w / 2 - 0.03, h / 2 - 0.03, 0.03), p.mass);
      }
      this.propBodies.push(b.handle);
    });

    this.setups.forEach((s, i) => this.buildBike(i, BIKES[s.bike]));
    this.v[W.TeamCp] = -1;
    this.setups.forEach((_, i) => {
      this.sp(i, P.Checkpoint, -1);
      this.sp(i, P.FinishTick, -1);
      this.placeBike(i, this.spawnPoint(i, -1));
    });
    this.saveSection();
  }

  private angleOf(dx: number, dy: number): number {
    // pente faible des ponts : asin par série suffit, reste déterministe
    const l = Math.sqrt(dx * dx + dy * dy);
    const s = dy / l;
    return s * (1 + (s * s) / 6 + (3 * s * s * s * s) / 40);
  }

  private buildBike(i: number, spec: BikeSpec): void {
    const w = this.world;
    const dyn = () => RAPIER.RigidBodyDesc.dynamic().setCanSleep(false);
    const chassis = w.createRigidBody(dyn().setAngularDamping(0.35).setLinearDamping(0.02));
    const terrain = G_TERRAIN | G_PROP;
    // bas moteur + arrière : arrondis pour glisser sur les arêtes
    w.createCollider(
      RAPIER.ColliderDesc.roundConvexHull(
        Float32Array.from([-0.3, -0.18, 0.28, -0.18, 0.34, 0.16, -0.2, 0.2]),
        0.05,
      )!
        .setMass(0)
        .setFriction(0.25)
        .setCollisionGroups(groups(G_CHASSIS, terrain)),
      chassis,
    );
    const cm = spec.chassisMass;
    chassis.setAdditionalMassProperties(cm, v2(-0.02, -0.02), cm * 0.17 * spec.inertia, true);

    const mk = (off: { x: number; y: number }, axis: { x: number; y: number }, r: number, wheelMass: number) => {
      const axle = w.createRigidBody(dyn().setAdditionalMassProperties(5, v2(0, 0), 0.6));
      const jS = w.createImpulseJoint(
        RAPIER.JointData.prismatic(v2(off.x, off.y), v2(0, 0), v2(axis.x, axis.y)),
        chassis,
        axle,
        true,
      ) as RAPIER.PrismaticImpulseJoint;
      jS.setLimits(-0.07, spec.travel - 0.07);
      jS.configureMotorModel(RAPIER.MotorModel.ForceBased);
      jS.configureMotorPosition(-0.07, spec.spring, spec.damper);
      const wheel = w.createRigidBody(dyn()); // pas de CCD : le sol est épais
      const col = w.createCollider(
        RAPIER.ColliderDesc.ball(r)
          .setMass(wheelMass)
          .setFriction(spec.grip)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Multiply)
          .setRestitution(0)
          .setCollisionGroups(groups(G_WHEEL, terrain)),
        wheel,
      );
      const jW = w.createImpulseJoint(
        RAPIER.JointData.revolute(v2(0, 0), v2(0, 0)),
        axle,
        wheel,
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      jW.configureMotorModel(RAPIER.MotorModel.ForceBased);
      return { axle, wheel, col, jS, jW };
    };
    const rear = mk(GEO.rear, GEO.rearAxis, GEO.rearR, 11);
    const front = mk(GEO.front, GEO.frontAxis, GEO.frontR, 9);

    // gabarit moto-contre-moto : lisse, pour se pousser sans que les pneus se grimpent dessus
    const other = 1 - i;
    const bumper = w.createCollider(
      RAPIER.ColliderDesc.roundConvexHull(
        Float32Array.from([-0.86, -0.42, 0.9, -0.42, 0.9, -0.1, 0.42, 0.42, -0.62, 0.3, -0.86, -0.1]),
        0.1,
      )!
        .setMass(0)
        .setFriction(0.06)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setCollisionGroups(groups(G_BUMPER[i], 0)),
      chassis,
    );

    const R = GEO.rider;
    const rider = w.createRigidBody(dyn().setAngularDamping(0.2));
    rider.setAdditionalMassProperties(R.mass, v2(R.com.x, R.com.y), R.mass * 0.085, true);
    const riderGroups = groups(G_RIDER[i], terrain | G_BUMPER[other]);
    const torsoLen = TORSO / 2 - R.torsoR * 0.35;
    const torso = w.createCollider(
      RAPIER.ColliderDesc.capsule(torsoLen, R.torsoR)
        .setTranslation((R.hip.x + R.shoulder.x) / 2, (R.hip.y + R.shoulder.y) / 2)
        .setRotation(-0.53)
        .setMass(0)
        .setFriction(0.3)
        .setCollisionGroups(riderGroups),
      rider,
    );
    const head = w.createCollider(
      RAPIER.ColliderDesc.ball(R.headR).setTranslation(R.head.x, R.head.y).setMass(0).setFriction(0.3).setCollisionGroups(riderGroups),
      rider,
    );
    const jR = w.createImpulseJoint(
      RAPIER.JointData.revolute(v2(GEO.pegs.x, GEO.pegs.y), v2(0, 0)),
      chassis,
      rider,
      true,
    ) as RAPIER.RevoluteImpulseJoint;
    jR.configureMotorModel(RAPIER.MotorModel.ForceBased);

    // Ragdoll : corps désactivés tant qu'on roule, donc gratuits et avec des identifiants stables
    const rag: RAPIER.RigidBody[] = [];
    const part = (hx: number, r: number, mass: number, ball = false) => {
      const b = w.createRigidBody(dyn().setCcdEnabled(true).setAngularDamping(1.2).setLinearDamping(0.05).setEnabled(false));
      w.createCollider(
        (ball ? RAPIER.ColliderDesc.ball(r) : RAPIER.ColliderDesc.capsule(hx, r))
          .setMass(mass)
          .setFriction(0.75)
          .setRestitution(0.15)
          .setCollisionGroups(groups(G_RAGDOLL, terrain)),
        b,
      );
      rag.push(b);
      return b;
    };
    // chaque morceau : axe y le long du membre, origine au centre
    const torsoB = part(0.2, 0.13, 26);
    const headB = part(0, 0.16, 6, true);
    const armU = part(0.1, 0.05, 4);
    const armL = part(0.1, 0.045, 3);
    const thigh = part(0.15, 0.07, 12);
    const shin = part(0.15, 0.06, 8);
    const link = (a: RAPIER.RigidBody, ax: number, ay: number, b: RAPIER.RigidBody, by: number, lo: number, hi: number) => {
      const j = w.createImpulseJoint(RAPIER.JointData.revolute(v2(ax, ay), v2(0, by)), a, b, true) as RAPIER.RevoluteImpulseJoint;
      j.setLimits(lo, hi);
      j.setContactsEnabled(false);
    };
    link(torsoB, 0.05, 0.28, headB, -0.12, -0.7, 0.7);
    link(torsoB, 0, 0.22, armU, 0.15, -2.6, 2.9);
    link(armU, 0, -0.15, armL, 0.15, -0.1, 2.4);
    link(torsoB, 0, -0.27, thigh, 0.21, -0.5, 2.2);
    link(thigh, 0, -0.21, shin, 0.21, -2.3, 0.1);

    this.bikes.push({
      chassis: chassis.handle,
      axleR: rear.axle.handle,
      axleF: front.axle.handle,
      wheelR: rear.wheel.handle,
      wheelF: front.wheel.handle,
      rider: rider.handle,
      rag: rag.map((b) => b.handle),
      jSuspR: rear.jS.handle,
      jSuspF: front.jS.handle,
      jSpinR: rear.jW.handle,
      jSpinF: front.jW.handle,
      jRider: jR.handle,
      colWheelR: rear.col.handle,
      colWheelF: front.col.handle,
      colBumper: bumper.handle,
      colTorso: torso.handle,
      colHead: head.handle,
      spec,
      mass: cm + 30 + R.mass,
    });
  }

  // ───────────────────────── placement / réapparition ─────────────────────────
  private spawnPoint(i: number, cp: number): { x: number; y: number } {
    const L = this.level;
    if (cp < 0) {
      const s = i === 0 ? L.spawn : (L.spawnB ?? L.spawn);
      return { x: s[0], y: s[1] };
    }
    const c = L.checkpoints[cp];
    const a = c.spawn ?? [c.x, c.y];
    if (i === 0 || !this.coop) return { x: a[0], y: a[1] };
    const b = c.spawnB ?? a;
    return { x: b[0], y: b[1] };
  }

  /** Pose la moto à plat, roues au sol au point donné. */
  private placeBike(i: number, at: { x: number; y: number }): void {
    const b = this.bikes[i];
    const cx = at.x;
    const cy = at.y + GEO.rideHeight + 0.02;
    const put = (h: number, x: number, y: number, a = 0) => {
      const r = this.body(h);
      r.setTranslation(v2(x, y), true);
      r.setRotation(a, true);
      r.setLinvel(v2(0, 0), true);
      r.setAngvel(0, true);
      r.resetForces(true);
      r.resetTorques(true);
    };
    for (const h of b.rag) this.body(h).setEnabled(false);
    this.body(b.rider).setEnabled(true);
    put(b.chassis, cx, cy);
    put(b.axleR, cx + GEO.rear.x, cy + GEO.rear.y);
    put(b.wheelR, cx + GEO.rear.x, cy + GEO.rear.y);
    put(b.axleF, cx + GEO.front.x, cy + GEO.front.y);
    put(b.wheelF, cx + GEO.front.x, cy + GEO.front.y);
    put(b.rider, cx + GEO.pegs.x, cy + GEO.pegs.y);
    this.sp(i, P.Status, 0);
    this.sp(i, P.CrashT, 0);
    this.sp(i, P.Lean, 0);
    this.sp(i, P.ReverseT, 0);
    this.sp(i, P.Air, 0);
    this.sp(i, P.FlipAcc, 0);
    this.sp(i, P.PrevA, 0);
    this.sp(i, P.Slope, 0);
    this.sp(i, P.WantR, 0);
    this.setSolid(i, false);
  }

  private setSolid(i: number, on: boolean): void {
    this.sp(i, P.Solid, on ? 1 : 0);
    this.sp(i, P.ApartT, 0);
    const other = 1 - i;
    const c = this.world.getCollider(this.bikes[i].colBumper);
    c.setCollisionGroups(groups(G_BUMPER[i], on ? G_BUMPER[other] | G_RIDER[other] : 0));
    // le pilote qui vient de réapparaître ne peut pas non plus être percuté par l'autre moto
    for (const h of [this.bikes[i].colTorso, this.bikes[i].colHead])
      this.world.getCollider(h).setCollisionGroups(groups(G_RIDER[i], G_TERRAIN | G_PROP | (on ? G_BUMPER[other] : 0)));
  }

  /** Mémorise la place des objets au dernier checkpoint d'équipe. */
  private saveSection(): void {
    let o = this.oR;
    for (const h of this.propBodies) {
      const b = this.body(h);
      const t = b.translation();
      this.v[o++] = t.x;
      this.v[o++] = t.y;
      this.v[o++] = b.rotation();
    }
  }
  private resetSection(): void {
    let o = this.oR;
    for (const h of this.propBodies) {
      const b = this.body(h);
      b.setTranslation(v2(this.v[o], this.v[o + 1]), true);
      b.setRotation(this.v[o + 2], true);
      b.setLinvel(v2(0, 0), true);
      b.setAngvel(0, true);
      o += 3;
    }
    this.level.mechs.forEach((m, i) => {
      if (m.kind === 'plate') {
        // le délai de maintien repart aussi de zéro, sinon un monte-charge reste appelé après la remise en place
        this.sm(i, 1, 0);
        if (m.latch) this.sm(i, 0, 0);
      }
      if (m.kind === 'balance') {
        const q = m.start ?? 0;
        this.sm(i, 0, q);
        this.sm(i, 1, 0);
        // les nacelles reviennent en même temps que leur chargement : une caisse posée à sa place d'origine
        // sous une nacelle encore en haut serait éjectée au tick suivant
        const h = this.mechBodies[i]!;
        const ys = [m.a[1] + q * m.travel, m.b[1] - q * m.travel];
        h.forEach((k, n) => this.body(k).setTranslation(v2(n === 0 ? m.a[0] : m.b[0], ys[n]), true));
        for (const t of this.kin) for (let n = 0; n < 2; n++) if (t[0] === h[n]) t[2] = ys[n];
      }
    });
  }

  private emit(type: SimEventType, x: number, y: number, extra?: Partial<SimEvent>): void {
    this.events.push({ tick: this.tick, type, x, y, ...extra });
  }

  // ───────────────────────── mécanismes ─────────────────────────
  private pathLen(path: [number, number][]): number {
    let l = 0;
    for (let k = 1; k < path.length; k++) {
      const dx = path[k][0] - path[k - 1][0];
      const dy = path[k][1] - path[k - 1][1];
      l += Math.sqrt(dx * dx + dy * dy);
    }
    return l;
  }
  private pathAt(path: [number, number][], t: number): [number, number] {
    let d = clamp(t, 0, 1) * this.pathLen(path);
    for (let k = 1; k < path.length; k++) {
      const dx = path[k][0] - path[k - 1][0];
      const dy = path[k][1] - path[k - 1][1];
      const l = Math.sqrt(dx * dx + dy * dy);
      if (d <= l || k === path.length - 1) {
        const f = l > 0 ? clamp(d / l, 0, 1) : 0;
        return [path[k - 1][0] + dx * f, path[k - 1][1] + dy * f];
      }
      d -= l;
    }
    return path[0];
  }
  private cyclePos(d: Extract<Drive, { type: 'cycle' }>, time: number, travel: number): number {
    const pause = d.pause ?? 0;
    const T = 2 * (travel + pause);
    let t = time / T + (d.phase ?? 0);
    t = (t - Math.floor(t)) * T;
    if (t < travel) return smooth(t / travel);
    if (t < travel + pause) return 1;
    if (t < 2 * travel + pause) return 1 - smooth((t - travel - pause) / travel);
    return 0;
  }
  private pendulumAngle(m: { amp: number; period: number; phase?: number }, tick: number): number {
    return m.amp * dsin(TAU * ((tick * DT) / m.period + (m.phase ?? 0)));
  }

  /** Avance linéaire 0..1 d'un mover/rotor ; m[0] position lissée, m[1] position brute, m[2] sens. */
  private advance(i: number, drive: Drive, travelTime: number, x: number, y: number): number {
    if (drive.type === 'cycle') {
      const s = this.cyclePos(drive, this.tick * DT, travelTime);
      this.sm(i, 0, s);
      return s;
    }
    const raw = this.m(i, 1);
    let target: number;
    if (drive.type === 'analog') target = this.signal(drive.signal);
    else target = this.signal(drive.signal) >= 0.5 || (drive.latch && this.m(i, 3) > 0) ? 1 : 0;
    if (drive.type === 'signal' && drive.latch && target === 1) this.sm(i, 3, 1);
    const up = DT / travelTime;
    const down = drive.type === 'signal' && drive.returnSpeed ? up * drive.returnSpeed : up;
    const next = target > raw ? Math.min(target, raw + up) : Math.max(target, raw - down);
    const dir = next > raw ? 1 : next < raw ? -1 : 0;
    const prev = this.m(i, 2);
    if (dir !== prev) {
      this.sm(i, 2, dir);
      this.emit(dir !== 0 ? 'moveStart' : 'moveStop', x, y, { id: this.level.mechs[i].id });
    }
    this.sm(i, 1, next);
    const s = drive.type === 'analog' ? next : smooth(next);
    this.sm(i, 0, s);
    return s;
  }

  /** Une moto a-t-elle une roue posée dans [x-hw, x+hw] au niveau y ? */
  private loadOn(x: number, y: number, a: number, hw: number, reach: number): { bikes: number; mass: number } {
    const c = dcos(a);
    const s = dsin(a);
    const local = (px: number, py: number) => {
      const dx = px - x;
      const dy = py - y;
      return [dx * c + dy * s, -dx * s + dy * c];
    };
    let bikes = 0;
    let mass = 0;
    for (let i = 0; i < this.bikes.length; i++) {
      const b = this.bikes[i];
      let n = 0;
      for (const h of [b.wheelR, b.wheelF]) {
        const t = this.body(h).translation();
        const [lx, ly] = local(t.x, t.y);
        if (lx > -hw && lx < hw && ly > 0 && ly < GEO.rearR + reach) n++;
      }
      if (n > 0) bikes++;
      mass += (b.mass * n) / 2;
    }
    for (let k = 0; k < this.propBodies.length; k++) {
      const p = this.level.props[k];
      const t = this.body(this.propBodies[k]).translation();
      const [lx, ly] = local(t.x, t.y);
      if (lx > -hw && lx < hw && ly > 0 && ly < Math.max(p.w, p.h ?? p.w) / 2 + reach) {
        mass += p.mass;
        if (p.mass >= 60) bikes++;
      }
    }
    return { bikes, mass };
  }

  private stepMechs(): void {
    const L = this.level;
    this.kin.length = 0;
    // 1. capteurs → signaux
    for (let s = 0; s < this.signalNames.length; s++) this.v[this.oS + s] = 0;
    L.mechs.forEach((m, i) => {
      if (m.kind === 'plate') {
        const { bikes } = this.loadOn(m.x, m.y, m.angle ?? 0, m.w / 2, 0.14);
        const pressed = bikes >= (m.weight ?? 1);
        const prev = this.m(i, 0);
        let t = this.m(i, 1);
        if (pressed) t = Math.round((m.hold ?? 0) * TICK_RATE) + 1;
        else if (t > 0) t--;
        const on = t > 0 || (m.latch && prev > 0) ? 1 : 0;
        this.sm(i, 1, t);
        this.sm(i, 0, on);
        this.sm(i, 2, clamp(this.m(i, 2) + (pressed ? 0.2 : -0.08), 0, 1));
        if (on !== prev) this.emit(on ? 'plateOn' : 'plateOff', m.x, m.y, { id: m.id });
        const k = this.oS + this.signalIdx.get(m.signal)!;
        this.v[k] = Math.max(this.v[k], on);
      } else if (m.kind === 'dyno') {
        const h = this.mechBodies[i]!;
        const w = (Math.abs(this.body(h[0]).angvel()) + Math.abs(this.body(h[1]).angvel())) / 2;
        const drive = clamp((w - 8) / 30, 0, 1);
        const q = this.m(i, 0);
        const next = clamp(drive > 0.05 ? q + (drive * DT) / (m.charge ?? 1.6) : q - DT / (m.decay ?? 3), 0, 1);
        this.sm(i, 0, next);
        this.sm(i, 1, wrapAngle(this.m(i, 1) + this.body(h[0]).angvel() * DT));
        const k = this.oS + this.signalIdx.get(m.signal)!;
        this.v[k] = Math.max(this.v[k], next);
      }
    });
    // 2. actionneurs
    L.mechs.forEach((m, i) => {
      const h = this.mechBodies[i];
      if (m.kind === 'mover') {
        const [mx, my] = this.pathAt(m.path, this.m(i, 0));
        const s = this.advance(i, m.drive, this.pathLen(m.path) / m.speed, mx, my);
        const [x, y] = this.pathAt(m.path, s);
        this.kin.push([h![0], x, y, 0]);
      } else if (m.kind === 'rotor') {
        const s = this.advance(i, m.drive, Math.abs(m.to - m.from) / m.speed, m.x, m.y);
        this.kin.push([h![0], m.x, m.y, lerp(m.from, m.to, s)]);
      } else if (m.kind === 'pendulum') {
        const a = this.pendulumAngle(m, this.tick);
        this.kin.push([h![0], m.x + m.len * dsin(a), m.y - m.len * dcos(a), 0]);
        this.sm(i, 0, a);
      } else if (m.kind === 'balance') {
        let s = this.m(i, 0);
        let vel = this.m(i, 1);
        const la = this.loadOn(m.a[0], m.a[1] + s * m.travel, 0, m.w / 2, 0.16).mass + (m.bias ?? 0);
        const lb = this.loadOn(m.b[0], m.b[1] - s * m.travel, 0, m.w / 2, 0.16).mass;
        const inertia = 260 + Math.abs(la) + lb;
        const acc = ((lb - la) * GRAVITY * 0.55) / inertia;
        vel = (vel + acc * DT) * (1 - 2.4 * DT);
        if (la === lb) vel *= 1 - 3 * DT;
        vel = clamp(vel, -3, 3);
        s += (vel * DT) / m.travel;
        if (s > 1 || s < -1) {
          s = clamp(s, -1, 1);
          vel = 0;
        }
        this.sm(i, 0, s);
        this.sm(i, 1, vel);
        this.kin.push([h![0], m.a[0], m.a[1] + s * m.travel, 0], [h![1], m.b[0], m.b[1] - s * m.travel, 0]);
      } else if (m.kind === 'hazard') {
        const on = m.on ?? 1.2;
        const off = m.off ?? 1.6;
        let t = (this.tick * DT) / (on + off) + (m.phase ?? 0);
        t = (t - Math.floor(t)) * (on + off);
        const dead = m.disable !== undefined && this.signal(m.disable) >= 0.5;
        const active = !dead && (off <= 0 || t < on);
        this.sm(i, 0, clamp(this.m(i, 0) + (active ? 0.12 : -0.12), 0, 1));
      }
    });
  }

  // ───────────────────────── pilotage ─────────────────────────
  private drive(i: number, bits: InputBits, live: boolean): void {
    const b = this.bikes[i];
    const s = b.spec;
    const status = this.p(i, P.Status);
    const finished = status === 2;
    let throttle = (bits & 15) / 15;
    let brake = ((bits >> 4) & 15) / 15;
    let lean = (((bits >> 8) & 31) - 16) / 15;
    if (finished) {
      // la moto freine toute seule après l'arrivée
      throttle = 0;
      brake = 0.55;
      lean = 0;
    }
    this.sp(i, P.Throttle, throttle);
    this.sp(i, P.Brake, brake);
    if (status === 1) return;

    const L = lerp(this.p(i, P.Lean), clamp(lean, -1, 1), 0.2);
    this.sp(i, P.Lean, L);

    const chassis = this.body(b.chassis);
    const wheelR = this.body(b.wheelR);
    const wheelF = this.body(b.wheelF);
    const a = chassis.rotation();
    const ux = dcos(a);
    const uy = dsin(a);
    const lv = chassis.linvel();
    const speed = lv.x * ux + lv.y * uy;
    const rearSpin = -wheelR.angvel();
    const av = chassis.angvel();
    chassis.resetTorques(true);
    wheelR.resetTorques(true);
    wheelF.resetTorques(true);

    const jR = this.world.getImpulseJoint(b.jSpinR) as RAPIER.RevoluteImpulseJoint;
    const jF = this.world.getImpulseJoint(b.jSpinF) as RAPIER.RevoluteImpulseJoint;

    const air = this.p(i, P.Air) > 3;
    if (!live) {
      // au compte à rebours : freins serrés, on peut faire hurler le moteur
      throttle = 0;
      brake = 1;
    }

    // marche arrière lente quand on freine à l'arrêt : indispensable pour se replacer à deux
    let rev = this.p(i, P.ReverseT);
    if (live && brake > 0.5 && throttle < 0.1 && speed < 0.6 && !finished) rev = Math.min(rev + 1, 60);
    else rev = 0;
    this.sp(i, P.ReverseT, rev);
    const reversing = rev > 16;

    if (throttle > 0.01) {
      const w = rearSpin * GEO.rearR;
      const curve = clamp(1 - w / s.topSpeed, -0.2, 1);
      const low = 0.82 + 0.18 * clamp(w / 5, 0, 1);
      let T = s.torque * throttle * low * Math.min(1, curve * 1.9);
      // aide anti-retournement : au-delà de ~35° de cabrage, le couple s'adoucit
      if (!air && av > 0) T *= 1 - 0.45 * smooth((wrapAngle(a) - this.p(i, P.Slope) - 0.6) / 0.55);
      wheelR.addTorque(-T, true);
      // réaction sur le châssis : c'est elle qui fait lever la roue avant
      chassis.addTorque(T * s.wheelie * (air ? 0.35 : 1), true);
    } else if (reversing) {
      const T = 190 * clamp(1 - -rearSpin * GEO.rearR / 3.2, 0, 1);
      wheelR.addTorque(T, true);
    }
    const hold = brake > 0.01 && !reversing;
    const engineBrake = throttle < 0.01 && !reversing ? 1.6 : 0;
    jR.setMotorMaxForce(hold ? 520 * brake : 40);
    jR.configureMotorVelocity(0, hold ? 160 * brake : engineBrake);
    jF.setMotorMaxForce(hold ? 430 * brake : 40);
    jF.configureMotorVelocity(0, hold ? 120 * brake : 0.05);

    // le corps du pilote bascule autour des repose-pieds : vrai transfert de masse
    const R = GEO.rider;
    const swing = air ? 0.55 : 1; // en l'air le corps bouge moins : il ne doit pas contrer la rotation
    const target = (L >= 0 ? L * R.leanFwd : -L * R.leanBack) * swing;
    const jr = this.world.getImpulseJoint(b.jRider) as RAPIER.RevoluteImpulseJoint;
    jr.configureMotorPosition(target, 5200, 420);

    this.poseRider(b, this.body(b.rider).rotation() - a);

    // aide discrète : couple d'assiette, plus fort en l'air, et amorti des vrilles
    let T: number;
    if (air) {
      // vitesse de rotation limite ≈ airControl / 180 rad/s, arrêt rapide quand on relâche
      T = -L * s.airControl - av * (Math.abs(L) > 0.15 ? 180 : 200);
      if (hold) T -= av * 60;
    } else {
      T = -L * s.groundControl - av * 18;
    }
    chassis.addTorque(T, true);
    // léger appui aérodynamique au sol : colle un peu la moto dans les bosses
    chassis.resetForces(true);
    if (!air) chassis.addForce(v2(uy * 60, -ux * 60), true);
  }

  /**
   * Place la tête et le buste là où ils sont dessinés. Leur masse est portée par le corps du pilote,
   * donc ce déplacement ne change rien à la conduite : seulement à ce qui se cogne.
   */
  private poseRider(b: BikeHandles, leanAngle: number): void {
    const p = drawnRider(leanAngle);
    const torso = this.world.getCollider(b.colTorso);
    torso.setTranslationWrtParent(v2((p.hip.x + p.shoulder.x) / 2, (p.hip.y + p.shoulder.y) / 2));
    torso.setRotationWrtParent(datan2(p.shoulder.y - p.hip.y, p.shoulder.x - p.hip.x) - PI / 2);
    this.world.getCollider(b.colHead).setTranslationWrtParent(v2(p.head.x, p.head.y));
  }

  private crash(i: number): void {
    if (this.p(i, P.Status) !== 0) return;
    const b = this.bikes[i];
    const rider = this.body(b.rider);
    const t = rider.translation();
    const a = rider.rotation();
    const lv = rider.linvel();
    const av = rider.angvel();
    const c = dcos(a);
    const s = dsin(a);
    const wp = (x: number, y: number) => v2(t.x + x * c - y * s, t.y + x * s + y * c);
    // le mannequin démarre exactement dans la pose dessinée : [x, y, angle local] dans le repère pilote
    const pose = drawnRider(a - this.body(b.chassis).rotation());
    const { hip, shoulder, head } = pose;
    const tilt = datan2(shoulder.y - hip.y, shoulder.x - hip.x) - PI / 2;
    const parts: [number, number, number][] = [
      [(hip.x + shoulder.x) / 2, (hip.y + shoulder.y) / 2, tilt],
      [head.x, head.y, 0],
      [shoulder.x + 0.11, shoulder.y - 0.11, 0.75],
      [shoulder.x + 0.32, shoulder.y - 0.26, 1.1],
      [hip.x + 0.15, hip.y - 0.12, 0.95],
      [hip.x + 0.17, hip.y - 0.3, -0.35],
    ];
    rider.setEnabled(false);
    parts.forEach(([x, y, la], k) => {
      const r = this.body(b.rag[k]);
      const w = wp(x, y);
      r.setEnabled(true);
      r.setTranslation(w, true);
      r.setRotation(a + la, true);
      r.setLinvel(v2(lv.x - av * (w.y - t.y), lv.y + av * (w.x - t.x) + 0.8), true);
      r.setAngvel(av, true);
    });
    const ch = this.body(b.chassis);
    ch.resetTorques(true);
    ch.resetForces(true);
    this.body(b.wheelR).resetTorques(true);
    const jR = this.world.getImpulseJoint(b.jSpinR) as RAPIER.RevoluteImpulseJoint;
    const jF = this.world.getImpulseJoint(b.jSpinF) as RAPIER.RevoluteImpulseJoint;
    jR.configureMotorVelocity(0, 0.4);
    jF.configureMotorVelocity(0, 0.1);
    this.sp(i, P.Status, 1);
    this.sp(i, P.CrashT, 0);
    this.sp(i, P.Faults, this.p(i, P.Faults) + 1);
    this.setSolid(i, false);
    const h = wp(head.x, head.y);
    this.emit('crash', h.x, h.y, { player: i, value: Math.sqrt(lv.x * lv.x + lv.y * lv.y) });
  }

  private respawn(i: number): void {
    const cp = this.coop ? this.v[W.TeamCp] : this.p(i, P.Checkpoint);
    const at = this.spawnPoint(i, cp);
    this.placeBike(i, at);
    this.emit('respawn', at.x, at.y, { player: i });
  }

  // ───────────────────────── contacts ─────────────────────────
  /** vitesse d'enfoncement (m/s) au premier contact, mesurée par groundUnder avec la vitesse d'avant le choc */
  private impact = 0;
  private groundUnder(col: number, vx = 0, vy = 0): number {
    const c = this.world.getCollider(col);
    let skin = -1;
    this.world.contactPairsWith(c, (o) => {
      if (skin >= 0) return;
      const s = this.colSkin.get(o.handle);
      if (s === undefined) return;
      this.world.contactPair(c, o, (m, flipped) => {
        for (let k = 0; k < m.numContacts(); k++)
          if (m.contactDist(k) < 0.015) {
            skin = s;
            const n = m.normal();
            const into = (vx * n.x + vy * n.y) * (flipped ? -1 : 1);
            if (into > this.impact) this.impact = into;
          }
      });
    });
    return skin;
  }

  /** 0 = rien, 1 = contact, 2 = contact mortel */
  private touching(col: number, player = -1): number {
    const c = this.world.getCollider(col);
    let r = 0;
    this.world.contactPairsWith(c, (o) => {
      if (player >= 0 && this.bikes.length === 2 && o.handle === this.bikes[1 - player].colBumper) {
        // se frotter à la moto de l'autre ne fait pas tomber : il faut un vrai choc
        const va = this.body(this.bikes[player].chassis).linvel();
        const vb = this.body(this.bikes[1 - player].chassis).linvel();
        const dx = va.x - vb.x;
        const dy = va.y - vb.y;
        if (dx * dx + dy * dy < BUMP_KO * BUMP_KO) return;
      }
      this.world.contactPair(c, o, (m) => {
        for (let k = 0; k < m.numContacts(); k++)
          if (m.contactDist(k) < 0.004) r = Math.max(r, this.hazardCols.has(o.handle) ? 2 : 1);
      });
    });
    return r;
  }

  private readonly inRect = (x: number, y: number, r: { x: number; y: number; w: number; h: number }) =>
    x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

  /** Zone d'un checkpoint : colonne de 3 m de large. */
  private reachedCp(i: number, k: number): boolean {
    const c = this.level.checkpoints[k];
    const t = this.body(this.bikes[i].chassis).translation();
    return t.x > c.x - 1.2 && t.x < c.x + 1.8 && t.y > c.y - 1 && t.y < c.y + 4.5;
  }

  // ───────────────────────── boucle ─────────────────────────
  step(inputs: ArrayLike<InputBits>): void {
    this.events = [];
    const L = this.level;
    const n = this.bikes.length;
    this.v[W.Tick]++;
    const tick = this.tick;
    const live = tick > COUNTDOWN_TICKS;
    if (tick <= COUNTDOWN_TICKS && (tick - 1) % TICK_RATE === 0) {
      this.emit('count', L.spawn[0], L.spawn[1], { value: 3 - Math.floor((tick - 1) / TICK_RATE) });
    }
    if (tick === COUNTDOWN_TICKS + 1) this.emit('go', L.spawn[0], L.spawn[1]);

    this.stepMechs();

    for (let i = 0; i < n; i++) {
      const bits = inputs[i] ?? NEUTRAL;
      const resp = (bits & (1 << 13)) !== 0;
      const prevResp = this.p(i, P.PrevResp) !== 0;
      this.sp(i, P.PrevResp, resp ? 1 : 0);
      const emote = (bits >> 14) & 7;
      const et = this.p(i, P.EmoteT);
      if (emote > 0 && (et < EMOTE_TICKS - 20 || emote !== this.p(i, P.Emote))) {
        this.sp(i, P.Emote, emote);
        this.sp(i, P.EmoteT, EMOTE_TICKS);
        const t = this.body(this.bikes[i].chassis).translation();
        this.emit('emote', t.x, t.y, { player: i, value: emote });
      } else if (et > 0) this.sp(i, P.EmoteT, et - 1);

      if (live) {
        // maintien : remise en place de la section (entraide uniquement)
        const held = resp ? this.p(i, P.HoldR) + 1 : 0;
        this.sp(i, P.HoldR, held);
        if (this.canReset && held === RESET_HOLD_TICKS) {
          this.resetSection();
          for (let k = 0; k < n; k++) if (this.p(k, P.Status) !== 2) this.respawn(k);
          const at = this.spawnPoint(0, this.v[W.TeamCp]);
          this.emit('reset', at.x, at.y, { player: i });
        }
        const st = this.p(i, P.Status);
        if (st === 1) {
          const ct = this.p(i, P.CrashT) + 1;
          this.sp(i, P.CrashT, ct);
          // un appui trop tôt compte dès la fin du délai : perdu, il pousserait à garder la touche, ce qui ramène l'équipe
          if (resp && !prevResp) this.sp(i, P.WantR, 1);
          if (ct >= AUTO_RESPAWN_TICKS || (this.p(i, P.WantR) !== 0 && ct >= MIN_RESPAWN_TICKS)) this.respawn(i);
        } else if (st === 0 && resp && !prevResp) {
          this.sp(i, P.Faults, this.p(i, P.Faults) + 1);
          this.respawn(i);
        }
      }
      this.drive(i, bits, live);
      const pv = this.body(this.bikes[i].chassis).linvel();
      this.sp(i, P.PrevVx, pv.x);
      this.sp(i, P.PrevVy, pv.y);
    }

    for (let k = 1; k <= SUBSTEPS; k++) {
      // les plateformes avancent régulièrement à chaque sous-pas, sinon elles vibrent sous les roues
      for (const [h, x, y, a] of this.kin) {
        const b = this.body(h);
        const t = b.translation();
        const f = 1 / (SUBSTEPS - k + 1);
        b.setNextKinematicTranslation(v2(t.x + (x - t.x) * f, t.y + (y - t.y) * f));
        const r = b.rotation();
        b.setNextKinematicRotation(r + wrapAngle(a - r) * f);
      }
      this.world.step();
    }

    for (let i = 0; i < n; i++) this.post(i, live);
    if (n === 2) this.postPair();
    if (live) this.postRace();
  }

  private post(i: number, live: boolean): void {
    const L = this.level;
    const b = this.bikes[i];
    const ch = this.body(b.chassis);
    const t = ch.translation();
    const status = this.p(i, P.Status);
    this.impact = 0;
    const gr = this.groundUnder(b.colWheelR, this.p(i, P.PrevVx), this.p(i, P.PrevVy));
    const gf = this.groundUnder(b.colWheelF, this.p(i, P.PrevVx), this.p(i, P.PrevVy));
    this.sp(i, P.RearG, gr + 1);
    this.sp(i, P.FrontG, gf + 1);
    const wr = this.body(b.wheelR);
    const wv = wr.linvel();
    const a = ch.rotation();
    const along = wv.x * dcos(a) + wv.y * dsin(a);
    this.sp(i, P.Slip, gr >= 0 ? -wr.angvel() * GEO.rearR - along : 0);

    const air = this.p(i, P.Air);
    if (gr >= 0 || gf >= 0) {
      if (air > 8) {
        this.emit('land', t.x, t.y - 0.5, { player: i, value: this.impact });
        const turns = this.p(i, P.FlipAcc) / TAU;
        const k = turns >= 0 ? Math.floor(turns + 0.22) : -Math.floor(-turns + 0.22);
        if (k !== 0 && status === 0) this.emit('flip', t.x, t.y, { player: i, value: k });
      }
      this.sp(i, P.Air, 0);
      this.sp(i, P.FlipAcc, 0);
    } else {
      this.sp(i, P.Air, air + 1);
      this.sp(i, P.FlipAcc, this.p(i, P.FlipAcc) + wrapAngle(a - this.p(i, P.PrevA)));
    }
    this.sp(i, P.PrevA, a);
    // pente estimée : quand les deux roues portent, l'assiette de la moto EST la pente
    const slope = this.p(i, P.Slope);
    if (gr >= 0 && gf >= 0) this.sp(i, P.Slope, lerp(slope, clamp(wrapAngle(a), -1.2, 1.2), 0.25));
    else if (gr < 0 && gf < 0) this.sp(i, P.Slope, slope * 0.97);

    if (status !== 0 || !live) return;

    // chutes
    const kh = this.touching(b.colHead, i);
    const kt = kh === 2 ? 0 : this.touching(b.colTorso, i);
    let dead = kh > 0 || kt > 0;
    if (!dead) {
      for (const c of [b.colWheelR, b.colWheelF]) if (this.hazardCols.size > 0 && this.touching(c) === 2) dead = true;
    }
    if (t.y < L.killY) dead = true;
    for (const r of L.kills) if (this.inRect(t.x, t.y, r)) dead = true;
    if (!dead) {
      for (let k = 0; k < L.mechs.length; k++) {
        const m = L.mechs[k];
        if (m.kind === 'hazard' && this.m(k, 0) > 0.7 && this.inRect(t.x, t.y + 0.35, m)) dead = true;
      }
    }
    if (dead) {
      this.crash(i);
      return;
    }

    // checkpoints
    // chacun marque le plus loin qu'il ait atteint, même en avance sur l'équipe ; celle-ci avance d'un cran
    // à la fois quand les deux y sont (postPair). Attendre l'autre pour marquer fermerait l'arrivée.
    for (let k = L.checkpoints.length - 1; k > this.p(i, P.Checkpoint); k--) {
      if (this.reachedCp(i, k)) {
        this.sp(i, P.Checkpoint, k);
        this.emit('checkpoint', L.checkpoints[k].x, L.checkpoints[k].y, { player: i, value: k });
        break;
      }
    }

    // arrivée
    if (this.inRect(t.x, t.y, L.finish)) {
      const allCps = !this.coop || this.v[W.TeamCp] >= L.checkpoints.length - 1;
      if (allCps) {
        this.sp(i, P.Status, 2);
        this.sp(i, P.FinishTick, this.raceTicks);
        this.setSolid(i, false);
        if (this.v[W.FirstFinish] === 0) this.v[W.FirstFinish] = this.tick;
        this.emit('finish', t.x, t.y, { player: i, value: this.raceTicks });
      }
    }
  }

  private postPair(): void {
    const a = this.body(this.bikes[0].chassis);
    const b = this.body(this.bikes[1].chassis);
    const ta = a.translation();
    const tb = b.translation();
    const dx = Math.abs(ta.x - tb.x);
    const dy = Math.abs(ta.y - tb.y);
    const apart = dx > 2.25 || dy > 1.9;
    const riding = this.p(0, P.Status) === 0 && this.p(1, P.Status) === 0;
    for (let i = 0; i < 2; i++) {
      if (this.p(i, P.Solid) === 0 && this.p(i, P.Status) === 0) {
        const t = apart && riding ? this.p(i, P.ApartT) + 1 : 0;
        this.sp(i, P.ApartT, t);
        if (t > 6) this.setSolid(i, true);
      }
    }
    if (this.p(0, P.Solid) !== 0 && this.p(1, P.Solid) !== 0) {
      const ca = this.world.getCollider(this.bikes[0].colBumper);
      const cb = this.world.getCollider(this.bikes[1].colBumper);
      let hit = false;
      this.world.contactPair(ca, cb, (m) => {
        for (let k = 0; k < m.numContacts(); k++) if (m.contactDist(k) < 0.01) hit = true;
      });
      if (hit) {
        const va = a.linvel();
        const vb = b.linvel();
        const v = Math.sqrt((va.x - vb.x) * (va.x - vb.x) + (va.y - vb.y) * (va.y - vb.y));
        if (this.tick - this.p(0, P.LastBump) > 20) {
          this.emit('bump', (ta.x + tb.x) / 2, (ta.y + tb.y) / 2, { value: v });
        }
        this.sp(0, P.LastBump, this.tick);
      }
    }
    // checkpoint d'équipe
    if (this.coop) {
      const next = this.v[W.TeamCp] + 1;
      if (next < this.level.checkpoints.length) {
        const ok = (i: number) => this.p(i, P.Checkpoint) >= next;
        if (ok(0) && ok(1)) {
          this.v[W.TeamCp] = next;
          this.saveSection();
          const c = this.level.checkpoints[next];
          this.emit('checkpoint', c.x, c.y, { value: next, id: 'team' });
        }
      }
    }
  }

  private postRace(): void {
    if (this.v[W.Over] !== 0) return;
    let done = 0;
    const n = this.bikes.length;
    for (let i = 0; i < n; i++) if (this.p(i, P.Status) === 2) done++;
    const first = this.v[W.FirstFinish];
    const timeout = this.level.kind !== 'coop' && first > 0 && this.tick - first > graceTicks(this.level.kind);
    if (done === n || timeout) {
      this.v[W.Over] = 1;
      this.emit('over', this.level.finish.x, this.level.finish.y);
    }
  }

  // ───────────────────────── sauvegarde, vue, résultats ─────────────────────────
  save(): SimState {
    return { phys: this.world.takeSnapshot(), vars: this.v.slice() };
  }
  load(s: SimState): void {
    const w = RAPIER.World.restoreSnapshot(s.phys);
    if (!w) throw new Error('sauvegarde physique illisible');
    this.world.free();
    this.world = w;
    this.v.set(s.vars);
    this.events = [];
  }
  /** Empreinte de l'état, comparée entre les deux joueurs pour détecter une divergence. */
  hash(): number {
    const f = new Float64Array(1);
    const u = new Uint32Array(f.buffer);
    let h = 2166136261;
    const mix = (x: number) => {
      f[0] = x;
      h = Math.imul(h ^ u[0], 16777619);
      h = Math.imul(h ^ u[1], 16777619);
    };
    for (const b of this.bikes) {
      for (const k of [b.chassis, b.wheelR, b.wheelF, b.rider, b.rag[0]]) {
        const r = this.body(k);
        const t = r.translation();
        const v = r.linvel();
        mix(t.x);
        mix(t.y);
        mix(v.x);
        mix(v.y);
        mix(r.angvel());
      }
    }
    for (const k of this.propBodies) {
      const t = this.body(k).translation();
      mix(t.x);
      mix(t.y);
    }
    for (let k = 0; k < this.oR; k++) mix(this.v[k]);
    return h >>> 0;
  }

  private pose(h: number): Pose {
    const b = this.body(h);
    const t = b.translation();
    return { x: t.x, y: t.y, a: b.rotation() };
  }

  view(): WorldView {
    const bikes: BikeView[] = this.bikes.map((b, i) => {
      const ch = this.body(b.chassis);
      const lv = ch.linvel();
      const pose = this.pose(b.chassis);
      const status = STATUS[this.p(i, P.Status)];
      const g = (f: P) => {
        const k = this.p(i, f);
        return k > 0 ? SKIN_LIST[k - 1] : null;
      };
      return {
        status,
        chassis: pose,
        rear: this.pose(b.wheelR),
        front: this.pose(b.wheelF),
        rider: this.pose(b.rider),
        ragdoll: status === 'crashed' ? b.rag.map((h) => this.pose(h)) : [],
        vx: lv.x,
        vy: lv.y,
        speed: lv.x * dcos(pose.a) + lv.y * dsin(pose.a),
        rearSpin: -this.body(b.wheelR).angvel(),
        throttle: this.p(i, P.Throttle),
        brake: this.p(i, P.Brake),
        lean: this.p(i, P.Lean),
        rearGround: g(P.RearG),
        frontGround: g(P.FrontG),
        slip: this.p(i, P.Slip),
        emote: this.p(i, P.Emote),
        emoteT: this.p(i, P.EmoteT),
        checkpoint: this.p(i, P.Checkpoint),
        faults: this.p(i, P.Faults),
        finishTick: this.p(i, P.FinishTick),
        solid: this.p(i, P.Solid) !== 0,
        crashT: this.p(i, P.CrashT),
        airTicks: this.p(i, P.Air),
      };
    });
    const zero = { x: 0, y: 0, a: 0 };
    const mechs: MechView[] = this.level.mechs.map((m, i) => {
      const h = this.mechBodies[i];
      switch (m.kind) {
        case 'plate':
          return { pose: { x: m.x, y: m.y, a: m.angle ?? 0 }, value: Math.max(this.m(i, 2), this.m(i, 0) * 0.6) };
        case 'hazard':
          return { pose: { x: m.x, y: m.y, a: 0 }, value: this.m(i, 0) };
        case 'dyno':
          return { pose: { x: m.x, y: m.y, a: 0 }, pose2: { x: 0, y: 0, a: this.m(i, 1) }, value: this.m(i, 0) };
        case 'balance':
          return { pose: this.pose(h![0]), pose2: this.pose(h![1]), value: (this.m(i, 0) + 1) / 2 };
        case 'bridge':
          return { pose: zero, links: h!.map((k) => this.pose(k)), value: 0 };
        default:
          return { pose: this.pose(h![0]), value: this.m(i, 0) };
      }
    });
    const signals: Record<string, number> = {};
    this.signalNames.forEach((s, k) => (signals[s] = this.v[this.oS + k]));
    let cp = this.v[W.TeamCp];
    if (!this.coop) for (const b of bikes) cp = Math.max(cp, b.checkpoint);
    return {
      tick: this.tick,
      countdown: Math.max(0, COUNTDOWN_TICKS - this.tick),
      bikes,
      mechs,
      props: this.propBodies.map((h) => this.pose(h)),
      signals,
      teamCheckpoint: cp,
      over: this.over,
    };
  }

  results(): PlayerResult[] {
    return this.bikes.map((_, i) => ({ ticks: this.p(i, P.FinishTick), faults: this.p(i, P.Faults) }));
  }

  /** Contours de collision pour le débogage et les aperçus de niveaux. */
  debugLines(): Float32Array {
    return this.world.debugRender().vertices;
  }

  free(): void {
    this.world.free();
  }
}
export { PI };

// La CSP du serveur interdit new Function(), dont PixiJS se sert par défaut : cette variante s'en passe.
import 'pixi.js/unsafe-eval';
import { ColorMatrixFilter, Container, Texture, type Sprite } from 'pixi.js';
import { BIKES, GEO } from '@shared/bikes';
import { PAINTS, type FaceSet, type PlayerLook } from '@shared/cosmetics';
import type { BikeView } from '@shared/types';
import { Accessory, addAccessory, Spring } from './bike/accessories';
import { acquire, Atlas, release, setPart, sprite, stretch, type Part, type Parts } from './bike/atlas';
import { drawFlap, exhaustTip } from './bike/exhausts';
import { freeFace, Head, loadFace, type FaceTextures, type Mood } from './bike/head';
import { addHelmet } from './bike/helmets';
import { addMachine, armLength, FORK_DIR, GAITER, MACHINES, onFork, RAKE, type Machine } from './bike/machines';
import { angleOf, clamp, makeJoints, ride, toLocal, toWorld, tumble, wrap, type Gesture, type Limp, type V } from './bike/pose';
import { Ribbon } from './bike/ribbon';
import { addSuit, PALM, TORSO } from './bike/suit';
import { addWheels, CHAIN, FRONT_SPROCKET, LINK, REAR_SPROCKET } from './bike/wheels';
import { builtinFace } from './faces';

/** Point lumineux ou sortie d'échappement, en mètres dans le monde ; a = direction en radians. */
export interface Anchor {
  x: number;
  y: number;
  a: number;
}
export interface LightAnchors {
  head: Anchor;
  tail: Anchor;
  /** 0..1 : feu stop */
  brake: number;
  /** bout du pot, pour la fumée et les étincelles */
  exhaust: Anchor;
}
export interface BikeSpriteOptions {
  /** pixels de texture par mètre : 320 en jeu, davantage pour les gros plans du garage */
  ppm?: number;
}

const FAR_TINT = 0x747d8a;
const TIP: V = { x: 0, y: 0 };
const TORSO_POINTS = 10;

/** Pièces d'une moto montée, recréées à chaque changement de tenue. */
interface Rig {
  key: [string, string];
  m: Machine;
  look: PlayerLook;
  bike: Parts;
  rider: Parts;
  s: Record<string, Sprite>;
  chains: [Ribbon, Ribbon];
  torso: Ribbon;
  accessory: Accessory;
  /** couches, de l'arrière vers l'avant */
  farLimbs: Container;
  machine: Container;
  shell: Container;
  body: Container;
  nearLimbs: Container;
}

/** Dessin complet d'une moto et de son pilote, partagé entre le jeu et le garage. */
export class BikeSprite {
  readonly view = new Container();
  private rig!: Rig;
  private head!: Head;
  private face!: FaceTextures;
  private custom: FaceSet | null;
  /** visage actuellement chargé : objet webcam ou numéro du visage dessiné */
  private faceKey: FaceSet | number = -1;
  private look: PlayerLook;
  private readonly ppm: number;
  private version = 0;
  private dead = false;
  private ghost: ColorMatrixFilter | null = null;
  private mood: Mood | null = null;

  private readonly j = makeJoints();
  private readonly far: Limp = { arm: 0.6, fore: 1.2, thigh: 1, shin: -0.4 };
  private readonly gesture: Gesture = { k: 0, x: 0, y: 0 };
  private readonly bob: V = { x: 0, y: 0 };
  private readonly bobX = new Spring(170, 15);
  private readonly bobY = new Spring(240, 15);
  private t = 0;
  private engine = 0;
  private rpm = 0.12;
  private chain = 0;
  private pop = 0;
  private wide = 0;
  private frontSpin = 0;
  private last: { x: number; y: number; vx: number; vy: number; front: number; throttle: number; status: BikeView['status'] } | null = null;
  private anchors: LightAnchors = { head: { x: 0, y: 0, a: 0 }, tail: { x: 0, y: 0, a: 0 }, brake: 0, exhaust: { x: 0, y: 0, a: 0 } };

  private constructor(look: PlayerLook, face: FaceSet | null, ppm: number) {
    this.look = { ...look };
    this.custom = face;
    this.ppm = ppm;
  }

  static async create(look: PlayerLook, face: FaceSet | null, opts: BikeSpriteOptions = {}): Promise<BikeSprite> {
    const b = new BikeSprite(look, face, opts.ppm ?? 320);
    b.faceKey = b.wantedFace();
    const [tex] = await Promise.all([b.loadFace(), stencil()]);
    b.face = tex;
    b.assemble();
    return b;
  }

  private wantedFace(): FaceSet | number {
    return this.custom ?? Math.max(0, this.look.face);
  }
  private async loadFace(): Promise<FaceTextures> {
    const w = this.wantedFace();
    const tex = await loadFace(typeof w === 'number' ? await builtinFace(w) : w);
    // photo abîmée reçue du réseau : le pilote garde une tête, dessinée
    return tex ?? (await loadFace(await builtinFace(0))) ?? { neutral: Texture.EMPTY, effort: Texture.EMPTY, scream: Texture.EMPTY };
  }

  /** Change la moto et la tenue. */
  async setLook(look: PlayerLook): Promise<void> {
    this.look = { ...look };
    await this.refresh();
  }
  /** null : visage dessiné look.face */
  async setFace(face: FaceSet | null): Promise<void> {
    this.custom = face;
    await this.refresh();
  }
  /**
   * Applique l'état voulu. Des appels rapprochés (tenue puis visage) se remplacent sans se perdre :
   * le dernier applique tout ce qui a été demandé entre-temps.
   */
  private async refresh(): Promise<void> {
    if (this.dead) return;
    const v = ++this.version;
    const key = this.wantedFace();
    const tex = key !== this.faceKey ? await this.loadFace() : null;
    if (this.dead || v !== this.version) {
      if (tex) freeFace(tex);
      return;
    }
    const old = this.face;
    if (tex) {
      this.face = tex;
      this.faceKey = key;
    }
    if (looksDiffer(this.rig.look, this.look)) {
      this.disassemble();
      this.assemble();
    } else if (tex) this.head.setFace(tex);
    if (tex) freeFace(old);
  }

  /** Fantôme : même moto, bleutée et translucide d'un seul bloc (les pièces ne transparaissent pas entre elles). */
  setGhost(on: boolean): void {
    if (on === (this.ghost !== null)) return;
    if (on) {
      const f = new ColorMatrixFilter();
      f.matrix = [0.16, 0.3, 0.06, 0, 0.14, 0.2, 0.42, 0.08, 0, 0.26, 0.24, 0.5, 0.12, 0, 0.36, 0, 0, 0, 0.46, 0];
      this.ghost = f;
      this.view.filters = [f];
    } else {
      this.view.filters = [];
      this.ghost?.destroy();
      this.ghost = null;
    }
  }

  /** Impose une expression (aperçu du garage) ; null rend la main au jeu. */
  setMood(mood: Mood | null): void {
    this.mood = mood;
  }

  /**
   * Décale les couches selon leur profondeur, pour suggérer une rotation du plateau (garage).
   * a en radians, à garder dans ±0,5 : c'est un relief de théâtre de papier, pas un modèle 3D.
   */
  setYaw(a: number): void {
    const s = Math.sin(a);
    const r = this.rig;
    r.farLimbs.x = -0.17 * s;
    r.nearLimbs.x = 0.15 * s;
    this.yaw = s;
  }
  private yaw = 0;

  /** Positions du phare, du feu et du pot dans le monde, d'après le dernier update(). */
  lightAnchors(): LightAnchors {
    return this.anchors;
  }

  // ───────────────────────── montage ─────────────────────────
  private assemble(): void {
    const l = this.look;
    const { ppm } = this;
    const hex = (i: number) => PAINTS[i].hex;
    const accent = hex(l.accent) === hex(l.paint) ? 0xe6dfcf : hex(l.accent);
    const kb = ['moto', ppm, l.bike, l.paint, l.accent, l.wheels, l.exhaust, l.decal, l.decal === 'number' ? l.number : ''].join('|');
    const bike = acquire(kb, () => {
      const a = new Atlas(ppm);
      addMachine(a, l);
      addWheels(a, l.bike, l.wheels, accent);
      if (l.exhaust === 'stack') a.add('flap', [-0.02, -0.02, 0.11, 0.03], drawFlap);
      return a.build();
    });
    const kr = ['pilote', ppm, l.suit, l.suitAccent, l.helmet, l.accessory, l.paint].join('|');
    const rider = acquire(kr, () => {
      const a = new Atlas(ppm);
      addSuit(a, hex(l.suit), hex(l.suitAccent));
      addHelmet(a, l.helmet, hex(l.suit), hex(l.suitAccent));
      addAccessory(a, l.accessory, hex(l.suitAccent), hex(l.paint));
      return a.build();
    });

    const s: Record<string, Sprite> = {};
    const from = (parts: Parts) => (to: Container, name: string, part = name): Sprite => {
      const x = (s[name] = sprite(parts[part]));
      to.addChild(x);
      return x;
    };
    const B = from(bike), R = from(rider);
    const farLimbs = new Container(), machine = new Container(), shell = new Container(), body = new Container(), nearLimbs = new Container();
    const m = MACHINES[l.bike];

    for (const n of ['farArmUpper', 'farArmLower', 'farHand', 'farThigh', 'farShin', 'farFoot'])
      R(farLimbs, n, { farArmUpper: 'armUpper', farArmLower: 'armLower', farHand: 'fist', farThigh: 'thigh', farShin: 'shin', farFoot: 'foot' }[n]).tint = FAR_TINT;

    // roues, transmission, suspension : repère châssis
    for (const n of ['forkUp', 'forkLow'] as const) {
      const f = B(shell, n === 'forkUp' ? 'farForkUp' : 'farForkLow', n);
      f.tint = 0x59626c;
    }
    for (const w of ['R', 'F']) {
      B(machine, `blur${w}`);
      B(machine, `wheel${w}`);
      B(machine, `shade${w}`, 'wheelShade');
      if (l.wheels === 'neon') B(machine, `neon${w}`, 'neon').blendMode = 'add';
    }
    B(machine, 'arm');
    const chains: [Ribbon, Ribbon] = [new Ribbon(bike.chain.texture, 5), new Ribbon(bike.chain.texture, 5)];
    machine.addChild(chains[0].mesh, chains[1].mesh);
    B(machine, 'sprocket');
    if (!m.shock.front) for (const n of ['spring', 'damper']) B(machine, n);
    if (m.fork.usd) for (const n of ['forkLow', 'forkUp']) B(machine, n);
    else for (const n of ['forkUp', 'forkLow']) B(machine, n);
    if (m.fork.gaiter) B(machine, 'gaiter');
    B(body, 'body');
    if (l.exhaust === 'stack') B(body, 'flap');
    machine.addChild(body);
    if (m.shock.front) for (const n of ['spring', 'damper']) B(machine, n);
    const flame = B(machine, 'flame');
    flame.blendMode = 'add';
    flame.visible = false;
    for (const [n, tint] of [['headFlare', 0xffe0a0], ['tailFlare', 0xff3a20]] as const) {
      const f = B(machine, n, 'flare');
      f.tint = tint;
      f.blendMode = 'add';
    }

    const accessory = new Accessory(l.accessory, rider);
    machine.addChild(accessory.mounted);
    const torso = new Ribbon(rider.torso.texture, TORSO_POINTS, 2, 'y');
    const trunk = new Container();
    R(trunk, 'neck');
    trunk.addChild(torso.mesh);
    this.head = new Head(rider, l.helmet, this.face);

    R(nearLimbs, 'hipShade', 'shadow').alpha = 0.75;
    for (const n of ['thigh', 'foot', 'shin', 'knee']) R(nearLimbs, n);
    R(nearLimbs, 'armShade', 'shadow').alpha = 0.6;
    for (const n of ['armUpper', 'armLower']) R(nearLimbs, n);
    R(nearLimbs, 'hand', 'fist');

    this.view.addChild(farLimbs, shell, machine, accessory.behind, trunk, this.head.view, accessory.over, nearLimbs);
    this.rig = { key: [kb, kr], m, look: l, bike, rider, s, chains, torso, accessory, farLimbs, machine, shell, body, nearLimbs };
    if (this.yaw) this.setYaw(Math.asin(this.yaw));
  }

  private disassemble(): void {
    const r = this.rig;
    r.accessory.destroy();
    this.head.destroy();
    r.torso.destroy();
    for (const c of r.chains) c.destroy();
    for (const c of this.view.removeChildren()) c.destroy({ children: true });
    release(r.key[0]);
    release(r.key[1]);
  }

  // ───────────────────────── animation ─────────────────────────
  update(b: BikeView, dt: number, tick: number): void {
    dt = clamp(dt, 0, 0.1);
    this.t += dt;
    const p = this.last;
    // réapparition au checkpoint : on ne veut pas voir les ressorts traverser le niveau
    const jump = !p || Math.hypot(b.chassis.x - p.x, b.chassis.y - p.y) > 3 || (p.status === 'crashed' && b.status === 'riding');
    const ax = jump || dt === 0 ? 0 : clamp((b.vx - p!.vx) / dt, -90, 90);
    const ay = jump || dt === 0 ? 0 : clamp((b.vy - p!.vy) / dt, -90, 90);
    for (let left = dt; left > 1e-5; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.bobX.step(clamp(-ax * 0.0011, -0.05, 0.05), h);
      this.bobY.step(clamp(-ay * 0.0016, -0.085, 0.05), h);
    }
    this.animateMachine(b, dt, tick, p?.throttle ?? 0, p ? wrap(b.front.a - p.front) : 0);
    this.animateRider(b, dt, clamp(Math.abs(ay) / 70, 0, 1));
    this.last = { x: b.chassis.x, y: b.chassis.y, vx: b.vx, vy: b.vy, front: b.front.a, throttle: b.throttle, status: b.status };
  }

  private animateMachine(b: BikeView, dt: number, tick: number, hadThrottle: number, turned: number): void {
    const { s, m, bike: parts, look, machine, shell, body } = this.rig;
    const C = b.chassis;
    for (const c of [machine, shell]) {
      c.position.set(C.x, C.y);
      c.rotation = C.a;
    }
    const spec = BIKES[look.bike];
    const wheelSpeed = Math.abs(b.rearSpin) * GEO.rearR;
    const alive = b.status !== 'crashed';
    const want = alive ? clamp(0.12 + b.throttle * 0.45 + (wheelSpeed / spec.topSpeed) * 0.5, 0, 1) : 0.08;
    this.rpm += (want - this.rpm) * Math.min(1, dt * 9);

    // ── roues ──
    if (dt > 0) this.frontSpin += (turned / dt - this.frontSpin) * Math.min(1, dt * 18);
    const rear = toLocal(C, b.rear.x, b.rear.y), front = toLocal(C, b.front.x, b.front.y);
    for (const [k, at, a, spin] of [['R', rear, b.rear.a, b.rearSpin], ['F', front, b.front.a, this.frontSpin]] as const) {
      const blur = clamp((Math.abs(spin) - 17) / 20, 0, 1);
      const w = s[`wheel${k}`], f = s[`blur${k}`], sh = s[`shade${k}`];
      // le flou s'installe sous la roue nette avant qu'elle ne s'efface : jamais de roue transparente
      f.visible = blur > 0;
      f.alpha = Math.min(1, blur * 2);
      w.alpha = 1 - clamp(blur * 2 - 1, 0, 0.88);
      w.position.set(at.x, at.y);
      f.position.set(at.x, at.y);
      sh.position.set(at.x, at.y);
      w.rotation = a - C.a;
      f.rotation = w.rotation;
      sh.rotation = -C.a;
      const neon = s[`neon${k}`] as Sprite | undefined;
      if (neon) {
        neon.position.set(at.x, at.y);
        neon.alpha = 0.72 + 0.12 * Math.sin(this.t * 5 + (k === 'R' ? 0 : 2)) + blur * 0.2;
      }
    }

    // ── bras oscillant, chaîne, amortisseur ──
    const P = m.pivot;
    const L = armLength(m);
    const dx = rear.x - P.x, dy = rear.y - P.y;
    const reach = Math.hypot(dx, dy);
    s.arm.position.set(P.x, P.y);
    s.arm.rotation = wrap(Math.atan2(dy, dx) - Math.PI);
    stretch(s.arm, parts.arm, reach / L, 1);
    s.sprocket.position.set(rear.x, rear.y);
    s.sprocket.rotation = b.rear.a - C.a;
    this.chain = (this.chain + (b.rearSpin * dt * REAR_SPROCKET) / LINK) % 1;
    if (this.chain < 0) this.chain += 1;
    this.drawChain(rear, P, reach);
    const q = m.shock.along;
    // attache basse, décalée perpendiculairement au bras
    const foot = { x: P.x + dx * q + (dy / reach) * m.shock.up, y: P.y + dy * q - (dx / reach) * m.shock.up };
    const ls = Math.hypot(foot.x - m.shock.top.x, foot.y - m.shock.top.y);
    for (const n of ['spring', 'damper']) {
      s[n].position.set(m.shock.top.x, m.shock.top.y);
      s[n].rotation = angleOf(m.shock.top, foot);
    }
    stretch(s.spring, parts.spring, 1, ls / m.shock.len);

    // ── fourche : la partie basse suit la roue, la haute reste au cadre ──
    const squeeze = (front.x - GEO.front.x) * FORK_DIR.x + (front.y - GEO.front.y) * FORK_DIR.y;
    const clampAt = onFork(m.fork.clamp);
    for (const [low, up, ox] of [['forkLow', 'forkUp', 0], ['farForkLow', 'farForkUp', 0.034]] as const) {
      const shift = ox ? ox - 0.1 * this.yaw : 0;
      s[low].position.set(front.x + shift, front.y);
      s[low].rotation = RAKE;
      s[up].position.set(clampAt[0] + shift, clampAt[1]);
      s[up].rotation = RAKE;
    }
    if (m.fork.gaiter) {
      s.gaiter.position.set(clampAt[0], clampAt[1]);
      s.gaiter.rotation = RAKE;
      stretch(s.gaiter, parts.gaiter, 1, Math.max(0.12, m.fork.clamp - m.fork.low - squeeze) / GAITER);
    }

    // ── moteur : gros battement au ralenti, vibration fine dans les tours ──
    this.engine += dt * (11 + this.rpm * 34);
    const amp = alive ? 0.0034 * m.shake * (1.15 - this.rpm * 0.75) : 0;
    const e = this.engine * Math.PI * 2;
    body.position.set(Math.sin(e) * amp * 0.45, Math.sin(e + 1.1) * amp);
    body.rotation = Math.sin(e + 0.6) * amp * 0.55;

    // ── échappement : flamme au rupteur, pétarade quand on coupe les gaz ──
    const tip = exhaustTip(look.exhaust, m.pipes);
    const cut = b.throttle > 0.9 && wheelSpeed > spec.topSpeed * (b.airTicks > 4 ? 0.8 : 0.92);
    if (alive && hadThrottle > 0.7 && b.throttle < 0.15 && this.rpm > 0.62) this.pop = 0.16;
    this.pop = Math.max(0, this.pop - dt);
    const beat = Math.sin(tick * 2.4) + Math.sin(tick * 0.71);
    const fire = this.pop > 0 ? this.pop / 0.16 : alive && cut && beat > 0.35 ? 0.6 + 0.4 * Math.abs(Math.sin(tick * 1.7)) : 0;
    const flame = s.flame;
    flame.visible = fire > 0;
    if (fire > 0) {
      const big = 0.75 + fire * 0.75;
      flame.position.set(tip.x, tip.y);
      flame.rotation = tip.a;
      stretch(flame, parts.flame, big * (0.85 + 0.3 * Math.abs(Math.sin(tick * 3.1))), 0.7 + big * 0.5);
      flame.alpha = Math.min(1, 0.5 + fire * 0.6);
    }
    const flap = s.flap as Sprite | undefined;
    if (flap) {
      flap.position.set(m.pipes.stack.x - 0.075, tip.y + 0.004);
      flap.rotation = 0.12 + this.rpm * 0.75 + Math.abs(Math.sin(e * 0.5)) * (0.1 + this.rpm * 0.5);
    }

    // ── lumières ──
    const hl = s.headFlare, tl = s.tailFlare;
    hl.position.set(m.headlight.x + 0.01, m.headlight.y);
    stretch(hl, parts.flare, 0.62, 0.62);
    hl.alpha = alive ? 0.62 : 0.3 + 0.3 * Math.abs(Math.sin(this.t * 13) * Math.sin(this.t * 5.3));
    tl.position.set(m.taillight.x, m.taillight.y);
    const stop = 0.3 + b.brake * 0.7;
    stretch(tl, parts.flare, 0.28 + stop * 0.3, 0.28 + stop * 0.3);
    tl.alpha = 0.35 + stop * 0.6;
    const A = this.anchors;
    A.brake = b.brake;
    for (const [out, at] of [[A.head, m.headlight], [A.tail, m.taillight], [A.exhaust, tip]] as const) {
      const w = toWorld(C, at.x, at.y, TIP);
      out.x = w.x;
      out.y = w.y;
      out.a = at.a + C.a;
    }
  }

  private drawChain(rear: V, front: V, reach: number): void {
    // brins tangents aux deux pignons ; le brin mou fouette quand on lâche les gaz
    const ux = (front.x - rear.x) / reach, uy = (front.y - rear.y) / reach;
    const slack = 0.012 + 0.006 * Math.sin(this.t * 31) * this.rpm;
    this.rig.chains.forEach((c, k) => {
      const up = k === 0 ? 1 : -1;
      const pts: number[] = [];
      for (let i = 0; i < c.n; i++) {
        const q = i / (c.n - 1);
        const r = (REAR_SPROCKET + (FRONT_SPROCKET - REAR_SPROCKET) * q) * up;
        const sag = k === 1 ? Math.sin(q * Math.PI) * slack : 0;
        pts.push(rear.x + ux * reach * q - uy * r, rear.y + uy * reach * q + ux * r - sag);
      }
      const shift = (up > 0 ? this.chain : 1 - this.chain) * (LINK / CHAIN);
      c.setUv(shift, shift + Math.min(1 - LINK / CHAIN, reach / CHAIN));
      c.shape(pts, () => 0.012);
    });
  }

  private animateRider(b: BikeView, dt: number, bump: number): void {
    const { s, m, rider: parts, accessory, torso } = this.rig;
    const { j, far, gesture: g } = this;
    const crashed = b.status === 'crashed' && b.ragdoll.length >= 6;
    const waving = this.gesticulate(b, dt);
    if (crashed) tumble(j, b.ragdoll, far, dt, this.t);
    else {
      this.bob.x = this.bobX.x;
      this.bob.y = this.bobY.x + Math.sin(this.t * 1.9) * 0.0035;
      if (b.emote === 7 && b.emoteT > 0) this.bob.y += Math.abs(Math.sin(this.t * 15)) * 0.022;
      ride(j, b, m, this.bob, g);
      far.arm = angleOf(j.shoulder, j.farElbow);
      far.fore = angleOf(j.farElbow, j.farHand);
      far.thigh = angleOf(j.hip, j.farKnee);
      far.shin = angleOf(j.farKnee, j.farAnkle);
    }

    // ── buste courbe ──
    const T = parts.torso;
    const pts: number[] = [];
    const curve = (q: number, out: V): void => {
      const i = 1 - q;
      out.x = i * i * j.hip.x + 2 * i * q * j.back.x + q * q * j.shoulder.x;
      out.y = i * i * j.hip.y + 2 * i * q * j.back.y + q * q * j.shoulder.y;
    };
    const p: V = { x: 0, y: 0 }, r: V = { x: 0, y: 0 };
    for (let i = 0; i < TORSO_POINTS; i++) {
      const y = T.y0 + ((T.y1 - T.y0) * i) / (TORSO_POINTS - 1);
      const q = clamp(y / TORSO, 0, 1);
      curve(q, p);
      const over = y - q * TORSO;
      if (over !== 0) {
        // au-delà des articulations, la courbe se prolonge en ligne droite
        curve(q > 0.5 ? 0.92 : 0.08, r);
        const d = Math.hypot(p.x - r.x, p.y - r.y) || 1;
        p.x += ((p.x - r.x) / d) * Math.abs(over);
        p.y += ((p.y - r.y) / d) * Math.abs(over);
      }
      pts.push(p.x, p.y);
    }
    torso.shape(pts, () => -T.x0, () => T.x1);

    // ── membres ──
    const limb = (n: string, part: Part, a: V, to: V, len: number): void => {
      const x = s[n];
      x.position.set(a.x, a.y);
      x.rotation = angleOf(a, to);
      stretch(x, part, 1, Math.hypot(to.x - a.x, to.y - a.y) / len);
    };
    const arm = (pre: string, sh: V, el: V, hand: V, open: boolean): void => {
      const k = GEO.armLower / (GEO.armLower + PALM);
      const wrist = { x: el.x + (hand.x - el.x) * k, y: el.y + (hand.y - el.y) * k };
      limb(pre ? `${pre}ArmUpper` : 'armUpper', parts.armUpper, sh, el, GEO.armUpper);
      limb(pre ? `${pre}ArmLower` : 'armLower', parts.armLower, el, wrist, GEO.armLower);
      const h = s[pre ? `${pre}Hand` : 'hand'];
      setPart(h, open ? parts.palm : parts.fist);
      h.position.set(wrist.x, wrist.y);
      h.rotation = angleOf(el, hand);
    };
    const leg = (pre: string, hip: V, knee: V, ankle: V, foot: number): void => {
      limb(pre ? `${pre}Thigh` : 'thigh', parts.thigh, hip, knee, GEO.thigh);
      limb(pre ? `${pre}Shin` : 'shin', parts.shin, knee, ankle, GEO.shin);
      const f = s[pre ? `${pre}Foot` : 'foot'];
      f.position.set(ankle.x, ankle.y);
      f.rotation = foot;
    };
    leg('', j.hip, j.knee, j.ankle, j.foot);
    s.knee.position.set(j.knee.x, j.knee.y);
    // la genouillère suit la bissectrice du genou
    const at = angleOf(j.hip, j.knee), as = angleOf(j.knee, j.ankle);
    s.knee.rotation = as + wrap(at - as) * 0.42;
    arm('', j.shoulder, j.elbow, j.hand, crashed || waving);
    const off = crashed ? 0 : 0.055;
    const c = Math.cos(b.chassis.a) * off, sn = Math.sin(b.chassis.a) * off;
    leg('far', { x: j.hip.x + c, y: j.hip.y + sn }, j.farKnee, j.farAnkle, j.farFoot);
    arm('far', { x: j.shoulder.x + c * 0.7, y: j.shoulder.y + sn * 0.7 }, j.farElbow, j.farHand, crashed);
    s.hipShade.position.set(j.hip.x + 0.03, j.hip.y - 0.01);
    s.armShade.position.set(j.shoulder.x + 0.02, j.shoulder.y - 0.07);

    // ── cou et tête ──
    s.neck.position.set(j.shoulder.x, j.shoulder.y);
    s.neck.rotation = angleOf(j.shoulder, j.head) + Math.PI;
    this.head.update(b, dt, this.t, this.mood);
    const k = this.head.bounce;
    this.head.view.position.set(j.head.x, j.head.y - k * 0.05);
    this.head.view.rotation = j.head.a;
    this.head.view.scale.set(1 + k * 0.22, 1 - k * 0.28);

    accessory.update(
      {
        joints: j, chassis: b.chassis, vx: b.vx, vy: b.vy, top: m.top, tail: m.tail, duck: m.duck, crashed, bump,
        horn: b.emote === 1 && b.emoteT > 0,
      },
      dt,
      this.t,
    );
  }

  /** Signes de la main pour les émotes, poing levé à l'arrivée. Renvoie vrai si la main est ouverte. */
  private gesticulate(b: BikeView, dt: number): boolean {
    const g = this.gesture;
    const e = b.status === 'finished' ? 8 : b.status === 'riding' && b.emoteT > 0 ? b.emote : 0;
    const w = Math.sin(this.t * 11);
    const pose = GESTURES[e];
    const on = pose ? 1 : 0;
    this.wide += (on - this.wide) * Math.min(1, dt * 11);
    if (pose) {
      const k = g.k < 0.05 ? 1 : Math.min(1, dt * 16);
      g.x += (pose.x + pose.wx * w - g.x) * k;
      g.y += (pose.y + pose.wy * w - g.y) * k;
    }
    g.k = this.wide < 0.01 ? 0 : this.wide * this.wide * (3 - 2 * this.wide);
    return g.k > 0.4 && (pose?.open ?? false);
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.setGhost(false);
    this.disassemble();
    freeFace(this.face);
    this.view.destroy({ children: true });
  }
}

/** Cible de la main par rapport à l'épaule (m), amplitude du mouvement, main ouverte ou poing. Indices d'EMOTES, 8 = victoire. */
const GESTURES: Record<number, { x: number; y: number; wx: number; wy: number; open: boolean } | undefined> = {
  2: { x: 0.36, y: 0.32, wx: 0, wy: 0.02, open: true },
  3: { x: 0.52, y: 0.16, wx: 0.07, wy: 0.03, open: true },
  4: { x: 0.36, y: 0.5, wx: 0.13, wy: 0.02, open: true },
  5: { x: 0.42, y: 0.26, wx: 0, wy: 0.025, open: false },
  6: { x: 0.16, y: 0.47, wx: 0.012, wy: 0, open: true },
  7: { x: 0.2, y: -0.3, wx: 0.02, wy: 0.03, open: true },
  8: { x: 0.42, y: 0.42, wx: 0.02, wy: 0.07, open: false },
};

/** Le nom et le visage ne changent rien aux pièces dessinées. */
const looksDiffer = (a: PlayerLook, b: PlayerLook): boolean =>
  (Object.keys(a) as (keyof PlayerLook)[]).some((k) => k !== 'name' && k !== 'face' && a[k] !== b[k]);

let font: Promise<unknown> | null = null;
/** Les chiffres de la plaque attendent la police au pochoir, mais jamais plus d'une seconde. */
function stencil(): Promise<unknown> {
  font ??= Promise.race([
    document.fonts.load('900 100px "Big Shoulders Stencil"', '0123456789MOTORCP').catch(() => null),
    new Promise((r) => setTimeout(r, 1000)),
  ]);
  return font;
}

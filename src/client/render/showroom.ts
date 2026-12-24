// La CSP du serveur interdit new Function(), dont PixiJS se sert par défaut : cette variante s'en passe.
import 'pixi.js/unsafe-eval';
import { Application, CanvasSource, Container, Matrix, Sprite, Texture } from 'pixi.js';
import { GEO } from '@shared/bikes';
import type { FaceSet, PlayerLook } from '@shared/cosmetics';
import type { BikeView, Pose } from '@shared/types';
import { BikeSprite } from './bike';
import { Spring } from './bike/accessories';
import { FORK_DIR } from './bike/machines';
import { ALLOY, bolt, css, disc, edge, glow, grad, inner, lit, metal, rng, shape, type Ctx } from './bike/paint';
import { clamp, toWorld } from './bike/pose';

/** Cadre à remplir, en mètres autour du pied de la moto : cape au vent et cabrage compris. */
const FRAME = { w: 2.75, up: 2.26, down: 0.34 };
/** Plateau : rayon et écrasement de l'ellipse (la caméra est presque à hauteur de la moto). */
const DISC = 1.22;
const TILT = 0.135;
const THICK = 0.075;
/** Amplitude du va-et-vient : au-delà, une image de profil commence à trahir sa platitude. */
const SWING = 0.4;
const R = GEO.rearR;

function texture(x0: number, y0: number, x1: number, y1: number, ppm: number, draw: (c: Ctx) => void): Sprite {
  const el = document.createElement('canvas');
  el.width = Math.ceil((x1 - x0) * ppm);
  el.height = Math.ceil((y1 - y0) * ppm);
  const c = el.getContext('2d')!;
  c.setTransform(ppm, 0, 0, -ppm, -x0 * ppm, y1 * ppm);
  draw(c);
  const s = new Sprite(new Texture({ source: new CanvasSource({ resource: el, autoGenerateMipmaps: true, scaleMode: 'linear' }) }));
  s.anchor.set(-x0 / (x1 - x0), y1 / (y1 - y0));
  s.scale.set(1 / ppm, -1 / ppm);
  return s;
}

/** Plateau tournant en tôle : dessus en ellipse, tranche épaisse, flaque de lumière. */
function drawPlate(c: Ctx): void {
  const ry = DISC * TILT;
  // ombre au sol
  c.save();
  c.translate(0, -THICK - 0.03);
  c.scale(1, TILT * 1.25);
  glow(c, 0, 0, DISC * 1.14, 0x04070b, 0.95);
  c.restore();
  const side = new Path2D();
  side.ellipse(0, 0, DISC, ry, 0, Math.PI, Math.PI * 2);
  side.lineTo(DISC, -THICK);
  side.ellipse(0, -THICK, DISC, ry, 0, Math.PI * 2, Math.PI, true);
  side.closePath();
  const rim = { path: side, x0: -DISC, y0: -THICK - ry, x1: DISC, y1: 0 };
  metal(c, rim, 0x5c666d, { a: 0.0, shine: 0.45 });
  c.save();
  c.clip(side);
  c.fillStyle = grad(c, 0, 0, 0, -THICK - ry, [[0, 'rgba(4,7,11,0)'], [1, 'rgba(4,7,11,0.75)']]);
  c.fillRect(-DISC, -1, DISC * 2, 1);
  c.restore();
  const top = disc(0, 0, DISC, ry);
  c.fillStyle = grad(c, -DISC, 0, DISC, 0, [[0, css(lit(ALLOY, -0.72))], [0.32, css(lit(ALLOY, -0.38))], [0.5, css(lit(ALLOY, -0.12))], [0.68, css(lit(ALLOY, -0.42))], [1, css(lit(ALLOY, -0.76))]]);
  c.fill(top.path);
  c.save();
  c.clip(top.path);
  // tôle larmée, écrasée par la perspective
  c.scale(1, TILT);
  const r = rng(31);
  for (let i = -17; i <= 17; i++)
    for (let k = -17; k <= 17; k++) {
      const x = i * 0.072 + (k % 2) * 0.036, y = k * 0.072;
      if (x * x + y * y > (DISC - 0.1) ** 2) continue;
      c.save();
      c.translate(x, y);
      c.rotate((i + k) % 2 ? 0.8 : -0.8);
      c.fillStyle = 'rgba(3,6,10,0.4)';
      c.fillRect(-0.021, -0.0125, 0.042, 0.014);
      c.fillStyle = `rgba(240,246,250,${0.1 + r() * 0.14})`;
      c.fillRect(-0.019, -0.002, 0.038, 0.009);
      c.restore();
    }
  glow(c, -0.05, 0.1, 0.95, 0xffe2b0, 0.42, 'lighter');
  c.strokeStyle = 'rgba(4,7,11,0.6)';
  c.lineWidth = 0.02;
  c.beginPath();
  c.arc(0, 0, DISC - 0.09, 0, 7);
  c.stroke();
  c.restore();
  inner(c, top, 'rgba(255,248,232,0.5)', 0, -0.004, 0.006);
  edge(c, top, 0.005, 0.5);
}
/** Cône de lumière d'une suspension d'atelier, hors champ. */
function drawBeam(c: Ctx): void {
  // beaucoup de cônes de plus en plus étroits : bord fondu. Peints assez fort puis atténués par l'alpha
  // du sprite, car des couches trop faibles se tramaient en 8 bits.
  const n = 26;
  for (let i = 0; i < n; i++) {
    const w = 1 - (i / n) ** 1.4 * 0.8;
    const s = shape([[-0.17 * w - 0.12, 2.3, 0], [0.17 * w - 0.12, 2.3, 0], [1.3 * w, 0, 0], [-1.3 * w, 0, 0]], 0);
    c.fillStyle = grad(c, 0, 2.3, 0, 0, [[0, 'rgba(255,232,190,0.085)'], [0.55, 'rgba(255,226,178,0.045)'], [1, 'rgba(255,220,170,0)']]);
    c.fill(s.path);
  }
}
const drawRivet = (c: Ctx): void => bolt(c, 0, 0, 0.02, 0xaab2b6);
const drawShadow = (c: Ctx): void => {
  c.scale(1, 0.14);
  glow(c, 0, 0, 0.5, 0x03060a, 0.9);
};
const drawPuff = (c: Ctx): void => {
  const r = rng(12);
  // une bouffée = une grappe de boules floues, plus crédible qu'un disque
  for (let i = 0; i < 16; i++) glow(c, (r() - 0.5) * 0.24, (r() - 0.5) * 0.2, 0.09 + r() * 0.09, 0xd9dedd, 0.3);
};

interface Puff {
  s: Sprite;
  vx: number;
  vy: number;
  age: number;
  life: number;
}

/** Aperçu animé du garage : moto et pilote sur un plateau, fond transparent. */
export class Showroom {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly stand = new Container();
  private readonly rider = new Container();
  private readonly rivets: Sprite[] = [];
  private readonly puffs: Puff[] = [];
  private readonly shadows: Sprite[] = [];
  /** textures propres au plateau, libérées dans destroy() */
  private readonly own: Texture[] = [];
  private rivetPpm = 1;
  private sprite!: BikeSprite;
  private observer: ResizeObserver | null = null;
  private readonly still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private dead = false;
  private ppm = 0;
  private version = 0;

  private t = 0;
  private tick = 0;
  private throttle = 0;
  private revT = 0;
  private pitch = 0;
  private pitchV = 0;
  private spin = 0;
  private readonly rear = new Spring(260, 9);
  private readonly front = new Spring(240, 8);
  private readonly lean = new Spring(60, 11);
  private rearA = 0;
  private frontA = 0;
  private parade = 0;

  private constructor(private readonly host: HTMLElement, private look: PlayerLook, private face: FaceSet | null) {}

  static async create(host: HTMLElement, look: PlayerLook, face: FaceSet | null): Promise<Showroom> {
    const s = new Showroom(host, look, face);
    await s.start();
    return s;
  }

  private async start(): Promise<void> {
    const { app, host } = this;
    await app.init({
      width: Math.max(1, host.clientWidth),
      height: Math.max(1, host.clientHeight),
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      preference: 'webgl',
    });
    // les clics et le défilement tactile restent à l'interface autour
    app.canvas.style.pointerEvents = 'none';
    app.canvas.style.display = 'block';
    this.ppm = this.wantedPpm();
    this.sprite = await BikeSprite.create(this.look, this.face, { ppm: this.ppm });

    const k = Math.min(360, this.ppm);
    const add = (to: Container, s: Sprite): Sprite => {
      to.addChild(s);
      this.own.push(s.texture);
      return s;
    };
    const plate = DISC * 1.16;
    add(this.stand, texture(-plate, -0.36, plate, 0.2, k, drawPlate));
    const rivet = texture(-0.03, -0.03, 0.03, 0.03, k, drawRivet);
    this.own.push(rivet.texture);
    this.rivetPpm = k;
    for (let i = 0; i < 28; i++) {
      const r = new Sprite(rivet.texture);
      r.anchor.copyFrom(rivet.anchor);
      this.rivets.push(r);
      this.stand.addChild(r);
    }
    for (let i = 0; i < 3; i++) this.shadows.push(add(this.stand, texture(-0.52, -0.08, 0.52, 0.08, 120, drawShadow)));
    const puff = texture(-0.3, -0.3, 0.3, 0.3, 160, drawPuff);
    this.own.push(puff.texture);
    const smoke = new Container();
    for (let i = 0; i < 18; i++) {
      const s = new Sprite(puff.texture);
      s.anchor.set(0.5);
      s.visible = false;
      smoke.addChild(s);
      this.puffs.push({ s, vx: 0, vy: 0, age: 1, life: 1 });
    }
    const beam = texture(-1.4, 0, 1.4, 2.3, 100, drawBeam);
    beam.blendMode = 'add';
    beam.alpha = 0.24;
    this.rider.addChild(this.sprite.view);
    this.world.addChild(this.stand, this.rider, smoke);
    add(this.world, beam);
    app.stage.addChild(this.world);
    host.append(app.canvas);
    this.resize();
    // quelques instants simulés avant la première image : les tissus sont déjà retombés
    for (let i = 0; i < 90; i++) this.frame(1 / 60);
    app.ticker.add(this.onTick);
    if (typeof ResizeObserver === 'function') {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(host);
    }
  }
  private readonly onTick = (): void => this.frame(Math.min(0.05, this.app.ticker.deltaMS / 1000));

  private scale(): number {
    return Math.min(this.host.clientWidth / FRAME.w, this.host.clientHeight / (FRAME.up + FRAME.down)) || 1;
  }
  /** Finesse des textures par paliers, pour ne pas tout redessiner à chaque pixel de fenêtre. */
  private wantedPpm(): number {
    const need = this.scale() * Math.min(2, window.devicePixelRatio || 1);
    return [160, 256, 384, 512].find((p) => p >= need * 0.95) ?? 640;
  }

  resize(): void {
    if (this.dead) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (w < 2 || h < 2) return;
    this.app.renderer.resize(w, h);
    const s = this.scale();
    this.world.scale.set(s, -s);
    this.world.position.set(w / 2, h / 2 + ((FRAME.up - FRAME.down) / 2) * s);
    if (this.wantedPpm() > this.ppm) void this.refine();
  }
  /** La vignette du salon est devenue un grand aperçu : on refait la moto plus fine. */
  private async refine(): Promise<void> {
    this.ppm = this.wantedPpm();
    const v = ++this.version;
    const next = await BikeSprite.create(this.look, this.face, { ppm: this.ppm });
    if (this.dead || v !== this.version) return next.destroy();
    const old = this.sprite;
    this.sprite = next;
    this.rider.addChild(next.view);
    old.destroy();
    this.frame(0);
  }

  async setLook(look: PlayerLook): Promise<void> {
    if (this.dead) return;
    const newFace = !this.face && look.face !== this.look.face;
    this.look = look;
    await this.apply((s) => s.setLook(look));
    if (newFace) this.parade = 2.6;
  }
  async setFace(face: FaceSet | null): Promise<void> {
    if (this.dead) return;
    const newFace = face?.neutral !== this.face?.neutral;
    this.face = face;
    await this.apply((s) => s.setFace(face));
    // le nouveau visage montre ses trois expressions
    if (newFace) this.parade = 2.6;
  }
  /** Un changement pendant refine() doit aussi atteindre la nouvelle moto, créée avec l'ancienne tenue. */
  private async apply(change: (s: BikeSprite) => Promise<void>): Promise<void> {
    const s = this.sprite;
    await change(s);
    if (!this.dead && this.sprite !== s) await change(this.sprite);
  }

  /** Coup de gaz : la moto se cabre, patine, retombe sur sa fourche. */
  rev(): void {
    if (this.revT < 0.15) this.revT = 0.62;
  }

  // ───────────────────────── animation ─────────────────────────
  private frame(dt: number): void {
    this.t += dt;
    this.tick++;
    const sub = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < sub; i++) this.physics(dt / sub);
    const yaw = this.still ? 0.12 : Math.sin(this.t * 0.42) * SWING;
    this.turn(yaw);

    const b = this.pose();
    this.parade = Math.max(0, this.parade - dt);
    const show = this.parade > 1.7 ? 'effort' : this.parade > 0.7 ? 'scream' : null;
    this.sprite.setMood(show ?? (this.pitch > 0.42 ? 'scream' : this.throttle > 0.4 || this.pitch > 0.1 ? 'effort' : 'neutral'));
    this.sprite.update(b, dt, this.tick);
    this.sprite.setYaw(yaw);
    this.smoke(dt);
  }

  private physics(h: number): void {
    if (h <= 0) return;
    this.revT = Math.max(0, this.revT - h);
    const on = this.revT > 0 ? 1 : 0;
    this.throttle += (on - this.throttle) * Math.min(1, h * (on ? 16 : 9));
    this.spin += (this.throttle * 46 - this.spin) * Math.min(1, h * (on ? 9 : 2.6));
    if (this.spin < 0.05) this.spin = 0;
    // cabrage autour de la roue arrière : le moteur pousse, le poids ramène
    const push = this.throttle * 15.5 * (1 - clamp(this.pitch / 0.95, 0, 1));
    if (this.pitch > 0 || push > 7) {
      this.pitchV += (push - 7.2 * Math.cos(this.pitch * 0.8)) * h;
      this.pitch += this.pitchV * h;
      if (this.pitch <= 0) {
        // retombée : la fourche encaisse, la moto rebondit un peu
        this.front.v += -this.pitchV * 0.62;
        this.rear.v += -this.pitchV * 0.16;
        this.pitch = 0;
        this.pitchV = this.pitchV < -1.1 ? -this.pitchV * 0.2 : 0;
      }
    }
    this.rear.step(0.012 + this.throttle * 0.05, h);
    this.front.step(-this.throttle * 0.02, h);
    this.lean.step(this.throttle * 0.42 + this.pitch * 0.3 + Math.sin(this.t * 0.8) * 0.035, h);
    this.rearA -= this.spin * h;
  }

  private pose(): BikeView {
    const cr = clamp(this.rear.x, -0.06, 0.18), cf = clamp(this.front.x, -0.06, 0.19);
    // l'assiette suit les deux suspensions, plus le cabrage
    const dx = GEO.front.x + FORK_DIR.x * cf - GEO.rear.x, dy = GEO.front.y + FORK_DIR.y * cf - GEO.rear.y - cr;
    const a = this.pitch - Math.atan2(dy, dx);
    const c = Math.cos(a), s = Math.sin(a);
    const rx = GEO.rear.x, ry = GEO.rear.y + cr;
    const rear: Pose = { x: GEO.rear.x, y: R, a: this.rearA };
    const chassis: Pose = { x: rear.x - (rx * c - ry * s), y: rear.y - (rx * s + ry * c), a };
    const f = toWorld(chassis, GEO.front.x + FORK_DIR.x * cf, GEO.front.y + FORK_DIR.y * cf);
    const pegs = toWorld(chassis, GEO.pegs.x, GEO.pegs.y);
    return {
      status: 'riding', chassis, rear, front: { x: f.x, y: f.y, a: this.frontA }, rider: { x: pegs.x, y: pegs.y, a: a + this.lean.x }, ragdoll: [],
      vx: 0, vy: 0, speed: 0, rearSpin: this.spin, throttle: this.throttle, brake: 0, lean: 0, rearGround: 'steel', frontGround: this.pitch > 0 ? null : 'steel',
      slip: this.spin * R, emote: 0, emoteT: 0, checkpoint: -1, faults: 0, finishTick: -1, solid: true, crashT: 0, airTicks: 0,
    };
  }

  /** Fausse rotation : la moto se raccourcit, glisse en perspective, et les rivets du plateau défilent. */
  private turn(yaw: number): void {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.rider.setFromMatrix(new Matrix(c, -s * TILT, 0, 1, 0, 0));
    const ry = DISC * TILT;
    this.rivets.forEach((r, i) => {
      const a = (i / this.rivets.length) * Math.PI * 2 - yaw;
      const x = Math.cos(a), y = Math.sin(a);
      const near = 1 - y * 0.08;
      r.position.set(x * (DISC - 0.045), y * (ry - 0.045 * TILT));
      r.scale.set(near / this.rivetPpm, (-near * 0.42) / this.rivetPpm);
    });
    // ombres de contact des deux roues et du moteur
    const [rear, front, middle] = this.shadows;
    const lift = clamp(this.pitch * 1.5, 0, 0.75);
    for (const [m, x, w, al] of [[rear, GEO.rear.x, 0.62, 0.95], [front, GEO.front.x, 0.62 + lift * 0.3, 0.95 - lift], [middle, 0, 1.35, 0.55 - lift * 0.3]] as const) {
      m.position.set(x * c, -x * s * TILT + 0.004);
      m.scale.x = w / 120;
      m.alpha = al;
    }
  }

  private smoke(dt: number): void {
    const hot = this.throttle > 0.3 && this.spin > 12;
    const back = Math.cos(Math.sin(this.t * 0.42) * SWING);
    for (const p of this.puffs) {
      if (p.age >= p.life) {
        // le nombre de bouffées suit le patinage, sans hasard coûteux
        if (!hot || Math.random() > dt * 9) {
          p.s.visible = false;
          continue;
        }
        p.age = 0;
        p.life = 0.7 + Math.random() * 0.6;
        p.vx = -0.9 - Math.random() * 1.1;
        p.vy = 0.25 + Math.random() * 0.5;
        p.s.visible = true;
        p.s.position.set((GEO.rear.x - 0.12) * back, 0.05 + Math.random() * 0.05);
        p.s.rotation = Math.random() * 6;
      }
      p.age += dt;
      const k = p.age / p.life;
      p.vx *= 1 - dt * 2.4;
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      p.s.rotation += dt * 0.8;
      p.s.alpha = 0.4 * Math.min(1, k * 6) * Math.max(0, 1 - k);
      p.s.scale.set((0.55 + k * 1.5) / 160);
    }
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.observer?.disconnect();
    this.app.ticker.remove(this.onTick);
    this.sprite.destroy();
    for (const x of this.own) x.destroy(true);
    this.app.destroy({ removeView: true }, { children: true });
  }
}

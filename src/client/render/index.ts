// La CSP du serveur interdit new Function(), dont PixiJS se sert par défaut : cette variante s'en passe.
import 'pixi.js/unsafe-eval';
import { Container, Rectangle, Texture, WebGLRenderer } from 'pixi.js';
import type { BikeView, DecorDef, LevelDef, MechView, Pose, SimEvent, WorldView } from '@shared/types';
import type { FaceSet, PlayerLook } from '@shared/cosmetics';
import { settings } from '../store';
import { BikeSprite } from './bike';
import type { Actor, Stage } from './world/actors';
import { Backdrop } from './world/backdrop';
import { Bank } from './world/bank';
import { Director, type Subject, type View } from './world/camera';
import { Panel, Quads, Scene } from './world/core';
import { buildDecor, decorArt } from './world/decor';
import { dress } from './world/dress';
import { Ground } from './world/ground';
import { Effects } from './world/effects';
import { buildGates, type Gates } from './world/gates';
import { MAX_BLOBS } from './world/glsl';
import { lamp, Lights, type Lamp } from './world/lights';
import { buildMechs } from './world/mechs';
import { Finishing, Overlay } from './world/overlay';
import { Particles } from './world/particles';
import { buildProps } from './world/props';
import { lerpBike, lerpMech, lerpPose, newBike } from './world/tween';
import { buildTerrain, type Terrain } from './world/terrain';
import { SKIN_LOOK, THEMES } from './world/theme';

export type Quality = 'low' | 'medium' | 'high';

interface Tier {
  /** plafond de densité de pixels */
  dpr: number;
  lights: number;
  dust: number;
  /** relief déduit des textures */
  detail: number;
}
const TIERS: Record<Quality, Tier> = {
  low: { dpr: 1, lights: 3, dust: 0.35, detail: 0 },
  medium: { dpr: 1.5, lights: 5, dust: 0.7, detail: 1 },
  high: { dpr: 2, lights: 8, dust: 1, detail: 1 },
};
const ORDER: Quality[] = ['low', 'medium', 'high'];

/** Tout ce qui appartient au niveau chargé, libéré d'un bloc au suivant. */
interface Loaded {
  level: LevelDef;
  bank: Bank;
  scene: Scene;
  stage: Stage;
  terrain: Terrain;
  backdrop: Backdrop;
  overlay: Overlay;
  finishing: Finishing;
  gates: Gates;
  actors: Actor[];
  pool: Panel;
  quads: Quads[];
  world: Container;
  root: Container;
  bikesLayer: Container;
  bikes: BikeSprite[];
  /** file de chaque moto, k = 1 quand elles roulent côte à côte (elles se traversent alors) */
  lanes: { lane: Container; k: number }[];
  heads: { front: Lamp; rear: Lamp }[];
  views: { bikes: BikeView[]; mechs: MechView[]; props: Pose[] };
  subjects: Subject[];
}

export class GameRenderer {
  private readonly renderer: WebGLRenderer;
  private readonly director = new Director();
  private readonly effects = new Effects();
  private readonly target: Texture;
  private readonly frameRect = new Rectangle(0, 0, 1, 1);
  private readonly observer: ResizeObserver;
  private L: Loaded | null = null;
  private quality: Quality;
  private scaleK = 1;
  private follow: number[] = [0];
  private local: number[] = [];
  private splitMode: 'auto' | 'never' = 'auto';
  private time = 0;
  private loading = 0;
  private dead = false;

  private ghost: BikeSprite | null = null;
  private ghostTask: Promise<void> = Promise.resolve();
  private ghostPrev: BikeView | null = null;
  private ghostCur: BikeView | null = null;
  private readonly ghostView = newBike();

  // mesures lissées pour stats() et autoQuality()
  private msAvg = 8;
  private dtAvg = 1 / 60;
  private slow = 0;
  private fast = 0;

  private constructor(private readonly host: HTMLElement, renderer: WebGLRenderer, quality: Quality) {
    this.renderer = renderer;
    this.quality = quality;
    // une texture « fenêtre » sur le canevas : chaque vue se dessine dans son cadre, sans masque ni tampon intermédiaire
    this.target = new Texture({ source: renderer.view.texture.source, frame: this.frameRect, dynamic: true });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
  }

  static async create(host: HTMLElement, opts: { quality?: Quality } = {}): Promise<GameRenderer> {
    const quality = opts.quality ?? 'high';
    const r = new WebGLRenderer();
    await r.init({
      width: Math.max(1, host.clientWidth),
      height: Math.max(1, host.clientHeight),
      antialias: quality !== 'low',
      autoDensity: true,
      resolution: Math.min(devicePixelRatio || 1, TIERS[quality].dpr),
      backgroundColor: 0x0b1216,
      powerPreference: 'high-performance',
      eventMode: 'none',
    });
    r.canvas.style.display = 'block';
    host.append(r.canvas);
    const g = new GameRenderer(host, r, quality);
    g.resize();
    return g;
  }

  // ───────────────────────── chargement ─────────────────────────
  async setLevel(level: LevelDef, looks: PlayerLook[], faces: (FaceSet | null)[]): Promise<void> {
    const ticket = ++this.loading;
    const ground = new Ground(level.solids);
    const decor = [...level.decor, ...dress(level, ground)];
    const bank = await Bank.create();
    const fonts = typeof document !== 'undefined' && document.fonts ? Promise.allSettled(['900 64px "Big Shoulders Stencil"', '700 32px "Sofia Sans Semi Condensed"'].map((f) => document.fonts.load(f, 'AÉa'))) : null;
    const [bikes] = await Promise.all([Promise.all(looks.map((l, i) => BikeSprite.create(l, faces[i] ?? null))), bank.load(assetsOf(level, decor)), fonts]);
    if (ticket !== this.loading || this.dead) {
      // un autre niveau a été demandé entre-temps : on rend tout ce qu'on vient de préparer
      for (const b of bikes) b.destroy();
      bank.destroy();
      return;
    }
    this.unload();
    this.L = this.build(level, ground, decor, looks, bikes, bank);
    this.director.reset();
    this.applyQuality();
  }

  private build(level: LevelDef, ground: Ground, decor: DecorDef[], looks: PlayerLook[], bikes: BikeSprite[], bank: Bank): Loaded {
    const theme = THEMES[level.world];
    const scene = new Scene(bank.noise);
    scene.setTheme(theme);
    const world = new Container({ isRenderGroup: true });
    const layer = () => world.addChild(new Container());
    const solids = layer();
    const poolLayer = layer();
    const cards = layer();
    const lines = new Quads(scene, bank.fx, 1400, true);
    const dustQ = new Quads(scene, bank.fx, 1100, false);
    const glows = new Quads(scene, bank.fx, 700, false);
    world.addChild(lines.mesh, dustQ.mesh, glows.mesh);
    const bikesLayer = layer();
    const over = new Quads(scene, bank.fx, 160, false);
    world.addChild(over.mesh);
    const jets = layer();
    const front = layer();
    const frontQ = new Quads(scene, bank.fx, 900, false);
    world.addChild(frontQ.mesh);

    const lights = new Lights();
    const terrain = buildTerrain(level, ground, scene, bank, solids, front);
    const stage: Stage = {
      level, theme, scene, bank, lights, solids, cards, jets, lines, glows, over,
      ground,
      dust: new Particles(1000, bank),
      front: new Particles(800, bank),
      cur: { tick: 0, countdown: 0, bikes: [], mechs: [], props: [], signals: {}, teamCheckpoint: -1, over: false },
      time: 0, dt: 0, tick: 0, x0: 0, x1: 0, y0: 0, y1: 0, flashes: true,
    };
    const views: Loaded['views'] = {
      bikes: looks.map(() => newBike()),
      mechs: level.mechs.map((m) => ({
        pose: { x: 'x' in m ? m.x : m.kind === 'mover' ? m.path[0][0] : m.kind === 'balance' ? m.a[0] : 0, y: 'y' in m ? m.y : m.kind === 'mover' ? m.path[0][1] : m.kind === 'balance' ? m.a[1] : 0, a: m.kind === 'rotor' ? m.from : 0 },
        value: 0,
      })),
      props: level.props.map((p) => ({ x: p.x, y: p.y, a: p.angle ?? 0 })),
    };
    const actors: Actor[] = [...buildDecor(decor, stage), ...buildMechs(level, stage, views.mechs), ...buildProps(level.props, stage, views.props)];
    const gates = buildGates(level, stage, looks.length);

    // fond des trous : mer, acier ou nuages, juste au-dessus de l'altitude mortelle
    const y = level.killY + 0.3;
    const { x0, x1 } = level.bounds;
    const far = level.world === 'foundry' ? 18 : 28;
    const pool = new Panel(scene, 'pool', [x0 - 70, y, -3, x1 + 70, y, -3, x1 + 70, y, far, x0 - 70, y, far], [0, 0, 0, 0, 0, 0, 0, 0], [level.world === 'docks' ? 0 : level.world === 'foundry' ? 1 : 2, far, y, 0]);
    poolLayer.addChild(pool.mesh);

    const backdrop = new Backdrop(scene, bank, level, theme);
    const overlay = new Overlay(scene, bank, level, theme, looks.map((l) => l.name));
    const root = new Container();
    root.addChild(backdrop.view, world, overlay.view);
    const lanes = bikes.map((b) => {
      const lane = new Container();
      lane.addChild(b.view);
      bikesLayer.addChild(lane);
      return { lane, k: 1 };
    });
    const heads = bikes.map(() => ({
      front: lights.add(lamp({ x: 0, y: 0, z: -0.35, r: 15, col: [1, 0.93, 0.76], i: 1.25, halo: 0.5, spot: true, cos: 0.8, beam: 6.5, on: 0 })),
      rear: lights.add(lamp({ x: 0, y: 0, z: 0, r: 2.2, col: [1, 0.16, 0.1], i: 0.28, halo: 0.4, on: 0 })),
    }));
    return {
      level, bank, scene, stage, terrain, backdrop, overlay, gates, actors, pool, world, root, bikesLayer, bikes, lanes, heads, views,
      finishing: new Finishing(scene, bank, theme),
      quads: [lines, dustQ, glows, over, frontQ],
      subjects: looks.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, up: 0 })),
    };
  }

  private unload(): void {
    const L = this.L;
    if (!L) return;
    this.L = null;
    this.ghost?.view.removeFromParent();
    for (const a of L.actors) a.destroy();
    for (const c of L.gates.checkpoints) c.destroy();
    L.gates.finish.destroy();
    for (const r of L.terrain.rigs) r.destroy();
    for (const g of L.terrain.ghosts) g.rig.destroy();
    for (const q of L.quads) q.destroy();
    L.pool.destroy();
    L.backdrop.destroy();
    L.overlay.destroy();
    L.finishing.destroy();
    for (const b of L.bikes) b.destroy();
    L.root.destroy({ children: true });
    L.bank.destroy();
  }

  setFace(player: number, face: FaceSet | null): void {
    void this.L?.bikes[player]?.setFace(face);
  }
  /** follow : joueurs suivis ; local (facultatif) : joueurs de cet appareil, dont on n'affiche pas le pseudo */
  setView(v: { follow: number[]; split: 'auto' | 'never'; local?: number[] }): void {
    const same = v.follow.length === this.follow.length && v.follow.every((x, i) => x === this.follow[i]);
    this.follow = v.follow.length ? [...v.follow] : [0];
    this.splitMode = v.split;
    this.local = v.local ? [...v.local] : [];
    if (!same) this.director.reset();
  }
  setGhost(look: PlayerLook | null): void {
    // les demandes se suivent dans l'ordre : pas de fantôme orphelin si on en change vite
    this.ghostTask = this.ghostTask.then(async () => {
      this.ghost?.destroy();
      this.ghost = null;
      if (!look || this.dead) return;
      const g = await BikeSprite.create(look, null);
      if (this.dead) return g.destroy();
      g.setGhost(true);
      this.ghost = g;
    });
  }
  updateGhost(prev: BikeView | null, cur: BikeView | null): void {
    this.ghostPrev = prev;
    this.ghostCur = cur;
  }

  // ───────────────────────── image ─────────────────────────
  frame(prev: WorldView, cur: WorldView, alpha: number, dt: number): void {
    const L = this.L;
    if (!L || this.dead) return;
    const t0 = performance.now();
    dt = Math.max(0, Math.min(0.1, dt));
    this.time += dt;
    this.dtAvg += (dt - this.dtAvg) * 0.05;
    const { stage: s, views, subjects } = L;
    const tier = TIERS[this.quality];
    const W = this.renderer.screen.width;
    const H = this.renderer.screen.height;

    // 1. interpolation entre les deux derniers états de la simulation
    const n = Math.min(views.bikes.length, cur.bikes.length);
    for (let i = 0; i < n; i++) {
      const b = views.bikes[i];
      lerpBike(b, prev.bikes[i] ?? cur.bikes[i], cur.bikes[i], alpha);
      const q = subjects[i];
      const crashed = b.status === 'crashed' && b.ragdoll.length > 0;
      q.x = crashed ? b.ragdoll[0].x : b.chassis.x;
      q.y = crashed ? b.ragdoll[0].y : b.chassis.y;
      q.vx = b.vx;
      q.vy = b.vy;
      const g = s.ground.below(b.chassis.x, b.chassis.y);
      q.up = b.airTicks > 6 && Number.isFinite(g) ? b.chassis.y - g : 0;
    }
    for (let i = 0; i < views.mechs.length; i++) {
      if (cur.mechs[i]) lerpMech(views.mechs[i], prev.mechs[i] ?? cur.mechs[i], cur.mechs[i], alpha);
    }
    for (let i = 0; i < views.props.length; i++) if (cur.props[i]) lerpPose(views.props[i], prev.props[i] ?? cur.props[i], cur.props[i], alpha);

    // 2. caméra
    const shake = settings.value.shake;
    this.director.update(subjects, this.follow, this.splitMode, W, H, L.level.bounds, dt, shake);
    const d = this.director;
    s.x0 = s.y0 = Infinity;
    s.x1 = s.y1 = -Infinity;
    for (let k = 0; k < d.count; k++) {
      const v = d.views[k];
      const hw = v.sw / v.ppm / 2;
      const hh = v.sh / v.ppm / 2;
      s.x0 = Math.min(s.x0, v.x - hw - 1.6);
      s.x1 = Math.max(s.x1, v.x + hw + 1.6);
      s.y0 = Math.min(s.y0, v.y - hh - 2);
      s.y1 = Math.max(s.y1, v.y + hh + 2);
    }

    // 3. monde animé
    s.cur = cur;
    s.time = this.time;
    s.dt = dt;
    s.tick = prev.tick + (cur.tick - prev.tick) * alpha;
    s.flashes = shake;
    for (const q of L.quads) q.begin();
    for (const r of L.terrain.rigs) r.cull(s.x0, s.x1, s.y0, s.y1);
    for (const a of L.actors) a.update(s);
    for (const c of L.gates.checkpoints) c.update(s);
    L.gates.finish.update(s);
    this.moveBikes(L, dt, cur.tick);
    this.fadeGhosts(L, dt);
    this.effects.weather(s, d);
    const wind = L.level.weather === 'storm' ? -2.4 : L.level.weather === 'rain' ? -0.8 : 0.25;
    s.dust.update(dt, s.ground, wind);
    s.front.update(dt, s.ground, wind * 0.4);
    s.dust.draw(L.quads[1], s.x0, s.x1, s.y0, s.y1);
    s.front.draw(L.quads[4], s.x0, s.x1, s.y0, s.y1);
    s.lights.halos(s.glows, L.bank, s.x0, s.x1, s.y0, s.y1, this.time);
    for (const q of L.quads) q.end();
    this.shadows(L);

    // 4. dessin : une passe par vue dans son cadre, puis la finition sur l'écran entier
    const u = L.scene.u;
    const w = L.level.weather;
    u.uMisc[1] = w === 'storm' ? 1 : w === 'rain' ? 0.85 : 0;
    u.uMisc[2] = this.effects.flash * 0.8;
    u.uMisc[3] = tier.detail;
    for (let k = 0; k < d.count; k++) this.renderView(L, d.views[k], k, tier);
    L.finishing.update(W, H, d.split, this.effects.flash, this.quality !== 'low');
    this.renderer.render({ container: L.finishing.view, clear: false });
    this.msAvg += (performance.now() - t0 - this.msAvg) * 0.06;
  }

  private renderView(L: Loaded, v: View, k: number, tier: Tier): void {
    const u = L.scene.u;
    const h = v.sh / v.ppm;
    // point de fuite au-dessus du cadre : le dessus des plateformes reste visible partout
    u.uEye[0] = v.ex;
    u.uEye[1] = v.y + h * 0.62 + 1;
    u.uEye[2] = h * 1.9;
    u.uEye[3] = this.time % 3600;
    L.stage.lights.select(L.scene, v.x, v.y, v.sw / v.ppm / 2, h / 2, tier.lights, this.time);
    L.scene.flush();
    L.world.scale.set(v.ppm, -v.ppm);
    L.world.position.set(v.sw / 2 - v.x * v.ppm, v.sh / 2 + v.y * v.ppm);
    L.backdrop.update(v, this.time, this.effects.flash, this.quality);
    L.pool.u[3] = v.y + (v.sh / 2 - L.backdrop.shore) / v.ppm;
    const d = this.director;
    const viewers = d.count === 2 ? [d.who[k]] : this.follow;
    L.overlay.update(v, L.views.bikes, viewers, this.local, this.time, k === 0 ? L.stage.dt : 0, this.quality, d.count === 2 ? Math.max(0, Math.min(1, d.split * 2 - 0.6)) : 1);
    const f = this.target.frame;
    f.x = v.sx;
    f.y = v.sy;
    f.width = v.sw;
    f.height = v.sh;
    this.renderer.render({ container: L.root, target: this.target, clear: k === 0 });
    // le filtre du fantôme fait oublier à Pixi le canevas de cette texture : sans lui, plus de redimensionnement
    this.target.source.resource ??= this.renderer.canvas;
  }

  private moveBikes(L: Loaded, dt: number, tick: number): void {
    const { views, bikes, heads, lanes, stage: s } = L;
    // Au départ et après une réapparition, les motos se traversent : deux files, l'une devant l'autre,
    // pour qu'aucun pilote ne soit caché. Dès qu'elles sont solides, elles partagent la même trajectoire.
    const near = bikes.length === 2 && Math.abs(views.bikes[0].chassis.x - views.bikes[1].chassis.x) < 4 && !(views.bikes[0].solid && views.bikes[1].solid);
    const front = this.local.length === 1 ? this.local[0] : 0;
    for (let i = 0; i < bikes.length; i++) {
      const b = views.bikes[i];
      const l = lanes[i];
      l.k += ((near ? 1 : 0) - l.k) * Math.min(1, dt * 3.5);
      const side = i === front ? 1 : -1;
      l.lane.position.set(side * 0.34 * l.k, -side * 0.17 * l.k);
      if (i === front && l.lane.parent && l.lane.parent.children[l.lane.parent.children.length - 1] !== l.lane) l.lane.parent.addChild(l.lane);
      bikes[i].update(b, dt, tick);
      this.effects.bike(s, b, i, bikes[i].lightAnchors().exhaust);
      const { front: beam, rear } = heads[i];
      const at = bikes[i].lightAnchors();
      beam.x = at.head.x + l.lane.x;
      beam.y = at.head.y + l.lane.y;
      beam.dx = Math.cos(at.head.a);
      beam.dy = Math.sin(at.head.a);
      rear.x = at.tail.x + l.lane.x;
      rear.y = at.tail.y + l.lane.y;
      // après une chute, le phare grésille puis lâche
      const down = b.status === 'crashed';
      beam.on = down ? (b.crashT < 70 && Math.sin(this.time * 57) > -0.2 ? 0.7 : 0) : 1;
      rear.on = down ? 0.3 : 0.45 + 0.55 * b.brake;
    }
    const g = this.ghost;
    if (!g) return;
    if (g.view.parent !== L.bikesLayer) L.bikesLayer.addChildAt(g.view, 0);
    const on = this.ghostCur !== null;
    g.view.visible = on;
    if (on) {
      lerpBike(this.ghostView, this.ghostPrev ?? this.ghostCur!, this.ghostCur!, 1);
      g.update(this.ghostView, dt, tick);
    }
  }

  /** les solides fantômes du premier plan s'effacent devant une moto suivie */
  private fadeGhosts(L: Loaded, dt: number): void {
    const { stage: s } = L;
    for (const g of L.terrain.ghosts) {
      let want = g.rest;
      for (const b of L.views.bikes) if (b.chassis.x > g.x0 - 1.6 && b.chassis.x < g.x1 + 1.6 && b.chassis.y > g.y0 - 1.5 && b.chassis.y < g.y1 + 2) want = 0.28;
      g.alpha += (want - g.alpha) * Math.min(1, dt * 8);
      g.rig.alpha = g.alpha;
      g.rig.cull(s.x0, s.x1, s.y0, s.y1);
    }
  }

  /** ombres portées : les motos d'abord, puis les objets les plus proches des caméras */
  private shadows(L: Loaded): void {
    const { uBlob, uBlobS } = L.scene.u;
    uBlob.fill(0);
    let k = 0;
    const put = (x: number, y: number, half: number, a: number, slope: number, depth: number) => {
      if (k >= MAX_BLOBS) return;
      uBlob[k * 4] = x;
      uBlob[k * 4 + 1] = y;
      uBlob[k * 4 + 2] = half;
      uBlob[k * 4 + 3] = a;
      uBlobS[k * 4] = slope;
      uBlobS[k * 4 + 1] = depth;
      k++;
    };
    for (const b of L.views.bikes) {
      const dx = b.front.x - b.rear.x;
      const flat = Math.abs(dx) > 0.6;
      const slope = flat ? Math.max(-1.4, Math.min(1.4, (b.front.y - b.rear.y) / dx)) : 0;
      put((b.front.x + b.rear.x) / 2, (flat ? (b.front.y + b.rear.y) / 2 : Math.min(b.front.y, b.rear.y)) - 0.33, flat ? 0.62 + Math.abs(dx) * 0.34 : 0.75, 0.82, slope, 0.36);
    }
    const { props } = L.level;
    for (let i = 0; i < props.length && k < MAX_BLOBS; i++) {
      const p = L.views.props[i];
      if (p.x < L.stage.x0 - 1 || p.x > L.stage.x1 + 1) continue;
      const w = props[i].w;
      put(p.x, p.y - (props[i].h ?? w) / 2, w * 0.6, 0.6, 0, 0.8);
    }
  }

  onEvents(events: SimEvent[], cur: WorldView): void {
    const L = this.L;
    if (L && events.length) this.effects.events(events, L.stage, this.director, L.gates, cur, this.follow);
  }

  // ───────────────────────── réglages ─────────────────────────
  /** vrai une seule fois après un éclair : l'écran de jeu fait alors gronder le tonnerre */
  takeThunder(): boolean {
    const t = this.effects.thunder;
    this.effects.thunder = false;
    return t;
  }
  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.scaleK = 1;
    this.applyQuality();
  }
  private applyQuality(): void {
    const s = this.L?.stage;
    if (s) s.dust.density = s.front.density = TIERS[this.quality].dust;
    this.resize();
  }
  /**
   * Qualité automatique : à appeler une fois par seconde environ avec la durée moyenne d'une image (ms).
   * Réduit d'abord la résolution, puis le niveau d'effets ; remonte seulement après une longue période fluide.
   * Applique le changement et renvoie la qualité en vigueur.
   */
  autoQuality(ms: number): Quality {
    const i = ORDER.indexOf(this.quality);
    this.slow = ms > 21 ? this.slow + 1 : 0;
    this.fast = ms < 17.4 && this.msAvg < 7 ? this.fast + 1 : 0;
    if (this.slow >= 2) {
      this.slow = 0;
      if (this.scaleK > 0.75) {
        this.scaleK -= 0.15;
        this.resize();
      } else if (i > 0) this.setQuality(ORDER[i - 1]);
    } else if (this.fast >= 12) {
      this.fast = 0;
      if (this.scaleK < 1) {
        this.scaleK = Math.min(1, this.scaleK + 0.15);
        this.resize();
      } else if (i < 2) this.setQuality(ORDER[i + 1]);
    }
    return this.quality;
  }
  /** ms = temps processeur d'une image ; drawCalls = maillages visibles, estimation du nombre d'appels */
  stats(): { fps: number; ms: number; drawCalls: number; quality: Quality; resolution: number } {
    let n = 0;
    const visit = (c: Container) => {
      if (!c.visible) return;
      if ('geometry' in c) n++;
      for (const k of c.children) visit(k as Container);
    };
    if (this.L) visit(this.L.root);
    return { fps: 1 / Math.max(1e-4, this.dtAvg), ms: this.msAvg, drawCalls: n * this.director.count, quality: this.quality, resolution: this.renderer.resolution };
  }

  /** monde → pixels CSS dans l'hôte, vu par la caméra qui suit ce joueur */
  project(x: number, y: number, player: number): { x: number; y: number; visible: boolean } {
    const d = this.director;
    const v = d.views[d.count === 2 && d.who[1] === player ? 1 : 0];
    const px = v.sw / 2 + (x - v.x) * v.ppm;
    const py = v.sh / 2 - (y - v.y) * v.ppm;
    return { x: v.sx + px, y: v.sy + py, visible: px >= 0 && px <= v.sw && py >= 0 && py <= v.sh };
  }
  resize(): void {
    if (this.dead) return;
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    const res = Math.max(0.5, Math.min(devicePixelRatio || 1, TIERS[this.quality].dpr) * this.scaleK);
    const { screen, resolution } = this.renderer;
    if (screen.width !== w || screen.height !== h || resolution !== res) this.renderer.resize(w, h, res);
  }
  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.loading++;
    this.observer.disconnect();
    this.unload();
    this.ghost?.destroy();
    this.ghost = null;
    this.target.destroy(false);
    this.renderer.destroy({ removeView: true });
  }
}

/** images utiles au niveau : on ne télécharge que ce qui se verra */
function assetsOf(level: LevelDef, decor: DecorDef[]): Set<string> {
  const w = level.world;
  const out = new Set([`bg/${w}-sky`, `bg/${w}-far`, `bg/${w}-mid`, `bg/${w}-near`, 'tex/steel', 'tex/beam', 'tex/hazard', 'tex/concrete', 'tex/wood', 'tex/tire', 'tex/grate', 'obj/tyre', 'obj/roller']);
  if (w === 'foundry') out.add('tex/brick').add('obj/furnace');
  for (const s of level.solids) {
    out.add(`tex/${SKIN_LOOK[s.skin].tex}`);
    if (s.skin === 'spool') out.add('obj/spool');
  }
  for (const m of level.mechs) {
    if ('skin' in m && m.skin) out.add(`tex/${SKIN_LOOK[m.skin].tex}`);
    if (m.kind === 'dyno') out.add('obj/generator');
    if (m.kind === 'pendulum') out.add('obj/ball');
  }
  for (const p of level.props) out.add(`obj/${p.kind}`);
  for (const d of decor) {
    out.add(`obj/${decorArt(d.kind)}`);
    if (d.kind === 'containers') out.add('tex/container');
    if (d.kind === 'puddle') out.add('tex/wet');
  }
  return out;
}

import { Buffer, BufferUsage, Geometry, GlProgram, Mesh, Shader, State, UniformGroup, type Container, type Texture } from 'pixi.js';
import { FX_FRAG, FX_VERT, JET_FRAG, JET_VERT, MAX_BLOBS, MAX_LIGHTS, POOL_FRAG, POOL_VERT, SOLID_FRAG, SOLID_VERT } from './glsl';
import type { Theme } from './theme';

/** Uniformes communs à tout le monde : caméra, ambiance, lampes, ombres. Renvoyés au GPU une fois par vue. */
export interface SceneU {
  uEye: Float32Array;
  uAmbTop: Float32Array;
  uAmbBot: Float32Array;
  uKeyDir: Float32Array;
  uKeyCol: Float32Array;
  uFog: Float32Array;
  uSky: Float32Array;
  uMisc: Float32Array;
  uLP: Float32Array;
  uLC: Float32Array;
  uLD: Float32Array;
  uBlob: Float32Array;
  uBlobS: Float32Array;
}
const v4 = (a = 0, b = 0, c = 0, d = 0) => ({ value: new Float32Array([a, b, c, d]), type: 'vec4<f32>' as const });
const arr4 = (n: number) => ({ value: new Float32Array(n * 4), type: 'vec4<f32>' as const, size: n });

export class Scene {
  readonly group = new UniformGroup(
    {
      uEye: v4(0, 10, 22, 0),
      uAmbTop: v4(),
      uAmbBot: v4(),
      uKeyDir: v4(),
      uKeyCol: v4(),
      uFog: v4(),
      uSky: v4(),
      uMisc: v4(0, 0, 0, 1),
      uLP: arr4(MAX_LIGHTS),
      uLC: arr4(MAX_LIGHTS),
      uLD: arr4(MAX_LIGHTS),
      uBlob: arr4(MAX_BLOBS),
      uBlobS: arr4(MAX_BLOBS),
    },
    { isStatic: true },
  );
  readonly u = this.group.uniforms as unknown as SceneU;
  private readonly solid = GlProgram.from({ name: 'mc-solid', vertex: SOLID_VERT, fragment: SOLID_FRAG, preferredFragmentPrecision: 'highp' });
  private readonly fxp = GlProgram.from({ name: 'mc-fx', vertex: FX_VERT, fragment: FX_FRAG, preferredFragmentPrecision: 'mediump' });
  private readonly jetp = GlProgram.from({ name: 'mc-jet', vertex: JET_VERT, fragment: JET_FRAG, preferredFragmentPrecision: 'highp' });
  private readonly poolp = GlProgram.from({ name: 'mc-pool', vertex: POOL_VERT, fragment: POOL_FRAG, preferredFragmentPrecision: 'highp' });

  constructor(readonly noise: Texture) {}

  setTheme(t: Theme): void {
    const u = this.u;
    u.uAmbTop.set(t.ambTop);
    u.uAmbBot.set(t.ambBot);
    u.uKeyDir.set(t.keyDir);
    u.uKeyCol.set(t.keyCol);
    u.uFog.set([...t.fog, t.fogAmount]);
    u.uSky.set(t.sky);
  }
  /** à appeler après avoir modifié u, avant chaque rendu d'une vue */
  flush(): void {
    this.group.update();
  }

  solidShader(tex: Texture, own: UniformGroup): Shader {
    return new Shader({ glProgram: this.solid, resources: { uScene: this.group, uOwn: own, uTex: tex.source, uNoise: this.noise.source } });
  }
  fxShader(tex: Texture): Shader {
    return new Shader({ glProgram: this.fxp, resources: { uScene: this.group, uTex: tex.source } });
  }
  jetShader(own: UniformGroup): Shader {
    return new Shader({ glProgram: this.jetp, resources: { uScene: this.group, uOwn: own, uNoise: this.noise.source } });
  }
  poolShader(own: UniformGroup): Shader {
    return new Shader({ glProgram: this.poolp, resources: { uScene: this.group, uOwn: own, uNoise: this.noise.source } });
  }
}

/** Genres de sommet, voir SOLID_FRAG. */
export const FRONT = 0;
export const SIDE = 1;
export const LIP = 2;
export const CARD = 3;
export const LIT = 4;
export const ROUND = 5;
export const SCREEN = 6;

const FLOATS = 12;
/** Accumulateur de sommets. Une géométrie par matière et par tronçon de niveau, construite une seule fois. */
export class Geo {
  private f = new Float32Array(FLOATS * 256);
  private c = new Uint32Array(this.f.buffer);
  private n = 0;
  readonly idx: number[] = [];
  x0 = Infinity;
  x1 = -Infinity;
  y0 = Infinity;
  y1 = -Infinity;

  get empty(): boolean {
    return this.idx.length === 0;
  }
  /** color = 0xRRGGBB, glow = part de lumière propre (uGlow) reçue par ce sommet */
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, color: number, down: number, ao: number, kind: number, glow = 0): number {
    let o = this.n * FLOATS;
    if (o + FLOATS > this.f.length) {
      const g = new Float32Array(this.f.length * 2);
      g.set(this.f);
      this.f = g;
      this.c = new Uint32Array(g.buffer);
    }
    const f = this.f;
    f[o++] = x;
    f[o++] = y;
    f[o++] = z;
    f[o++] = nx;
    f[o++] = ny;
    f[o++] = nz;
    f[o++] = u;
    f[o++] = w;
    this.c[o++] = (((glow * 255) << 24) | ((color & 255) << 16) | (color & 0xff00) | ((color >> 16) & 255)) >>> 0;
    f[o++] = down;
    f[o++] = ao;
    f[o] = kind;
    if (x < this.x0) this.x0 = x;
    if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y;
    if (y > this.y1) this.y1 = y;
    return this.n++;
  }
  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }
  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /**
   * Pavé dans un repère local (u le long, v en travers vers le haut) : c'est la brique de base des machines.
   * Les faces arrière sont omises : on ne les voit jamais.
   */
  box(f: Frame, u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, color: number, m: number, o: { ao?: number; down?: number; kind?: number; glow?: number; noFront?: boolean; uv?: [number, number] } = {}): void {
    const ao = o.ao ?? 1;
    const g = o.glow ?? 0;
    const kf = o.kind ?? FRONT;
    const ks = o.kind ?? SIDE;
    const du = o.uv?.[0] ?? 0;
    const dv = o.uv?.[1] ?? 0;
    const P = (u: number, v: number, z: number, nu: number, nv: number, nz: number, s: number, t: number, down: number, k: number) =>
      this.v(f.x + u * f.c - v * f.s, f.y + u * f.s + v * f.c, z, nu * f.c - nv * f.s, nu * f.s + nv * f.c, nz, s / m + du, t / m + dv, color, down, ao, k, g);
    const down = o.down ?? 0;
    if (!o.noFront) this.quad(P(u0, v1, z0, 0, 0, -1, u0, -v1, down, kf), P(u1, v1, z0, 0, 0, -1, u1, -v1, down, kf), P(u1, v0, z0, 0, 0, -1, u1, -v0, down + v1 - v0, kf), P(u0, v0, z0, 0, 0, -1, u0, -v0, down + v1 - v0, kf));
    this.quad(P(u0, v1, z0, 0, 1, 0, u0, z0, 0, ks), P(u1, v1, z0, 0, 1, 0, u1, z0, 0, ks), P(u1, v1, z1, 0, 1, 0, u1, z1, 0, ks), P(u0, v1, z1, 0, 1, 0, u0, z1, 0, ks));
    this.quad(P(u0, v0, z0, 0, -1, 0, u0, z0, 0, ks), P(u1, v0, z0, 0, -1, 0, u1, z0, 0, ks), P(u1, v0, z1, 0, -1, 0, u1, z1, 0, ks), P(u0, v0, z1, 0, -1, 0, u0, z1, 0, ks));
    this.quad(P(u0, v0, z0, -1, 0, 0, z0, -v0, 0, ks), P(u0, v1, z0, -1, 0, 0, z0, -v1, 0, ks), P(u0, v1, z1, -1, 0, 0, z1, -v1, 0, ks), P(u0, v0, z1, -1, 0, 0, z1, -v0, 0, ks));
    this.quad(P(u1, v0, z0, 1, 0, 0, z0, -v0, 0, ks), P(u1, v1, z0, 1, 0, 0, z0, -v1, 0, ks), P(u1, v1, z1, 1, 0, 0, z1, -v1, 0, ks), P(u1, v0, z1, 1, 0, 0, z1, -v0, 0, ks));
  }

  /** Cylindre dont l'axe suit u (tuyaux, traverses). */
  tube(f: Frame, u0: number, u1: number, v: number, z: number, r: number, color: number, m: number, seg = 10, ao = 1, down0 = 0, down1 = 0): void {
    for (let k = 0; k < seg; k++) {
      const row: number[] = [];
      for (const j of [k, k + 1]) {
        const a = (j / seg) * Math.PI * 2;
        const nv = Math.cos(a);
        const nz = Math.sin(a);
        for (const u of j === k ? [u0, u1] : [u1, u0])
          row.push(this.v(f.x + u * f.c - (v + nv * r) * f.s, f.y + u * f.s + (v + nv * r) * f.c, z + nz * r, -nv * f.s, nv * f.c, nz, u / m, (a * r) / m, color, u === u0 ? down0 : down1, ao, ROUND));
      }
      this.quad(row[0], row[1], row[2], row[3]);
    }
  }

  /** Disque vu de face, éventuellement percé (r0), à la profondeur z. */
  disc(cx: number, cy: number, z: number, r0: number, r1: number, color: number, m: number, o: { seg?: number; kind?: number; glow?: number; ao?: number; bevel?: number } = {}): void {
    const seg = o.seg ?? 24;
    const kind = o.kind ?? FRONT;
    const b = o.bevel ?? 0;
    let pi = -1;
    let po = -1;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const i = this.v(cx + c * r0, cy + s * r0, z, -c * b, -s * b, -1, (c * r0) / m, (-s * r0) / m, color, 0, o.ao ?? 1, kind, o.glow ?? 0);
      const e = this.v(cx + c * r1, cy + s * r1, z, c * b, s * b, -1, (c * r1) / m, (-s * r1) / m, color, 0, o.ao ?? 1, kind, o.glow ?? 0);
      if (k) this.quad(pi, po, e, i);
      pi = i;
      po = e;
    }
  }
  /** Tambour : tranche cylindrique d'axe z. */
  rim(cx: number, cy: number, z0: number, z1: number, r: number, color: number, m: number, seg = 24, ao = 1): void {
    let pa = -1;
    let pb = -1;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const i = this.v(cx + c * r, cy + s * r, z0, c, s, 0, (a * r) / m, z0 / m, color, 0, ao, SIDE);
      const e = this.v(cx + c * r, cy + s * r, z1, c, s, 0, (a * r) / m, z1 / m, color, 0, ao, SIDE);
      if (k) this.quad(pa, i, e, pb);
      pa = i;
      pb = e;
    }
  }
  /** Demi-sphère tournée vers la caméra : éclairée au pixel, elle peut rouler sans que son reflet tourne. */
  sphere(cx: number, cy: number, r: number, color: number, m: number, seg = 24): void {
    let prev: number[] = [];
    for (let j = 0; j <= 6; j++) {
      const t = (j / 6) * (Math.PI / 2);
      const st = Math.sin(t);
      const row: number[] = [];
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        const x = Math.cos(a) * st;
        const y = Math.sin(a) * st;
        row.push(this.v(cx + x * r, cy + y * r, -Math.cos(t) * r * 0.8, x, y, -Math.cos(t), (x * r) / m, (-y * r) / m, color, 0, 0.6 + 0.4 * Math.cos(t), ROUND));
      }
      if (j) for (let k = 0; k < seg; k++) this.quad(prev[k], prev[k + 1], row[k + 1], row[k]);
      prev = row;
    }
  }
  /** Panneau vertical découpé dans une image : (x, y) = coin bas gauche. */
  card(x: number, y: number, w: number, h: number, z: number, uv: readonly [number, number, number, number], color = 0xffffff, o: { flip?: boolean; angle?: number; glow?: number; ao?: number } = {}): void {
    const [u0, v0, u1, v1] = uv;
    const a = o.flip ? u1 : u0;
    const b = o.flip ? u0 : u1;
    const c = Math.cos(o.angle ?? 0);
    const s = Math.sin(o.angle ?? 0);
    const cx = x + w / 2;
    const P = (px: number, py: number, u: number, v: number) => this.v(cx + px * c - py * s, y + px * s + py * c, z, 0, 0.15, -1, u, v, color, 0, o.ao ?? 1, CARD, o.glow ?? 0);
    this.quad(P(-w / 2, h, a, v0), P(w / 2, h, b, v0), P(w / 2, 0, b, v1), P(-w / 2, 0, a, v1));
  }

  build(): Geometry {
    const data = this.f.slice(0, this.n * FLOATS);
    const buffer = new Buffer({ data, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
    const stride = FLOATS * 4;
    return new Geometry({
      attributes: {
        aPosition: { buffer, format: 'float32x3', stride, offset: 0 },
        aNormal: { buffer, format: 'float32x3', stride, offset: 12 },
        aUV: { buffer, format: 'float32x2', stride, offset: 24 },
        aColor: { buffer, format: 'unorm8x4', stride, offset: 32 },
        aAux: { buffer, format: 'float32x3', stride, offset: 36 },
      },
      indexBuffer: new Uint32Array(this.idx),
    });
  }
}

export interface Frame {
  x: number;
  y: number;
  c: number;
  s: number;
}
export const frame = (x = 0, y = 0, a = 0): Frame => ({ x, y, c: Math.cos(a), s: Math.sin(a) });

export interface MatOpts {
  gloss?: number;
  relief?: number;
  tread?: number;
  ember?: number;
  line?: number;
  z0?: number;
  /** brume par mètre de profondeur (objets lointains) */
  depthFog?: number;
  tint?: number;
  /** décor lointain dont le pied reste à cette altitude au fond de la piste */
  pin?: number;
  /** correction de clarté de la texture */
  gain?: number;
}

/** État GPU des volumes : test de profondeur actif, le tri devient inutile. */
const solidState = (): State => {
  const s = new State();
  s.depthTest = true;
  s.depthMask = true;
  s.blend = true;
  return s;
};
/** Panneaux et effets : cachés par le relief, sans écrire de profondeur (leurs bords sont translucides). */
export const overlayState = (depth = true): State => {
  const s = State.for2d();
  s.depthTest = depth;
  return s;
};

/** Un maillage éclairé, déplaçable (plateformes, objets) ou fixe (terrain). */
export class Body {
  readonly mesh: Mesh<Geometry, Shader>;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  /** rayon englobant pour l'élagage des corps mobiles */
  readonly reach: number;
  private readonly model: Float32Array;
  private readonly tint: Float32Array;
  private readonly glowU: Float32Array;
  x = 0;
  y = 0;
  a = 0;

  constructor(scene: Scene, geo: Geo, tex: Texture, m: MatOpts = {}, card = false) {
    const own = new UniformGroup({
      uModel: v4(0, 0, 1, 0),
      uTint: v4(1, 1, 1, 1),
      uGlow: v4(),
      uMat: v4(m.gloss ?? 0.06, m.relief ?? 1, m.tread ?? 1, m.ember ?? 0),
      uMat2: v4(m.line ?? 0, m.z0 ?? -0.8, m.depthFog ?? 0, m.gain ?? 1),
      uPin: v4(m.pin ?? 0, m.pin === undefined ? 0 : 1, 0, 0),
    });
    const u = own.uniforms as unknown as { uModel: Float32Array; uTint: Float32Array; uGlow: Float32Array };
    this.model = u.uModel;
    this.tint = u.uTint;
    this.glowU = u.uGlow;
    if (m.tint !== undefined) this.setTint(m.tint);
    this.mesh = new Mesh<Geometry, Shader>({ geometry: geo.build(), shader: scene.solidShader(tex, own), state: card ? overlayState() : solidState() });
    this.x0 = geo.x0;
    this.x1 = geo.x1;
    this.y0 = geo.y0;
    this.y1 = geo.y1;
    this.reach = Math.max(Math.abs(geo.x0), Math.abs(geo.x1), Math.abs(geo.y0), Math.abs(geo.y1)) * 1.42;
  }
  set(x: number, y: number, a = 0): void {
    this.x = x;
    this.y = y;
    this.a = a;
    this.model[0] = x;
    this.model[1] = y;
    this.model[2] = Math.cos(a);
    this.model[3] = Math.sin(a);
  }
  setTint(hex: number, k = 1): void {
    this.tint[0] = (((hex >> 16) & 255) / 255) * k;
    this.tint[1] = (((hex >> 8) & 255) / 255) * k;
    this.tint[2] = ((hex & 255) / 255) * k;
  }
  set alpha(a: number) {
    this.tint[3] = a;
  }
  setGlow(hex: number, k: number): void {
    this.glowU[0] = ((hex >> 16) & 255) / 255;
    this.glowU[1] = ((hex >> 8) & 255) / 255;
    this.glowU[2] = (hex & 255) / 255;
    this.glowU[3] = k;
  }
  /** visible si la boîte (fixe) ou le disque (mobile) coupe la zone [x0, x1] */
  cull(x0: number, x1: number, y0: number, y1: number): void {
    const moving = this.x !== 0 || this.y !== 0 || this.a !== 0;
    const on = moving
      ? this.x + this.reach > x0 && this.x - this.reach < x1 && this.y + this.reach > y0 && this.y - this.reach < y1
      : this.x1 > x0 && this.x0 < x1 && this.y1 > y0 && this.y0 < y1;
    if (this.mesh.visible !== on) this.mesh.visible = on;
  }
  destroy(): void {
    const { geometry, shader } = this.mesh;
    this.mesh.destroy();
    geometry.destroy(true);
    shader?.destroy();
  }
}

/** Cellule d'un atlas, en coordonnées de texture. */
export type Cell = readonly [number, number, number, number];

/** Quadrilatères dynamiques (particules, câbles, halos) : tampon fixe réécrit à chaque image, un seul appel de dessin. */
export class Quads {
  readonly mesh: Mesh<Geometry, Shader>;
  private readonly f: Float32Array;
  private readonly c: Uint32Array;
  private readonly buffer: Buffer;
  private readonly geometry: Geometry;
  count = 0;

  constructor(scene: Scene, tex: Texture, readonly capacity: number, depth: boolean) {
    this.f = new Float32Array(capacity * 4 * 6);
    this.c = new Uint32Array(this.f.buffer);
    this.buffer = new Buffer({ data: this.f, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
    const idx = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    this.geometry = new Geometry({
      attributes: {
        aPosition: { buffer: this.buffer, format: 'float32x3', stride: 24, offset: 0 },
        aUV: { buffer: this.buffer, format: 'float32x2', stride: 24, offset: 12 },
        aColor: { buffer: this.buffer, format: 'unorm8x4', stride: 24, offset: 20 },
      },
      indexBuffer: idx,
    });
    this.mesh = new Mesh<Geometry, Shader>({ geometry: this.geometry, shader: scene.fxShader(tex), state: overlayState(depth) });
    this.mesh.visible = false;
  }
  begin(): void {
    this.count = 0;
  }
  private put(o: number, x: number, y: number, z: number, u: number, v: number, col: number): void {
    const f = this.f;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = z;
    f[o + 3] = u;
    f[o + 4] = v;
    this.c[o + 5] = col;
  }
  /** Rectangle orienté : (ax, ay) = demi-axe « largeur », (bx, by) = demi-axe « hauteur ». add : 0 = opaque, 1 = additif. */
  sprite(x: number, y: number, z: number, ax: number, ay: number, bx: number, by: number, cell: Cell, r: number, g: number, b: number, a: number, add: number): void {
    if (this.count >= this.capacity || a <= 0.003) return;
    const col = pack(r, g, b, a, add);
    const o = this.count++ * 24;
    this.put(o, x - ax + bx, y - ay + by, z, cell[0], cell[1], col);
    this.put(o + 6, x + ax + bx, y + ay + by, z, cell[2], cell[1], col);
    this.put(o + 12, x + ax - bx, y + ay - by, z, cell[2], cell[3], col);
    this.put(o + 18, x - ax - bx, y - ay - by, z, cell[0], cell[3], col);
  }
  /** Trait épais entre deux points, avec sa propre profondeur à chaque bout. */
  line(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: number, cell: Cell, r: number, g: number, b: number, a: number, add: number): void {
    if (this.count >= this.capacity || a <= 0.003) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = (-dy / l) * w * 0.5;
    const ny = (dx / l) * w * 0.5;
    const col = pack(r, g, b, a, add);
    const o = this.count++ * 24;
    this.put(o, x0 + nx, y0 + ny, z0, cell[0], cell[1], col);
    this.put(o + 6, x1 + nx, y1 + ny, z1, cell[2], cell[1], col);
    this.put(o + 12, x1 - nx, y1 - ny, z1, cell[2], cell[3], col);
    this.put(o + 18, x0 - nx, y0 - ny, z0, cell[0], cell[3], col);
  }
  end(): void {
    const on = this.count > 0;
    if (this.mesh.visible !== on) this.mesh.visible = on;
    if (!on) return;
    this.geometry.indexCount = this.count * 6;
    this.buffer.update(this.count * 96);
  }
  destroy(): void {
    const { shader } = this.mesh;
    this.mesh.destroy();
    this.geometry.destroy(true);
    shader?.destroy();
  }
}
const u8 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0);
const pack = (r: number, g: number, b: number, a: number, add: number): number =>
  ((u8(a * (1 - add)) << 24) | (u8(b * a) << 16) | (u8(g * a) << 8) | u8(r * a)) >>> 0;

/** Rectangle animé par nuanceur : jet de danger ou nappe liquide. */
export class Panel {
  readonly mesh: Mesh<Geometry, Shader>;
  readonly u: Float32Array;
  constructor(scene: Scene, kind: 'jet' | 'pool', pos: number[], uv: number[], init: [number, number, number, number]) {
    const name = kind === 'jet' ? 'uJet' : 'uPool';
    const own = new UniformGroup({ [name]: v4(...init) });
    this.u = (own.uniforms as unknown as Record<string, Float32Array>)[name];
    this.mesh = new Mesh<Geometry, Shader>({
      geometry: new Geometry({
        attributes: { aPosition: { buffer: new Float32Array(pos), format: 'float32x3' }, aUV: { buffer: new Float32Array(uv), format: 'float32x2' } },
        indexBuffer: new Uint32Array([0, 1, 2, 0, 2, 3]),
      }),
      shader: kind === 'jet' ? scene.jetShader(own) : scene.poolShader(own),
      state: overlayState(),
    });
  }
  destroy(): void {
    const { geometry, shader } = this.mesh;
    this.mesh.destroy();
    geometry.destroy(true);
    shader?.destroy();
  }
}

export const addTo = (c: Container, b: Body): Body => {
  c.addChild(b.mesh);
  return b;
};

import { Container, Mesh, MeshGeometry, Sprite, Texture, ImageSource } from 'pixi.js';
import type { FaceSet, HelmetId } from '@shared/cosmetics';
import type { BikeView } from '@shared/types';
import { Spring } from './accessories';
import { setPart, sprite, type Parts } from './atlas';
import { FACE_FIT } from './helmets';
import { clamp } from './pose';

export type Mood = keyof FaceSet;
const MOODS: readonly Mood[] = ['neutral', 'effort', 'scream'];
export type FaceTextures = Record<Mood, Texture>;

/** Charge les trois images. Une expression illisible est remplacée par une autre ; null si aucune ne se lit. */
export async function loadFace(face: FaceSet): Promise<FaceTextures | null> {
  const one = async (url: string): Promise<Texture | null> => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      await img.decode();
      // passage par un canvas : taille bornée, même si l'image reçue du coéquipier est démesurée
      const c = document.createElement('canvas');
      const n = Math.min(384, Math.max(96, img.naturalWidth));
      c.width = c.height = n;
      c.getContext('2d')!.drawImage(img, 0, 0, n, n);
      return new Texture({ source: new ImageSource({ resource: c, autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' }) });
    } catch {
      return null;
    }
  };
  const [neutral, effort, scream] = await Promise.all(MOODS.map((m) => one(face[m])));
  const any = neutral ?? effort ?? scream;
  if (!any) return null;
  return { neutral: neutral ?? any, effort: effort ?? any, scream: scream ?? any };
}
export function freeFace(f: FaceTextures): void {
  for (const t of new Set(Object.values(f))) if (t !== Texture.EMPTY) t.destroy(true);
}

const N = 11;
/** Demi-tour de tête : le visage, photographié de face, est enroulé sur un cylindre tourné vers la droite. */
const TURN = 0.4;
const RADIUS = 0.42;
const EYES = 0.42;

/** Grille déformable d'un visage : perspective de trois quarts, écrasement, joues qui battent au vent. */
class FaceMesh {
  readonly mesh: Mesh<MeshGeometry>;
  private readonly geo: MeshGeometry;
  private readonly pos = new Float32Array(N * N * 2);
  /** position au repos de chaque sommet, unité = côté de l'image */
  private readonly base = new Float32Array(N * N * 2);

  constructor() {
    const uvs = new Float32Array(N * N * 2);
    const idx = new Uint32Array((N - 1) * (N - 1) * 6);
    let k = 0, q = 0;
    for (let r = 0; r < N; r++)
      for (let c = 0; c < N; c++) {
        const u = c / (N - 1), v = r / (N - 1);
        uvs[k] = u;
        uvs[k + 1] = v;
        const s = clamp((u - 0.5) / RADIUS, -1, 1);
        const a = Math.min(Math.asin(s) + TURN, Math.PI / 2);
        const over = u - 0.5 - s * RADIUS;
        const x = RADIUS * Math.sin(a) + over * 0.6;
        // le contour côté regard s'arrondit : un crâne est une boule, pas un tuyau
        this.base[k] = x * (x > 0 ? 1 - 0.62 * (v - 0.45) ** 2 : 1) - 0.09;
        // les lignes horizontales s'incurvent légèrement avec la rotation
        this.base[k + 1] = EYES - v + 0.05 * (Math.cos(a) - 0.9);
        k += 2;
        if (r < N - 1 && c < N - 1) {
          const i = r * N + c;
          idx.set([i, i + 1, i + N, i + 1, i + N + 1, i + N], q);
          q += 6;
        }
      }
    this.geo = new MeshGeometry({ positions: this.pos, uvs, indices: idx });
    // regroupé avec les sprites : moins d'appels de dessin, et aucune texture ne reste accrochée au shader commun
    this.geo.batchMode = 'batch';
    this.mesh = new Mesh({ geometry: this.geo, texture: Texture.EMPTY });
  }
  shape(size: number, squash: number, flap: number, t: number): void {
    const { base, pos } = this;
    for (let i = 0; i < pos.length; i += 2) {
      const x = base[i], y = base[i + 1];
      // l'écrasement part du haut du crâne : le menton remonte, les joues s'élargissent
      const low = clamp(0.1 - y, 0, 0.6);
      const side = clamp(Math.abs(x + 0.02) * 2.6 - 0.3, 0, 1);
      const wave = Math.sin(t * 34 + y * 22 + x * 6) * flap * side * low * 0.22;
      pos[i] = (x * (1 + squash * 0.75) - flap * low * 0.09 + wave) * size;
      pos[i + 1] = (y * (1 - squash) + wave * 0.35) * size;
    }
    this.geo.getBuffer('aPosition').update();
  }
  destroy(): void {
    this.mesh.destroy();
    this.geo.destroy(true);
  }
}

const FADE = 0.13;

/** Tête complète : cagoule, visage expressif, casque. Origine au centre de la tête physique. */
export class Head {
  readonly view = new Container();
  private readonly back: Sprite;
  private readonly front: Sprite;
  private readonly a = new FaceMesh();
  private readonly b = new FaceMesh();
  private mood: Mood = 'neutral';
  private wanted: Mood = 'neutral';
  private fade = 1;
  private hold = 0;
  private effortT = 0;
  private takeoffY = 0;
  private air = 0;
  private vy = 0;
  private readonly squash = new Spring(420, 17);
  private flap = 0;

  constructor(parts: Parts, private helmet: HelmetId, private face: FaceTextures) {
    this.back = sprite(parts.headBack);
    this.front = sprite(parts.headFront);
    this.view.addChild(this.back, this.a.mesh, this.b.mesh, this.front);
    this.b.mesh.visible = false;
    this.setFace(face);
    this.setHelmet(parts, helmet);
  }
  setHelmet(parts: Parts, helmet: HelmetId): void {
    this.helmet = helmet;
    setPart(this.back, parts.headBack);
    setPart(this.front, parts.headFront);
    const f = FACE_FIT[helmet];
    this.a.mesh.position.set(f.x, f.y);
    this.b.mesh.position.set(f.x, f.y);
  }
  setFace(f: FaceTextures): void {
    this.face = f;
    this.a.mesh.texture = f[this.mood];
    this.b.mesh.texture = f[this.wanted];
  }
  /** Expression demandée par l'état de la moto ; les seuils viennent du ressenti, pas de la physique. */
  private choose(b: BikeView, dt: number): Mood {
    const air = b.airTicks;
    if (air > 0 && this.air === 0) this.takeoffY = b.chassis.y;
    if (air === 0 && this.air > 8) {
      const hit = clamp((-this.vy - 2) / 8, 0, 1);
      this.squash.v += 1.5 + hit * 7;
      if (hit > 0.2) this.effortT = 0.35 + hit * 0.6;
    }
    this.air = air;
    if (air > 0) this.vy = b.vy;
    this.effortT = Math.max(0, this.effortT - dt);
    if (b.status === 'crashed') return 'scream';
    if (b.status === 'finished') return 'neutral';
    const height = Math.abs(b.chassis.y - this.takeoffY);
    if (air > 35 && (height > 0.9 || Math.abs(b.vy) > 4)) return 'scream';
    if (this.effortT > 0) return 'effort';
    if (air > 0) return this.wanted === 'scream' ? 'scream' : 'neutral';
    const steep = Math.sin(b.chassis.a);
    if ((steep > 0.34 && b.throttle > 0.3) || (b.throttle > 0.85 && b.speed < 9 && b.speed > 0.5)) return 'effort';
    return 'neutral';
  }
  /** force = expression imposée (garage) */
  update(b: BikeView, dt: number, t: number, force: Mood | null): void {
    const want = force ?? this.choose(b, dt);
    this.hold = Math.max(0, this.hold - dt);
    // une expression dure au moins un instant, sinon le visage clignote dans les bosses
    if (want !== this.wanted && this.fade >= 1 && (this.hold <= 0 || want === 'scream')) {
      this.wanted = want;
      this.fade = 0;
      this.hold = 0.35;
      this.b.mesh.texture = this.face[want];
      this.b.mesh.visible = true;
      this.squash.v += want === 'scream' ? -3.2 : 1.6;
    }
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / FADE);
      this.b.mesh.alpha = this.fade;
      if (this.fade >= 1) {
        this.mood = this.wanted;
        this.a.mesh.texture = this.face[this.mood];
        this.b.mesh.visible = false;
      }
    }
    for (let left = Math.min(dt, 0.1); left > 1e-5; left -= 1 / 120) this.squash.step(0, Math.min(left, 1 / 120));
    const speed = Math.hypot(b.vx, b.vy);
    this.flap += (clamp((speed - 9) / 9, 0, 1) * (this.wanted === 'scream' ? 1 : 0.5) - this.flap) * Math.min(1, dt * 6);
    // le cri fait trembler toute la tête
    const shiver = this.wanted === 'scream' ? Math.sin(t * 47) * 0.012 : 0;
    const q = clamp(this.squash.x, -0.16, 0.24) + shiver;
    const size = FACE_FIT[this.helmet].s;
    this.a.shape(size, q, this.flap, t);
    if (this.b.mesh.visible) this.b.shape(size, q, this.flap, t);
  }
  /** Rebond transmis au casque entier. */
  get bounce(): number {
    return clamp(this.squash.x, -0.16, 0.24);
  }
  destroy(): void {
    this.a.destroy();
    this.b.destroy();
    this.view.destroy({ children: true });
  }
}

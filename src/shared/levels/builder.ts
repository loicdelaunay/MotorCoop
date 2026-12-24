import type {
  BalanceDef,
  BridgeDef,
  CheckpointDef,
  DecorDef,
  DecorKind,
  DynoDef,
  HazardDef,
  LevelDef,
  LevelKind,
  MechDef,
  MoverDef,
  PendulumDef,
  PlateDef,
  PropDef,
  RectDef,
  RotorDef,
  SeesawDef,
  Skin,
  SolidDef,
  Vec,
  WorldId,
} from '../types';
import { dcos, TAU } from '../detmath';

/**
 * Crayon de piste : on avance de gauche à droite et le profil supérieur se dessine tout seul.
 * Toutes les longueurs sont en mètres. Repères utiles : une moto fait ~2 m de long ;
 * à fond elle roule à 12-15 m/s et saute ~10 m sur un tremplin de 25°.
 */
export class Pen {
  readonly pts: Vec[];
  constructor(
    private readonly b: Builder,
    x: number,
    y: number,
    private readonly skin: Skin,
    private readonly opts: { paint?: number; ghost?: boolean } = {},
  ) {
    this.pts = [[x, y]];
  }
  get x(): number {
    return this.pts[this.pts.length - 1][0];
  }
  get y(): number {
    return this.pts[this.pts.length - 1][1];
  }
  get pos(): Vec {
    return [this.x, this.y];
  }
  /** segment droit relatif */
  line(dx: number, dy = 0): this {
    this.pts.push([this.x + dx, this.y + dy]);
    return this;
  }
  flat(dx: number): this {
    return this.line(dx, 0);
  }
  /** transition douce en S (tangentes horizontales aux deux bouts) */
  ease(dx: number, dy: number, n = 0): this {
    const [x0, y0] = this.pos;
    n = n || Math.max(4, Math.ceil(Math.abs(dx) / 0.6));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      this.pts.push([x0 + dx * t, y0 + dy * t * t * (3 - 2 * t)]);
    }
    return this;
  }
  /** tremplin concave : part à plat et finit à l'angle donné (degrés) après dx */
  kicker(dx: number, deg: number, n = 0): this {
    const [x0, y0] = this.pos;
    const slope = Math.tan((deg * Math.PI) / 180);
    n = n || Math.max(4, Math.ceil(Math.abs(dx) / 0.5));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      this.pts.push([x0 + dx * t, y0 + (dx * slope * t * t) / 2]);
    }
    return this;
  }
  /** réception convexe-inverse : commence en pente (deg vers le bas) et finit à plat */
  landing(dx: number, deg: number, n = 0): this {
    const [x0, y0] = this.pos;
    const slope = Math.tan((deg * Math.PI) / 180);
    n = n || Math.max(4, Math.ceil(Math.abs(dx) / 0.5));
    const drop = (dx * slope) / 2;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      this.pts.push([x0 + dx * t, y0 - drop + drop * u * u]);
    }
    return this;
  }
  /** suite de bosses arrondies de hauteur h et longueur w */
  bumps(count: number, w: number, h: number): this {
    for (let i = 0; i < count; i++) {
      const [x0, y0] = this.pos;
      const n = Math.max(6, Math.ceil(w / 0.35));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        this.pts.push([x0 + w * t, y0 + (h * (1 - dcos(TAU * t))) / 2]);
      }
    }
    return this;
  }
  /** escalier : h négatif pour descendre ; arêtes adoucies */
  stairs(count: number, w: number, h: number): this {
    for (let i = 0; i < count; i++) this.line(Math.min(0.12, w * 0.3), h).line(w - Math.min(0.12, w * 0.3), 0);
    return this;
  }
  /** marche nette (h > 0 monte) */
  step(h: number): this {
    return this.line(0.02, h);
  }
  /** Ferme le solide avec une épaisseur constante sous le profil. */
  slab(thick: number): this {
    const below = this.pts.map(([x, y]) => [x, y - thick] as Vec).reverse();
    this.commit([...this.pts, ...below]);
    return this;
  }
  /** Ferme le solide jusqu'à l'altitude y (sol plein). */
  downTo(y: number): this {
    this.commit([...this.pts, [this.x, y], [this.pts[0][0], y]]);
    return this;
  }
  private commit(pts: Vec[]): void {
    this.b.solids.push({ pts: pts.flat().map(mm), skin: this.skin, ...this.opts });
  }
}

type Def<T extends { kind: string }> = Omit<T, 'kind'>;
/** Millimètre : gomme les écarts de Math.sin/cos entre navigateurs, qui désynchroniseraient les joueurs. */
const mm = (v: number): number => Math.round(v * 1000) / 1000;

export class Builder {
  solids: SolidDef[] = [];
  mechs: MechDef[] = [];
  props: PropDef[] = [];
  checkpoints: CheckpointDef[] = [];
  kills: RectDef[] = [];
  decor: DecorDef[] = [];
  private n = 0;

  private uid(p: string): string {
    return `${p}${++this.n}`;
  }

  pen(x: number, y: number, skin: Skin, opts?: { paint?: number; ghost?: boolean }): Pen {
    return new Pen(this, x, y, skin, opts);
  }
  poly(pts: Vec[], skin: Skin, paint?: number): this {
    this.solids.push({ pts: pts.flat().map(mm), skin, paint });
    return this;
  }
  /** boîte : (x, y) = coin bas gauche ; deg = rotation autour du centre */
  box(x: number, y: number, w: number, h: number, skin: Skin, paint?: number, deg = 0): this {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const p = (px: number, py: number): Vec => [cx + px * c - py * s, cy + px * s + py * c];
    return this.poly([p(-w / 2, -h / 2), p(w / 2, -h / 2), p(w / 2, h / 2), p(-w / 2, h / 2)], skin, paint);
  }
  /** conteneur standard 6,1 × 2,6 m, posé sur (x, y) */
  container(x: number, y: number, paint = 0, w = 6.1, h = 2.6): this {
    return this.box(x, y, w, h, 'container', paint);
  }
  /** cylindre plein (tuyau, bobine, pneu) : (x, y) = centre */
  disc(x: number, y: number, r: number, skin: Skin, n = 0): this {
    n = n || Math.max(12, Math.ceil(r * 16));
    const pts: Vec[] = [];
    for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n;
      pts.push([x + r * Math.cos(a), y + r * Math.sin(a)]);
    }
    return this.poly(pts, skin);
  }

  plate(d: Omit<Def<PlateDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'plate', id: this.uid('plate'), ...d });
    return this;
  }
  dyno(d: Omit<Def<DynoDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'dyno', id: this.uid('dyno'), ...d });
    return this;
  }
  mover(d: Omit<Def<MoverDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'mover', id: this.uid('mover'), ...d, shape: d.shape.map(mm) });
    return this;
  }
  rotor(d: Omit<Def<RotorDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'rotor', id: this.uid('rotor'), ...d, shape: d.shape.map(mm) });
    return this;
  }
  seesaw(d: Omit<Def<SeesawDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'seesaw', id: this.uid('seesaw'), ...d });
    return this;
  }
  balance(d: Omit<Def<BalanceDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'balance', id: this.uid('balance'), ...d });
    return this;
  }
  bridge(d: Omit<Def<BridgeDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'bridge', id: this.uid('bridge'), ...d });
    return this;
  }
  pendulum(d: Omit<Def<PendulumDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'pendulum', id: this.uid('pendulum'), ...d });
    return this;
  }
  hazard(d: Omit<Def<HazardDef>, 'id'> & { id?: string }): this {
    this.mechs.push({ kind: 'hazard', id: this.uid('hazard'), ...d });
    return this;
  }
  prop(d: Omit<PropDef, 'id'> & { id?: string }): this {
    this.props.push({ id: this.uid('prop'), ...d });
    return this;
  }
  checkpoint(x: number, y: number, o: Partial<CheckpointDef> = {}): this {
    this.checkpoints.push({ x, y, ...o });
    return this;
  }
  kill(x: number, y: number, w: number, h: number): this {
    this.kills.push({ x, y, w, h });
    return this;
  }
  deco(kind: DecorKind, x: number, y: number, o: Partial<DecorDef> = {}): this {
    this.decor.push({ kind, x, y, ...o });
    return this;
  }

  build(meta: {
    id: string;
    world: WorldId;
    index: number;
    kind: LevelKind;
    name: { fr: string; en: string };
    hint: { fr: string; en: string };
    spawn: Vec;
    spawnB?: Vec;
    finish: RectDef;
    killY: number;
    medals: { gold: number; silver: number; bronze: number };
    weather?: LevelDef['weather'];
    bounds?: LevelDef['bounds'];
  }): LevelDef {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const s of this.solids)
      for (let i = 0; i < s.pts.length; i += 2) {
        x0 = Math.min(x0, s.pts[i]);
        x1 = Math.max(x1, s.pts[i]);
        y0 = Math.min(y0, s.pts[i + 1]);
        y1 = Math.max(y1, s.pts[i + 1]);
      }
    return {
      ...meta,
      solids: this.solids,
      mechs: this.mechs,
      props: this.props,
      checkpoints: this.checkpoints,
      kills: this.kills,
      decor: this.decor,
      bounds: meta.bounds ?? { x0, x1, y0: Math.max(y0, meta.killY), y1: y1 + 12 },
    };
  }
}

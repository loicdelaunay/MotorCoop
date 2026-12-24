import type { LevelDef } from '@shared/types';
import { GRAVITY } from '../../../shared/sim/sim';
import type { Ground } from './ground';

/** Ressort à amortissement critique, exact quel que soit dt : jamais de dépassement, jamais d'explosion. */
export class Spring {
  v = 0;
  constructor(public x = 0) {}
  to(target: number, omega: number, dt: number): number {
    const e = Math.exp(-omega * dt);
    const d = this.x - target;
    const k = (this.v + omega * d) * dt;
    this.v = (this.v - omega * k) * e;
    this.x = target + (d + k) * e;
    return this.x;
  }
  snap(x: number): void {
    this.x = x;
    this.v = 0;
  }
}

export interface View {
  /** cadre à l'écran, en pixels CSS */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** centre visé (m) et échelle (px CSS par mètre) */
  x: number;
  y: number;
  ppm: number;
  /** abscisse du point de fuite (m) et largeur de l'écran entier : au moment de la coupure, les deux moitiés partagent encore la même perspective */
  ex: number;
  fw: number;
}
export const newView = (): View => ({ sx: 0, sy: 0, sw: 1, sh: 1, x: 0, y: 0, ppm: 60, ex: 0, fw: 1 });

export interface Subject {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** en l'air : hauteur au-dessus du point où il va retomber (voir Ground.landing) ; 0 quand il roule */
  up: number;
}
/** Ce qu'une vue doit contenir autour de son sujet, en mètres. */
interface Reach {
  /** demi-écart entre les deux motos d'une vue commune ; 0 pour un pilote seul */
  dx: number;
  dy: number;
  /** du sujet jusqu'au sol de réception le plus bas */
  drop: number;
  /** hauteur de vue en dessous de laquelle une moto sortirait du cadre, et recul maximal */
  min: number;
  max: number;
}
/** rappel vers le cadre garanti (1/s) : assez ferme pour ne rien laisser sortir, assez souple pour ne pas claquer */
const FIRM = 25;

/** On ne regarde pas plus loin qu'une seconde : au-delà, la prévision se trompe et la caméra plongerait pour rien. */
const AHEAD = 1.1;
/**
 * Hauteur d'une moto en vol au-dessus de l'endroit où elle va retomber : le sol à sa verticale ne dit rien
 * d'utile au-dessus d'un trou. Sans sol sur la trajectoire (vide, plateforme mobile), on regarde simplement
 * où elle sera dans une demi-seconde.
 */
export function dropAhead(ground: Ground, s: { x: number; y: number; vx: number; vy: number }): number {
  const land = ground.landing(s.x, s.y, s.vx, s.vy, GRAVITY, AHEAD);
  return Math.max(0, Number.isFinite(land) ? s.y - land : GRAVITY / 8 - s.vy / 2);
}

/** État d'une caméra qui suit un pilote ou un groupe. */
class Rig {
  /** décalage horizontal par rapport au sujet : amortir l'écart et non la position supprime tout retard à vitesse constante */
  private readonly ox = new Spring();
  private readonly y = new Spring();
  private readonly h = new Spring(11);
  private px = 0;
  private py = 0;
  private fresh = true;
  /** secondes depuis la dernière réapparition */
  private since = 1;

  aim(s: Subject, wantH: number, sw: number, sh: number, b: LevelDef['bounds'], dt: number, out: { x: number; y: number; h: number }, r: Reach): void {
    const aspect = sw / sh;
    // grand saut : on recule assez pour tenir le pilote et sa réception dans la même image
    const want = Math.max(wantH, Math.min(r.max, r.dy + r.drop + SKY + GROUND));
    // moto à 44 % de la largeur à l'arrêt, ~36 % lancée : on voit surtout où l'on va
    const dir = Math.max(-1, Math.min(1, s.vx / 11));
    const room = r.dx > 0 ? Math.max(0, (want * aspect) / 2 - r.dx - 2.6) : Infinity;
    const lead = Math.max(-room, Math.min(room, want * aspect * (0.06 + 0.08 * dir)));
    const jumped = !this.fresh && (Math.abs(s.x - this.px) > 2.5 || Math.abs(s.y - this.py) > 3);
    this.since = jumped ? 0 : this.since + dt;
    if (this.fresh) {
      this.ox.snap(lead);
      this.h.snap(want);
    } else if (jumped) this.ox.x -= s.x - this.px; // réapparition : la caméra glisse au lieu de sauter
    this.px = s.x;
    this.py = s.y;

    // Les ressorts donnent le confort, le rappel donne la garantie : quoi que fassent les motos, elles restent dans
    // l'image. Il se relâche le temps d'une réapparition, pour que la caméra glisse jusqu'au point de reprise.
    const firm = 1 - Math.exp(-FIRM * Math.min(1, this.since * 1.6) ** 2 * dt);
    // tant que la réception est sous l'image, on se presse : il reste souvent moins d'une seconde pour régler son assiette
    const hurry = !this.fresh && s.y - r.drop < this.y.x - this.h.x / 2 + 0.6;
    this.h.to(want, hurry ? 4 : 2.1, dt);
    if (this.h.x < r.min) this.h.x += (r.min - this.h.x) * firm;
    const h = this.h.x;
    const hw = (h * aspect) / 2;
    // après un bond (réapparition), on rejoint vite le pilote ; sinon l'anticipation reste douce
    this.ox.to(lead, Math.abs(this.ox.x - lead) > 2.5 ? 6.5 : 2.6, dt);
    const side = Math.max(0, hw - r.dx - 1.8);
    this.ox.x += (clamp(this.ox.x, -side, side) - this.ox.x) * firm;

    // moto un peu sous le centre ; en l'air on regarde vers la réception. Viser le sol d'arrivée, qui ne bouge pas,
    // et non la moto qui tombe : le ressort traînait sinon de 2v/5,2 au-dessus d'elle, soit 4 m à 10 m/s.
    let ty = s.y + want * 0.12 + clamp(s.vy * 0.16, -3.2, 1.4);
    ty = Math.max(s.y + r.dy + SKY - h / 2, Math.min(s.y - Math.max(r.dy, r.drop) - GROUND + h / 2, ty));
    if (this.fresh) this.y.snap(ty);
    this.fresh = false;
    this.y.to(ty, hurry ? 9 : 5.2, dt);
    this.y.x += (clamp(this.y.x, s.y + r.dy + 1.1 - h / 2, s.y - r.dy - 1 + h / 2) - this.y.x) * firm;
    let x = s.x + this.ox.x;
    if (b.x1 - b.x0 > hw * 2) x = Math.max(b.x0 + hw, Math.min(b.x1 - hw, x));
    out.x = x;
    out.y = Math.min(b.y1 - h / 2 + 4, Math.max(b.y0 + h * 0.2, this.y.x));
    out.h = h;
  }
  reset(): void {
    this.fresh = true;
  }
}

/** ce qu'on garde au-dessus du pilote le plus haut, et sous les roues au point de réception (m) */
const SKY = 1.5;
const GROUND = 1.2;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Caméra du jeu. À deux : une vue commune qui recule jusqu'à une limite, puis deux demi-écrans.
 * Au moment de la coupure, chaque moitié montre exactement ce que montrait la moitié de la vue commune :
 * les deux images se séparent ensuite progressivement, sans rupture (et se recollent de même).
 */
export class Director {
  readonly views: [View, View] = [newView(), newView()];
  /** 0 = vue commune, 1 = écran partagé */
  split = 0;
  /** joueur montré par chaque vue */
  readonly who: [number, number] = [0, 1];
  count = 1;
  /** une caméra par pilote, et non par côté d'écran : échanger les côtés ne la fait pas voyager */
  private readonly solo: Rig[] = [new Rig(), new Rig()];
  private readonly common = new Rig();
  private readonly s = new Spring();
  private wantSplit = false;
  private hold = 0;
  private readonly a = { x: 0, y: 0, h: 11 };
  private readonly b = { x: 0, y: 0, h: 11 };
  private readonly c = { x: 0, y: 0, h: 11 };
  private readonly mid: Subject = { x: 0, y: 0, vx: 0, vy: 0, up: 0 };
  private readonly reach: Reach = { dx: 0, dy: 0, drop: 0, min: 0, max: 17 };
  // tremblement : énergie qui s'épuise, balayage par sinus premiers entre eux
  private trauma = 0;
  private kick = 0;
  private t = 0;

  reset(): void {
    this.solo[0].reset();
    this.solo[1].reset();
    this.common.reset();
    this.s.snap(0);
    this.split = 0;
    this.wantSplit = false;
    this.trauma = 0;
    this.kick = 0;
  }
  shake(k: number): void {
    this.trauma = Math.min(1, this.trauma + k);
  }
  /** enfoncement bref de la caméra à la réception */
  thump(k: number): void {
    this.kick = Math.max(this.kick, k);
  }

  /** hauteur de vue confortable pour une moto : plus large vite et haut, plus serrée sur petit écran */
  private height(s: Subject, sw: number, sh: number): number {
    const small = Math.max(0, Math.min(1, (620 - sh) / 260));
    const base = lerp(8.7, 7.1, small);
    const speed = Math.min(1, Math.hypot(s.vx, s.vy) / 18);
    const h = base * (1 + 0.36 * speed * speed) + Math.min(3.4, Math.max(0, s.up - 1.5) * 0.4);
    // cadre étroit (demi-écran, portrait) : on garantit de voir assez loin devant
    return Math.max(h, (lerp(13.5, 12, small) * sh) / sw);
  }

  /** recul maximal : au-delà, les motos deviennent trop petites */
  private maxHeight(sh: number): number {
    return lerp(17, 12.5, Math.max(0, Math.min(1, (620 - sh) / 260)));
  }
  /** caméra d'un pilote seul */
  private chase(i: number, s: Subject, sw: number, sh: number, bounds: LevelDef['bounds'], dt: number, out: { x: number; y: number; h: number }): void {
    const box = this.reach;
    box.dx = box.dy = box.min = 0;
    box.drop = s.up;
    box.max = this.maxHeight(sh);
    (this.solo[i] ?? this.solo[0]).aim(s, this.height(s, sw, sh), sw, sh, bounds, dt, out, box);
  }

  update(subjects: Subject[], follow: number[], mode: 'auto' | 'never', W: number, H: number, bounds: LevelDef['bounds'], dt: number, shakeOn: boolean): void {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.kick *= Math.exp(-dt * 9);
    const q = shakeOn ? this.trauma * this.trauma : 0;
    const qx = q * 0.34 * (Math.sin(this.t * 61.3) + 0.6 * Math.sin(this.t * 97.1 + 1));
    const qy = q * 0.3 * (Math.sin(this.t * 71.9 + 2) + 0.6 * Math.sin(this.t * 113.3)) - (shakeOn ? this.kick : 0);

    const duo = follow.length > 1 && subjects.length > 1;
    if (!duo) {
      const i = follow[0] ?? 0;
      this.chase(i, subjects[i] ?? subjects[0], W, H, bounds, dt, this.a);
      this.place(this.views[0], 0, W, H, this.a.x + qx, this.a.y + qy, H / this.a.h, this.a.x + qx, W);
      this.who[0] = this.who[1] = i;
      this.count = 1;
      this.split = 0;
      this.s.snap(0);
      return;
    }
    const p = subjects[follow[0]];
    const r = subjects[follow[1]];
    const small = Math.max(0, Math.min(1, (620 - H) / 260));
    const maxH = this.maxHeight(H);
    const gx = Math.abs(p.x - r.x);
    const gy = Math.abs(p.y - r.y);
    const solo = Math.max(this.height(p, W, H), this.height(r, W, H));
    const need = Math.max(((gx + lerp(9.5, 7.5, small)) * H) / W, gy + lerp(7, 5.5, small), solo);
    // hystérésis et délai : pas de clignotement autour de la limite
    const want = mode === 'auto' && (this.wantSplit ? need > maxH * 0.86 : need > maxH * 1.04);
    this.hold = want === this.wantSplit ? 0 : this.hold + dt;
    if (this.hold > (want ? 0.05 : 0.45)) {
      this.wantSplit = want;
      this.hold = 0;
      if (want && this.s.x < 0.02) {
        // le pilote le plus à gauche garde la moitié gauche
        const left = p.x <= r.x ? 0 : 1;
        this.who[0] = follow[left];
        this.who[1] = follow[1 - left];
      }
    }
    this.split = Math.max(0, Math.min(1, this.s.to(this.wantSplit ? 1 : 0, 4.2, dt)));
    if (this.split < 0.004 && !this.wantSplit) this.split = 0;

    const m = this.mid;
    m.x = (p.x + r.x) / 2;
    m.y = (p.y + r.y) / 2;
    m.vx = (p.vx + r.vx) / 2;
    m.vy = (p.vy + r.vy) / 2;
    m.up = 0;
    const box = this.reach;
    box.dx = gx / 2;
    box.dy = gy / 2;
    box.drop = m.y - Math.min(p.y - p.up, r.y - r.up);
    box.max = maxH;
    // un ressort seul recule trop tard quand un pilote repart et que l'autre attend : le second sortait de l'image
    box.min = Math.min(maxH, Math.max(((gx + lerp(6.8, 5.4, small)) * H) / W, gy + 4.4));
    this.common.aim(m, Math.min(maxH, need), W, H, bounds, dt, this.c, box);
    // les caméras individuelles tournent toujours : elles sont prêtes quand l'écran se coupe
    const hw = W / 2;
    this.chase(this.who[0], subjects[this.who[0]], hw, H, bounds, dt, this.a);
    this.chase(this.who[1], subjects[this.who[1]], hw, H, bounds, dt, this.b);

    if (this.split === 0) {
      this.count = 1;
      this.place(this.views[0], 0, W, H, this.c.x + qx, this.c.y + qy, H / this.c.h, this.c.x + qx, W);
      return;
    }
    this.count = 2;
    const k = smooth(this.split);
    const quarter = (this.c.h * W) / H / 4;
    for (const [v, o, sx, sg] of [
      [this.views[0], this.a, 0, -1],
      [this.views[1], this.b, hw, 1],
    ] as const)
      this.place(v, sx, hw, H, lerp(this.c.x + sg * quarter, o.x, k) + qx, lerp(this.c.y, o.y, k) + qy, H / lerp(this.c.h, o.h, k), lerp(this.c.x, o.x, k) + qx, W);
  }
  private place(v: View, sx: number, sw: number, sh: number, x: number, y: number, ppm: number, ex: number, fw: number): void {
    v.ex = ex;
    v.fw = fw;
    v.sx = sx;
    v.sy = 0;
    v.sw = sw;
    v.sh = sh;
    v.x = x;
    v.y = y;
    v.ppm = ppm;
  }
}

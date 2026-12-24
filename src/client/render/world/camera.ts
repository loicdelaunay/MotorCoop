import type { LevelDef } from '@shared/types';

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
  /** hauteur au-dessus du sol */
  up: number;
}

/** État d'une caméra qui suit un pilote ou un groupe. */
class Rig {
  /** décalage horizontal par rapport au sujet : amortir l'écart et non la position supprime tout retard à vitesse constante */
  private readonly ox = new Spring();
  private readonly y = new Spring();
  private readonly h = new Spring(11);
  private px = 0;
  private fresh = true;

  /** room : décalage maximal admis, pour garder deux motos dans une vue commune */
  aim(s: Subject, wantH: number, sw: number, sh: number, b: LevelDef['bounds'], dt: number, out: { x: number; y: number; h: number }, room = Infinity): void {
    const aspect = sw / sh;
    const viewW = wantH * aspect;
    // moto à 44 % de la largeur à l'arrêt, ~36 % lancée : on voit surtout où l'on va
    const dir = Math.max(-1, Math.min(1, s.vx / 11));
    const lead = Math.max(-room, Math.min(room, viewW * (0.06 + 0.08 * dir)));
    // moto un peu sous le centre ; en l'air on regarde vers la réception
    const ty = s.y + wantH * 0.12 + Math.max(-3.2, Math.min(1.4, s.vy * 0.16));
    if (this.fresh) {
      this.ox.snap(lead);
      this.y.snap(ty);
      this.h.snap(wantH);
      this.fresh = false;
    } else if (Math.abs(s.x - this.px) > 2.5) this.ox.x -= s.x - this.px; // réapparition : la caméra glisse au lieu de sauter
    this.px = s.x;
    // après un bond (réapparition), on rejoint vite le pilote ; sinon l'anticipation reste douce
    this.ox.to(lead, Math.abs(this.ox.x - lead) > 2.5 ? 6.5 : 2.6, dt);
    this.y.to(ty, 5.2, dt);
    this.h.to(wantH, 2.1, dt);
    const h = this.h.x;
    const hw = (h * aspect) / 2;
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
    const base = lerp(10.6, 7.9, small);
    const speed = Math.min(1, Math.hypot(s.vx, s.vy) / 18);
    const h = base * (1 + 0.24 * speed * speed) + Math.min(3.4, Math.max(0, s.up - 1.5) * 0.4);
    // cadre étroit (demi-écran, portrait) : on garantit de voir assez loin devant
    return Math.max(h, (lerp(13.5, 12, small) * sh) / sw);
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
      const s = subjects[i] ?? subjects[0];
      (this.solo[i] ?? this.solo[0]).aim(s, this.height(s, W, H), W, H, bounds, dt, this.a);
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
    const maxH = lerp(17, 12.5, small);
    const solo = Math.max(this.height(p, W, H), this.height(r, W, H));
    const need = Math.max(((Math.abs(p.x - r.x) + lerp(9.5, 7.5, small)) * H) / W, Math.abs(p.y - r.y) + lerp(7, 5.5, small), solo);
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
    const h = Math.min(maxH, need);
    this.common.aim(m, h, W, H, bounds, dt, this.c, Math.max(0, ((h * W) / H - Math.abs(p.x - r.x)) / 2 - 2.6));
    // les caméras individuelles tournent toujours : elles sont prêtes quand l'écran se coupe
    const hw = W / 2;
    const sa = subjects[this.who[0]];
    const sb = subjects[this.who[1]];
    this.solo[this.who[0]].aim(sa, this.height(sa, hw, H), hw, H, bounds, dt, this.a);
    this.solo[this.who[1]].aim(sb, this.height(sb, hw, H), hw, H, bounds, dt, this.b);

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

/**
 * Petite boîte à outils de synthèse, en JavaScript pur.
 *
 * Les bruitages sont calculés une fois dans un Float32Array puis joués comme de simples échantillons :
 * en jeu un son ne coûte qu'une lecture de mémoire, et tout se teste sans navigateur.
 */

const TAU = Math.PI * 2;

/** Hasard reproductible : un même son est identique d'un lancement à l'autre. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = (seed * 2654435761) >>> 0 || 1;
  }
  /** 0..1 */
  next(): number {
    let s = this.s;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.s = s >>> 0;
    return this.s / 4294967296;
  }
  /** -1..1 */
  bi(): number {
    return this.next() * 2 - 1;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)];
  }
}

/** Filtre à variables d'état : passe-bas, passe-haut et passe-bande en même temps, fréquence modulable. */
export class Svf {
  private a = 0;
  private b = 0;
  private g = 0;
  private k = 1;
  private a1 = 0;
  low = 0;
  band = 0;
  high = 0;
  constructor(
    private readonly sr: number,
    f: number,
    q = 0.707,
  ) {
    this.set(f, q);
  }
  set(f: number, q: number): this {
    this.g = Math.tan((Math.PI * Math.min(Math.max(f, 5), this.sr * 0.45)) / this.sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    return this;
  }
  run(x: number): void {
    const v1 = this.a1 * (this.a + this.g * (x - this.b));
    const v2 = this.b + this.g * v1;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    /** gain 1 au sommet, quelle que soit la résonance */
    this.band = v1 * this.k;
    this.high = x - this.k * v1 - v2;
  }
}

/** [fréquence, durée de résonance à -60 dB, niveau] */
export type Mode = readonly [f: number, t60: number, amp: number];

export interface BurstOpts {
  /** durée de décroissance à -60 dB */
  t60: number;
  attack?: number;
  /** maintien avant la décroissance */
  hold?: number;
  type?: 'low' | 'band' | 'high';
  f?: number;
  /** fréquence atteinte à la fin (glissement exponentiel) */
  fEnd?: number;
  q?: number;
}
export interface SweepOpts {
  f0: number;
  f1: number;
  /** constante de temps du glissement (s) */
  glide: number;
  t60: number;
  attack?: number;
  /** ajoute des harmoniques : 0 = sinus pur */
  drive?: number;
}
export interface ToneOpts {
  f: number;
  dur: number;
  /** niveau de chaque harmonique, à partir de la fondamentale */
  harmonics: readonly number[];
  attack?: number;
  release?: number;
  /** décroissance pendant la tenue, 0 = tenue plate */
  t60?: number;
  /** vibrato : profondeur relative et vitesse */
  vib?: number;
  vibHz?: number;
  /** hauteur en fonction du temps relatif 0..1, multiplie f */
  bend?: (t: number) => number;
}

const LN1000 = Math.log(1000);

/** Une période de la forme d'onde, calculée une fois : lire une table coûte dix fois moins que dix sinus. */
const TABLE = 2048;
const tables = new Map<string, Float32Array>();
function waveTable(harmonics: readonly number[], count: number): Float32Array {
  const key = `${count}:${harmonics.join()}`;
  let t = tables.get(key);
  if (!t) {
    t = new Float32Array(TABLE + 1);
    for (let k = 0; k < count; k++)
      if (harmonics[k] !== 0) for (let i = 0; i <= TABLE; i++) t[i] += harmonics[k] * Math.sin((TAU * (k + 1) * i) / TABLE);
    tables.set(key, t);
  }
  return t;
}

/** Une prise de son en cours de fabrication. Toutes les méthodes AJOUTENT au contenu existant. */
export class Clip {
  readonly data: Float32Array;
  constructor(
    readonly sr: number,
    seconds: number,
  ) {
    this.data = new Float32Array(Math.max(1, Math.ceil(seconds * sr)));
  }
  get seconds(): number {
    return this.data.length / this.sr;
  }

  /** Objet frappé : somme de résonances amorties. C'est ce qui distingue tôle, bois et enclume. */
  modes(t: number, gain: number, list: readonly Mode[], attack = 0.0004): this {
    const { data, sr } = this;
    const i0 = Math.floor(t * sr);
    for (const [f, t60, amp] of list) {
      if (f > sr * 0.45) continue;
      const r = Math.exp(-LN1000 / (t60 * sr));
      const w = (TAU * f) / sr;
      const c = 2 * r * Math.cos(w);
      const r2 = r * r;
      let y1 = 0;
      let y2 = -Math.sin(w) / r;
      const n = Math.min(data.length - i0, Math.ceil(t60 * 1.15 * sr));
      const na = Math.max(1, attack * sr);
      for (let i = 0; i < n; i++) {
        const y = c * y1 - r2 * y2;
        y2 = y1;
        y1 = y;
        if (i0 + i >= 0) data[i0 + i] += y * gain * amp * (i < na ? i / na : 1);
      }
    }
    return this;
  }

  /** Bouffée de bruit filtré : impact, souffle, frottement. */
  burst(t: number, gain: number, o: BurstOpts, rng: Rng): this {
    const { data, sr } = this;
    const i0 = Math.floor(t * sr);
    const na = Math.max(1, (o.attack ?? 0.001) * sr);
    const nh = (o.hold ?? 0) * sr;
    const r = Math.exp(-LN1000 / (o.t60 * sr));
    const f0 = o.f ?? 1000;
    const f1 = o.fEnd ?? f0;
    const q = o.q ?? 0.707;
    const type = o.type ?? 'low';
    const filt = new Svf(sr, f0, q);
    // plus la bande est étroite, moins il passe de bruit : on compense pour que `gain` garde le même sens
    const mid = Math.sqrt(f0 * f1);
    const nyq = sr / 2;
    const width = type === 'low' ? mid * 1.1 : type === 'high' ? Math.max(nyq * 0.2, nyq - mid) : (mid / q) * 1.57;
    const level = gain * 0.6 * Math.sqrt(nyq / Math.min(nyq, width));
    const n = Math.min(data.length - i0, Math.ceil(na + nh + o.t60 * 1.15 * sr));
    let env = 1;
    for (let i = 0; i < n; i++) {
      if (f1 !== f0 && (i & 31) === 0) filt.set(f0 * Math.pow(f1 / f0, i / n), q);
      filt.run(rng.bi());
      const v = type === 'low' ? filt.low : type === 'high' ? filt.high : filt.band;
      const a = i < na ? i / na : i < na + nh ? 1 : (env *= r);
      if (i0 + i >= 0) data[i0 + i] += v * a * level;
    }
    return this;
  }

  /** Sinus dont la hauteur chute : la masse d'un choc. */
  sweep(t: number, gain: number, o: SweepOpts): this {
    const { data, sr } = this;
    const i0 = Math.floor(t * sr);
    const na = Math.max(1, (o.attack ?? 0.002) * sr);
    const r = Math.exp(-LN1000 / (o.t60 * sr));
    const g = Math.exp(-1 / (o.glide * sr));
    const drive = o.drive ?? 0;
    const n = Math.min(data.length - i0, Math.ceil(na + o.t60 * 1.15 * sr));
    let env = 1;
    let df = o.f0 - o.f1;
    let ph = 0;
    for (let i = 0; i < n; i++) {
      ph += (TAU * (o.f1 + df)) / sr;
      df *= g;
      env *= r;
      let v = Math.sin(ph);
      if (drive > 0) v = Math.tanh(v * (1 + drive * 3)) / Math.tanh(1 + drive * 3);
      if (i0 + i >= 0) data[i0 + i] += v * gain * (i < na ? i / na : env);
    }
    return this;
  }

  /** Note tenue, par addition d'harmoniques : aucun repliement, donc jamais aigre. */
  tone(t: number, gain: number, o: ToneOpts): this {
    const { data, sr } = this;
    const i0 = Math.floor(t * sr);
    const n = Math.min(data.length - i0, Math.ceil(o.dur * sr));
    const na = Math.max(1, (o.attack ?? 0.005) * sr);
    const nr = Math.max(1, (o.release ?? 0.03) * sr);
    const r = o.t60 ? Math.exp(-LN1000 / (o.t60 * sr)) : 1;
    // la marge de 1,6 couvre les glissements vers l'aigu ; au-delà de la limite, les harmoniques se replieraient
    const count = Math.max(1, Math.min(o.harmonics.length, Math.floor((sr * 0.45) / (o.f * (o.bend ? 1.6 : 1.1)))));
    const table = waveTable(o.harmonics, count);
    let env = 1;
    let ph = 0;
    let bend = 1;
    for (let i = 0; i < n; i++) {
      if ((i & 15) === 0) {
        bend = o.bend ? o.bend(i / n) : 1;
        if (o.vib) bend *= 1 + o.vib * Math.sin((TAU * (o.vibHz ?? 5.5) * i) / sr);
      }
      ph += (o.f * bend) / sr;
      if (ph >= 1) ph -= 1;
      env *= r;
      const x = ph * TABLE;
      const j = x | 0;
      const v = table[j] + (table[j + 1] - table[j]) * (x - j);
      if (i0 + i >= 0) data[i0 + i] += v * Math.min(1, i / na, (n - i) / nr) * env * gain;
    }
    return this;
  }

  /** Copie un autre son à l'instant t. */
  add(other: Clip | Float32Array, t = 0, gain = 1): this {
    const src = other instanceof Clip ? other.data : other;
    const i0 = Math.floor(t * this.sr);
    const n = Math.min(src.length, this.data.length - i0);
    for (let i = Math.max(0, -i0); i < n; i++) this.data[i0 + i] += src[i] * gain;
    return this;
  }

  /** Fonction libre, appelée par échantillon avec le temps en secondes. */
  fill(f: (t: number, i: number) => number): this {
    for (let i = 0; i < this.data.length; i++) this.data[i] += f(i / this.sr, i);
    return this;
  }

  filter(type: 'low' | 'band' | 'high', f: number, q = 0.707): this {
    const s = new Svf(this.sr, f, q);
    for (let i = 0; i < this.data.length; i++) {
      s.run(this.data[i]);
      this.data[i] = type === 'low' ? s.low : type === 'high' ? s.high : s.band;
    }
    return this;
  }

  /** Saturation douce : épaissit un choc sans dépasser ±1. */
  crush(drive: number): this {
    const k = Math.tanh(drive);
    for (let i = 0; i < this.data.length; i++) this.data[i] = Math.tanh(this.data[i] * drive) / k;
    return this;
  }

  /**
   * Réverbération cuite dans le son (peignes et passe-tout de Schroeder). Réservée aux bruits lointains :
   * les sons proches passent par la réverbération commune, qui dépend du monde.
   */
  room(seconds: number, mix: number, damp = 0.4): this {
    const { data, sr } = this;
    const wet = new Float32Array(data.length);
    for (const ms of [29.7, 37.1, 41.1, 43.7, 47.9, 53.3]) {
      const d = Math.round((ms / 1000) * sr);
      const g = Math.pow(0.001, d / sr / seconds);
      const buf = new Float32Array(d);
      let lp = 0;
      for (let i = 0, w = 0; i < data.length; i++) {
        const y = buf[w];
        lp += (y - lp) * (1 - damp);
        buf[w] = data[i] + lp * g;
        wet[i] += y / 6;
        w = w + 1 === d ? 0 : w + 1;
      }
    }
    for (const ms of [5.1, 12.3]) {
      const d = Math.round((ms / 1000) * sr);
      const buf = new Float32Array(d);
      for (let i = 0, w = 0; i < wet.length; i++) {
        const y = buf[w];
        const x = wet[i] + y * 0.6;
        buf[w] = x;
        wet[i] = y - x * 0.6;
        w = w + 1 === d ? 0 : w + 1;
      }
    }
    for (let i = 0; i < data.length; i++) data[i] = data[i] * (1 - mix) + wet[i] * mix * 2.2;
    return this;
  }

  /**
   * Finition : retire le continu, fixe la crête et adoucit les deux bouts.
   * Toute prise passe par ici, donc aucun son ne claque au début ni à la fin.
   */
  finish(peak: number, fadeOut = 0.015): this {
    const { data, sr } = this;
    const k = 1 - (TAU * 22) / sr;
    let x1 = 0;
    let y1 = 0;
    let max = 1e-9;
    for (let i = 0; i < data.length; i++) {
      const y = data[i] - x1 + k * y1;
      x1 = data[i];
      y1 = y;
      data[i] = y;
      max = Math.max(max, Math.abs(y));
    }
    const ni = Math.max(1, Math.floor(0.0008 * sr));
    const no = Math.max(1, Math.floor(fadeOut * sr));
    for (let i = 0; i < data.length; i++)
      data[i] *= (peak / max) * Math.min(1, i / ni, (data.length - 1 - i) / no);
    return this;
  }
}

/**
 * Fabrique une boucle parfaite de `seconds` : on calcule un peu plus long, puis la fin est fondue
 * dans le début à puissance constante. `f` reçoit un Clip de la durée allongée.
 * `tonal` ajoute les ronflements déjà périodiques : les fondre avec eux-mêmes les gonflerait de 3 dB au raccord.
 */
export function makeLoop(sr: number, seconds: number, peak: number, f: (c: Clip) => void, overlap = 0.25, tonal?: (c: Clip) => void): Clip {
  const long = new Clip(sr, seconds + overlap);
  f(long);
  const out = new Clip(sr, seconds);
  const n = out.data.length;
  const m = long.data.length - n;
  let mean = 0;
  for (let i = 0; i < n; i++) {
    let v = long.data[i];
    if (i < m) {
      const x = ((i + 0.5) / m) * (Math.PI / 2);
      v = v * Math.sin(x) + long.data[n + i] * Math.cos(x);
    }
    out.data[i] = v;
  }
  tonal?.(out);
  for (let i = 0; i < n; i++) mean += out.data[i];
  mean /= n;
  let max = 1e-9;
  for (let i = 0; i < n; i++) max = Math.max(max, Math.abs((out.data[i] -= mean)));
  for (let i = 0; i < n; i++) out.data[i] *= peak / max;
  return out;
}

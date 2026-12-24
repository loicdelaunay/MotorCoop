import { Clip, Rng } from './dsp';

/**
 * Musiques de secours : une boucle de 8 mesures par ambiance, jouée par des instruments calculés.
 * Elles ne servent que si les vraies pistes (assets/music/*.mp3) manquent ou ne se chargent pas.
 */
export const SONG_IDS = ['menu', 'garage', 'docks', 'foundry', 'skyline', 'coop'] as const;
export type SongId = (typeof SONG_IDS)[number];
/** Assez pour ces timbres doux, et un tiers de mémoire en moins. */
export const SONG_RATE = 32000;

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);
type Note = readonly [step: number, midi: number, steps: number];

/** Corde pincée (Karplus-Strong) : guitare baryton, contrebasse, selon l'étouffement. */
function string(sr: number, f: number, dur: number, bright: number, t60: number, slide = 0): Clip {
  const c = new Clip(sr, dur + 0.05);
  const rng = new Rng(Math.round(f * 7));
  const n = Math.max(4, Math.ceil((sr / f) * 1.3) + 2);
  const buf = new Float32Array(n);
  const g = Math.pow(0.001, 1 / (f * t60));
  let lp = 0;
  const period = Math.floor(sr / f);
  for (let i = 0; i < period; i++) {
    lp += (rng.bi() - lp) * bright;
    buf[i] = lp;
  }
  // position de l'attaque : retire une harmonique sur sept, comme un médiator près du chevalet
  let w = period;
  let last = 0;
  for (let i = 0; i < c.data.length; i++) {
    const t = i / sr;
    const d = (sr / f) * (1 + slide * Math.exp(-t / 0.06)) - 0.5;
    let r = w - d;
    while (r < 0) r += n;
    const k = Math.floor(r) % n;
    const x = r - Math.floor(r);
    const y = buf[k] * (1 - x) + buf[(k + 1) % n] * x;
    const v = (y + last) * 0.5 * g;
    last = y;
    buf[w % n] = v;
    w = (w + 1) % n;
    c.data[i] = y * Math.min(1, i / 40, (c.data.length - i) / (0.03 * sr));
  }
  return c;
}

/** Table de mixage du morceau : place des notes sur la grille et replie la fin sur le début. */
class Song {
  readonly step: number;
  private readonly l: Clip;
  private readonly r: Clip;
  private readonly length: number;
  private readonly cache = new Map<string, Clip>();
  readonly rng = new Rng(5);
  constructor(
    readonly sr: number,
    bpm: number,
    readonly bars: number,
    /** retard des doubles-croches paires, en part de pas : 0 = droit */
    private readonly swing = 0,
  ) {
    this.step = 60 / bpm / 4;
    this.length = Math.round(this.step * 16 * bars * sr);
    this.l = new Clip(sr, this.length / sr + 3);
    this.r = new Clip(sr, this.length / sr + 3);
  }
  at(bar: number, step: number): number {
    return (bar * 16 + step + (step % 4 === 2 ? this.swing : 0)) * this.step;
  }
  /** Pose un son ; `key` évite de recalculer une note déjà jouée. */
  put(t: number, gain: number, pan: number, key: string, make: () => Clip): void {
    let c = this.cache.get(key);
    if (!c) this.cache.set(key, (c = make()));
    const a = ((pan + 1) * Math.PI) / 4;
    this.l.add(c, t, gain * Math.cos(a) * 1.2);
    this.r.add(c, t, gain * Math.sin(a) * 1.2);
  }
  finish(): Float32Array[] {
    const n = this.length;
    let max = 1e-9;
    const out = [this.l, this.r].map((c) => {
      const d = c.data;
      // les résonances qui dépassent la dernière mesure reviennent sur la première : boucle parfaite
      for (let i = n; i < d.length; i++) d[i - n] += d[i];
      const o = d.slice(0, n);
      let mean = 0;
      for (const v of o) mean += v;
      mean /= n;
      for (let i = 0; i < n; i++) max = Math.max(max, Math.abs((o[i] -= mean)));
      return o;
    });
    for (const o of out) for (let i = 0; i < n; i++) o[i] = Math.tanh((o[i] / max) * 1.5) * 0.88;
    return out;
  }

  // ── batterie ──
  drums(gain: number, bars: readonly number[], lines: Record<string, string>): void {
    for (const b of bars)
      for (const [kind, line] of Object.entries(lines))
        for (let s = 0; s < 16; s++) {
          const ch = line[s];
          if (ch === undefined || ch === '.') continue;
          const v = ch === 'x' ? 1 : ch === 'o' ? 0.6 : 0.32;
          this.put(this.at(b, s), gain * v * (0.92 + this.rng.next() * 0.16), DRUM_PAN[kind] ?? 0, `d:${kind}`, () => drum(this.sr, kind));
        }
  }
  // ── instruments à hauteur ──
  notes(bar: number, gain: number, pan: number, kind: Voice, list: readonly Note[]): void {
    for (const [s, m, len] of list) this.put(this.at(bar, s), gain, pan, `${kind}:${m}:${len}`, () => voice(this.sr, kind, hz(m), len * this.step));
  }
}

const DRUM_PAN: Record<string, number> = { hat: 0.3, open: 0.3, brush: -0.2, anvil: -0.35, tick: 0.45, tock: -0.45, tom: -0.15, can: 0.4 };
function drum(sr: number, kind: string): Clip {
  const r = new Rng(kind.charCodeAt(0) * 13 + kind.length);
  const c = new Clip(sr, kind === 'anvil' ? 1.1 : kind === 'crash' ? 1.8 : 0.5);
  switch (kind) {
    case 'kick':
      return c.sweep(0, 0.95, { f0: 170, f1: 48, glide: 0.028, t60: 0.34, drive: 0.25 }).burst(0, 0.16, { t60: 0.015, type: 'band', f: 2600 }, r);
    case 'snare':
      return c.modes(0, 0.4, [[186, 0.14, 1], [331, 0.1, 0.7]]).burst(0, 0.5, { t60: 0.2, type: 'high', f: 1500 }, r);
    case 'brush':
      return c.burst(0, 0.32, { t60: 0.16, attack: 0.018, type: 'band', f: 3300, q: 0.6 }, r);
    case 'hat':
      return c.burst(0, 0.26, { t60: 0.055, type: 'high', f: 7200 }, r);
    case 'open':
      return c.burst(0, 0.24, { t60: 0.3, type: 'high', f: 6500 }, r);
    case 'tom':
      return c.sweep(0, 0.85, { f0: 190, f1: 88, glide: 0.05, t60: 0.4 }).burst(0, 0.1, { t60: 0.03, type: 'low', f: 1500 }, r);
    case 'anvil':
      return c.modes(0, 0.22, [[618, 0.5, 0.6], [1248, 0.7, 0.8], [1897, 0.8, 1], [2722, 0.6, 0.6]]).burst(0, 0.15, { t60: 0.03, type: 'high', f: 2500 }, r);
    case 'can':
      return c.modes(0, 0.4, [[402, 0.16, 1], [731, 0.13, 0.8], [1180, 0.1, 0.6], [2060, 0.06, 0.4]]);
    case 'tick':
      return c.modes(0, 0.4, [[1900, 0.03, 1], [3100, 0.02, 0.6]]);
    case 'tock':
      return c.modes(0, 0.45, [[1180, 0.045, 1], [2050, 0.03, 0.5]]);
    default:
      return c.burst(0, 0.3, { t60: 1.5, type: 'high', f: 4200 }, r);
  }
}

type Voice = 'guitar' | 'slide' | 'upright' | 'fuzz' | 'sub' | 'keys' | 'pad' | 'whistle' | 'clarinet' | 'arp' | 'brass' | 'organ';
function voice(sr: number, kind: Voice, f: number, d: number): Clip {
  switch (kind) {
    case 'guitar':
      return string(sr, f, Math.max(d, 0.25) + 0.25, 0.75, 1.6);
    case 'slide':
      return string(sr, f, Math.max(d, 0.4) + 0.4, 0.5, 2.6, 0.09);
    case 'upright':
      return string(sr, f, d + 0.12, 0.28, 1.1).filter('low', 900);
    case 'fuzz':
      return string(sr, f, d + 0.04, 0.6, 2.2).crush(5).filter('low', 1500);
    case 'sub':
      return new Clip(sr, d + 0.05).tone(0, 0.55, { f, dur: d, harmonics: [1, 0.5, 0.34, 0.24, 0.16, 0.1], attack: 0.006, release: 0.04, t60: 1.6 });
    case 'keys': {
      // piano électrique : une lame douce et un petit marteau aigu qui s'éteint vite
      const c = new Clip(sr, d + 0.5);
      return c.tone(0, 0.3, { f, dur: d + 0.45, harmonics: [1, 0.22, 0.06, 0.03], attack: 0.004, release: 0.35, t60: 2.4 }).modes(0, 0.06, [[f * 7.02, 0.25, 1], [f * 14.1, 0.08, 0.4]]);
    }
    case 'pad':
      return new Clip(sr, d + 0.6)
        .tone(0, 0.12, { f: f * 0.9975, dur: d + 0.55, harmonics: [1, 0.6, 0.45, 0.25, 0.18, 0.1, 0.06], attack: 0.35, release: 0.6 })
        .tone(0, 0.12, { f: f * 1.0025, dur: d + 0.55, harmonics: [1, 0.6, 0.45, 0.25, 0.18, 0.1, 0.06], attack: 0.35, release: 0.6 });
    case 'whistle':
      return new Clip(sr, d + 0.1).tone(0, 0.24, { f, dur: d + 0.05, harmonics: [1, 0.05, 0.02], attack: 0.04, release: 0.09, vib: 0.007, vibHz: 5.4 });
    case 'clarinet':
      return new Clip(sr, d + 0.1).tone(0, 0.26, { f, dur: d * 0.92, harmonics: [1, 0.06, 0.62, 0.08, 0.34, 0.06, 0.16, 0.03, 0.07], attack: 0.025, release: 0.05, vib: 0.003 });
    case 'arp':
      return new Clip(sr, d + 0.2).tone(0, 0.24, { f, dur: d + 0.15, harmonics: [1, 0.55, 0.4, 0.3, 0.2, 0.14, 0.1, 0.06], attack: 0.003, release: 0.1, t60: 0.5 });
    case 'brass':
      return new Clip(sr, d + 0.15).tone(0, 0.3, { f, dur: d + 0.05, harmonics: [0.7, 1, 0.8, 0.55, 0.36, 0.22, 0.14, 0.08], attack: 0.035, release: 0.1 });
    case 'organ':
      return new Clip(sr, d + 0.1).tone(0, 0.13, { f, dur: d, harmonics: [1, 0.7, 0.5, 0.4, 0.1, 0.25, 0, 0.2], attack: 0.03, release: 0.08, vib: 0.004, vibHz: 6.2 });
  }
}

const ALL8 = [0, 1, 2, 3, 4, 5, 6, 7];
const chord = (root: number, shape: readonly number[]): number[] => shape.map((s) => root + s);

const SONGS: Record<SongId, (sr: number) => Float32Array[]> = {
  // quai au crépuscule : blues traînant en mi
  menu(sr) {
    const s = new Song(sr, 84, 8, 0.66);
    const roots = [40, 40, 45, 40, 47, 45, 40, 47];
    s.drums(0.5, ALL8, { kick: 'x.....o.x.......', brush: '..o.x...o.o.x...', tick: '....o.......o...' });
    s.drums(0.4, [3, 7], { can: '..........o...x.' });
    roots.forEach((r, b) => {
      s.notes(b, 0.62, 0, 'upright', [[0, r, 3], [4, r + 7, 3], [8, r + 10, 3], [12, r + 7, 2], [14, r + (b % 2 ? 4 : 5), 2]]);
      for (const n of chord(r + 24, [0, 4, 10])) s.notes(b, 0.5, -0.35, 'organ', [[2, n, 1.4], [6, n, 1.4], [10, n, 4]]);
    });
    const lick: Note[][] = [
      [[2, 64, 3], [6, 67, 2], [8, 69, 5]], [[0, 70, 2], [2, 69, 2], [4, 67, 6]], [[2, 69, 3], [6, 72, 2], [8, 74, 6]], [[4, 71, 2], [6, 69, 2], [8, 67, 2], [10, 64, 5]],
      [[2, 71, 3], [6, 74, 6]], [[0, 73, 2], [2, 72, 2], [4, 69, 6]], [[2, 67, 2], [4, 69, 2], [6, 70, 2], [8, 71, 6]], [[6, 66, 2], [8, 63, 6]],
    ];
    lick.forEach((l, b) => s.notes(b, 0.5, 0.25, 'slide', l));
    return s.finish();
  },
  // atelier : accords ronds, sifflotement
  garage(sr) {
    const s = new Song(sr, 92, 8, 0.4);
    const prog: [number, number[]][] = [[41, [0, 4, 7, 11, 14]], [40, [0, 3, 7, 10, 14]], [38, [0, 3, 7, 10, 14]], [36, [0, 4, 7, 11, 14]]];
    s.drums(0.5, ALL8, { kick: 'x......o..x.....', snare: '....o..-....o...', hat: 'o-o-o-o-o-o-o-o-', tock: '..........-..-..' });
    for (const b of ALL8) {
      const [r, shape] = prog[b % 4];
      s.notes(b, 0.62, 0, 'sub', [[0, r, 5], [7, r + 7, 2], [10, r + 12, 3], [14, r + 7, 2]]);
      for (const n of chord(r + 24, shape.slice(1))) s.notes(b, 0.4, -0.2, 'keys', [[0, n, 5], [6, n, 2], [11, n, 4]]);
    }
    const tune: Note[][] = [
      [[0, 84, 4], [4, 81, 2], [6, 79, 6]], [[2, 79, 2], [4, 83, 2], [6, 86, 6]], [[0, 84, 3], [3, 81, 3], [6, 77, 6]], [[4, 76, 2], [6, 79, 8]],
      [[0, 84, 2], [2, 86, 2], [4, 88, 6]], [[2, 86, 2], [4, 83, 2], [6, 79, 6]], [[0, 81, 3], [3, 84, 3], [6, 86, 6]], [[2, 83, 2], [4, 84, 10]],
    ];
    tune.forEach((l, b) => s.notes(b, 0.5, 0.2, 'whistle', l));
    return s.finish();
  },
  // course entre les conteneurs : surf nerveux en la mineur
  docks(sr) {
    const s = new Song(sr, 128, 8);
    const roots = [45, 45, 43, 43, 41, 41, 40, 40];
    s.drums(0.62, ALL8, { kick: 'x.....x.x.......', snare: '....x..o....x...', hat: 'x.o.x.o.x.o.x.o.' });
    s.drums(0.45, [1, 3, 5], { can: '..........o.o.x.' });
    s.drums(0.6, [7], { tom: '........x.xxx.xx' });
    s.drums(0.5, [0], { crash: 'x...............' });
    roots.forEach((r, b) => {
      s.notes(b, 0.42, 0, 'fuzz', [0, 2, 4, 6, 8, 10, 12, 14].map((t) => [t, r + (t === 6 || t === 14 ? 12 : t === 10 ? 7 : 0), 1.7] as const));
      const third = b < 2 ? 3 : 4;
      for (const n of chord(r + 12, [0, 7, 12 + third])) s.notes(b, 0.3, -0.4, 'guitar', [[4, n, 1], [12, n, 1]]);
    });
    // trémolo de guitare : chaque note répétée en doubles-croches
    const line = [[69, 72], [76, 74], [74, 71], [67, 71], [72, 69], [65, 69], [68, 71], [76, 68]];
    line.forEach(([a, z], b) => {
      for (let t = 0; t < 16; t++) s.notes(b, t % 2 ? 0.24 : 0.34, 0.3, 'guitar', [[t, t < 8 ? a : z, 1]]);
    });
    return s.finish();
  },
  // fonderie : riff lourd en ré, enclumes et pistons
  foundry(sr) {
    const s = new Song(sr, 118, 8);
    s.drums(0.66, ALL8, { kick: 'x...x...x...x.o.', snare: '....x.......x...', anvil: '....o.......x..-', tock: '..o...o...o...o.' });
    s.drums(0.5, [3, 7], { tom: '..........x.x.xx' });
    s.drums(0.5, [0, 4], { crash: 'x...............' });
    const riff: Note[] = [[0, 38, 2], [2, 38, 1], [3, 41, 2], [6, 38, 2], [8, 43, 2], [10, 38, 1], [11, 44, 2], [14, 43, 2]];
    for (const b of ALL8) {
      const shift = b === 4 || b === 5 ? -2 : b === 6 ? 3 : 0;
      s.notes(b, 0.55, 0, 'fuzz', riff.map(([t, m, d]) => [t, m + shift, d] as const));
      s.notes(b, 0.3, 0, 'sub', [[0, 26 + shift + 12, 7], [8, 26 + shift + 12, 7]]);
      if (b % 2) for (const n of [50, 57, 62]) s.notes(b, 0.34, n === 57 ? -0.4 : 0.3, 'brass', [[8, n + shift, 5], [14, n + shift + 1, 2]]);
    }
    return s.finish();
  },
  // en haut du chantier : arpèges tendus en si mineur
  skyline(sr) {
    const s = new Song(sr, 134, 8);
    const prog = [[35, 3], [31, 4], [38, 4], [33, 4], [35, 3], [31, 4], [28, 3], [30, 4]];
    s.drums(0.6, ALL8, { kick: 'x...x...x...x...', hat: '..x...x...x...x.', snare: '....o.......o...' });
    s.drums(0.55, [3, 7], { tom: 'x..x..x..x..x.xx' });
    s.drums(0.5, [0, 4], { crash: 'x...............' });
    prog.forEach(([r, third], b) => {
      s.notes(b, 0.46, 0, 'sub', [0, 2, 4, 6, 8, 10, 12, 14].map((t) => [t, r + 12, 1.5] as const));
      const tones = [0, 7, 12, 12 + third, 19, 24, 19, 12 + third];
      for (let t = 0; t < 16; t++) s.notes(b, t % 4 === 0 ? 0.42 : 0.28, t % 2 ? 0.45 : -0.45, 'arp', [[t, r + 24 + tones[t % 8], 1]]);
      for (const n of chord(r + 24, [0, third, 7])) s.notes(b, 0.55, n % 2 ? 0.3 : -0.3, 'pad', [[0, n, 15]]);
    });
    const lead: Note[][] = [[[0, 78, 6], [6, 74, 2], [8, 71, 7]], [[0, 74, 6], [6, 76, 9]], [[0, 78, 6], [6, 81, 9]], [[0, 76, 6], [6, 73, 9]]];
    lead.forEach((l, b) => s.notes(b + 4, 0.3, 0.1, 'brass', l));
    return s.finish();
  },
  // entraide : la guitare demande, la clarinette répond
  coop(sr) {
    const s = new Song(sr, 104, 8, 0.3);
    const roots = [48, 45, 41, 43, 48, 45, 41, 43];
    s.drums(0.5, ALL8, { kick: 'x.......x..o....', brush: '....x.......x...', tick: 'x...x...x...x...', tock: '..o...o...o...o.' });
    roots.forEach((r, b) => {
      s.notes(b, 0.55, 0, 'upright', [[0, r - 12, 3], [6, r - 5, 2], [8, r, 3], [14, r - 5, 2]]);
      const third = r === 45 ? 3 : 4;
      for (const n of chord(r + 12, [0, third, 7])) s.notes(b, 0.3, -0.15, 'keys', [[4, n, 1], [12, n, 1]]);
    });
    const ask: Note[][] = [[[0, 64, 2], [2, 67, 2], [4, 72, 3], [8, 71, 2], [10, 67, 4]], [[0, 65, 2], [2, 69, 2], [4, 72, 3], [8, 74, 2], [10, 72, 4]]];
    const reply: Note[][] = [[[0, 76, 2], [3, 74, 1], [4, 72, 3], [8, 69, 2], [10, 72, 5]], [[0, 74, 2], [3, 71, 1], [4, 67, 3], [8, 71, 2], [10, 74, 5]]];
    for (let k = 0; k < 4; k++) {
      s.notes(k * 2, 0.6, -0.45, 'guitar', ask[k % 2]);
      s.notes(k * 2 + 1, 0.5, 0.45, 'clarinet', reply[k % 2]);
    }
    return s.finish();
  },
};

export const renderSong = (id: SongId): Float32Array[] => SONGS[id](SONG_RATE);

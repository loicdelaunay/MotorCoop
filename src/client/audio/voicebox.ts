import { Clip, Rng, Svf } from './dsp';

/**
 * Synthèse de parole minuscule, à formants : une source (cordes vocales ou souffle) sculptée par
 * trois résonances mobiles, comme une bouche. Assez pour qu'on reconnaisse « merci » ou un rire,
 * assez peu pour que ça reste un personnage de jeu.
 */
interface Phone {
  /** résonances de la bouche */
  f: readonly [number, number, number];
  /** voix, souffle dans la bouche, bruit de friction */
  v?: number;
  h?: number;
  n?: number;
  /** fréquence du bruit de friction */
  nf?: number;
  /** consonne explosive : silence puis claquement */
  stop?: boolean;
}

const PHONES = {
  a: { f: [760, 1280, 2550], v: 1 },
  an: { f: [640, 980, 2400], v: 0.85 },
  o: { f: [440, 820, 2500], v: 1 },
  ou: { f: [310, 760, 2250], v: 0.95 },
  i: { f: [285, 2250, 3000], v: 0.85 },
  e: { f: [430, 1950, 2600], v: 0.9 },
  ai: { f: [570, 1800, 2500], v: 1 },
  ae: { f: [700, 1650, 2450], v: 1 },
  eu: { f: [430, 1500, 2350], v: 0.9 },
  w: { f: [300, 640, 2200], v: 0.7 },
  l: { f: [360, 1300, 2700], v: 0.55 },
  m: { f: [250, 1050, 2150], v: 0.42 },
  ng: { f: [280, 1700, 2300], v: 0.4 },
  r: { f: [480, 1150, 2300], v: 0.45, h: 0.5 },
  h: { f: [700, 1250, 2550], h: 0.5 },
  s: { f: [320, 1700, 2600], n: 0.2, nf: 6200 },
  th: { f: [320, 1500, 2600], n: 0.11, nf: 4600 },
  t: { f: [400, 1750, 2650], n: 0.42, nf: 4200, stop: true },
  k: { f: [350, 1900, 2500], n: 0.45, nf: 2100, stop: true },
  g: { f: [280, 1500, 2300], v: 0.3, n: 0.32, nf: 1500, stop: true },
  p: { f: [320, 850, 2300], n: 0.4, nf: 900, stop: true },
  d: { f: [300, 1700, 2600], v: 0.3, n: 0.25, nf: 3400, stop: true },
  _: { f: [500, 1400, 2500] },
} satisfies Record<string, Phone>;

export type PhoneId = keyof typeof PHONES;
export interface Utterance {
  /** [phonème, durée en secondes, hauteur en Hz au début du phonème] */
  say: readonly (readonly [PhoneId, number, number])[];
  /** hauteur finale */
  end: number;
}
export interface Speaker {
  /** multiplie la hauteur et la taille de la bouche */
  pitch: number;
  mouth: number;
  /** 0..1, voix éraillée */
  rasp: number;
}

export function speak(sr: number, u: Utterance, who: Speaker, seed: number): Clip {
  const rng = new Rng(seed);
  const total = u.say.reduce((s, p) => s + p[1], 0);
  const c = new Clip(sr, total + 0.08);
  // résonances en cascade, comme dans un vrai conduit vocal : leurs niveaux relatifs tombent justes d'office
  const forms = [new Svf(sr, 500, 6), new Svf(sr, 1500, 12), new Svf(sr, 2500, 14), new Svf(sr, 3700 * who.mouth, 12)];
  const fric = new Svf(sr, 4000, 1.6);
  const size = Math.floor(total * sr);
  const tail = 0.04 * sr;
  let f: [number, number, number] = [...PHONES[u.say[0][0]].f];
  let v = 0;
  let h = 0;
  let n = 0;
  let ph = 0;
  let jitter = 1;
  let i = 0;
  let before = 0;
  const glide = 1 - Math.exp(-16 / (0.018 * sr));
  const fast = 1 - Math.exp(-1 / (0.005 * sr));

  u.say.forEach(([id, dur, hz], k) => {
    const p: Phone = PHONES[id];
    const next = k + 1 < u.say.length ? u.say[k + 1][2] : u.end;
    const len = Math.floor(dur * sr);
    // une explosive : bouche fermée (silence), puis l'air s'échappe d'un coup
    const release = p.stop ? Math.floor(len * 0.62) : 0;
    fric.set((p.nf ?? 4000) * who.mouth, 1.4);
    for (let j = 0; j < len; j++, i++) {
      const open = j >= release;
      const burst = p.stop ? (open ? Math.exp(-(j - release) / (0.011 * sr)) : 0) : 1;
      if ((i & 15) === 0) {
        for (let b = 0; b < 3; b++) {
          f[b] += (p.f[b] - f[b]) * glide;
          forms[b].set(f[b] * who.mouth, (f[b] * who.mouth) / [75, 105, 170][b]);
        }
      }
      v += ((p.stop ? (open ? 0 : (p.v ?? 0) * 0.3) : (p.v ?? 0)) - v) * fast;
      h += ((p.h ?? 0) - h) * fast;
      n += ((p.n ?? 0) * burst - n) * fast * 2;
      const pitch = (hz + ((next - hz) * j) / len) * who.pitch;
      ph += (pitch * jitter) / sr;
      if (ph >= 1) {
        ph -= 1;
        jitter = 1 + rng.bi() * (0.012 + who.rasp * 0.05);
      }
      // impulsion des cordes vocales : ouverture lente, fermeture brusque
      const glottis = ph < 0.6 ? 0.5 - 0.5 * Math.cos((Math.PI * ph) / 0.6) : ph < 0.75 ? Math.cos((Math.PI * (ph - 0.6)) / 0.3) : 0;
      const white = rng.bi();
      // la dérivée de l'onde glottale : la bouche rayonne les variations, pas la pression elle-même
      const slope = (glottis - before) * (sr / (pitch * 9));
      before = glottis;
      let y = slope * v * (1 + white * who.rasp * 0.6) + white * (h * 0.22 + v * 0.012);
      for (const r of forms) {
        r.run(y);
        y = r.low;
      }
      fric.run(white);
      c.data[i] += (y + fric.band * n * 2.2) * Math.min(1, (size - i) / tail);
    }
  });
  // les lèvres favorisent les aigus : sans ce rattrapage, « i » et « ou » se confondent
  let prev = 0;
  for (let k = 0; k < c.data.length; k++) {
    const x = c.data[k];
    c.data[k] = x - prev * 0.72;
    prev = x;
  }
  return c.finish(1, 0.03).crush(1.3).finish(0.8, 0.03);
}

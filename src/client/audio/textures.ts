import { Clip, makeLoop, Rng, Svf, type Mode } from './dsp';

/**
 * Sons continus, sous forme de boucles sans raccord. Le jeu change leur vitesse de lecture et leur
 * niveau : une boucle de roulement lue plus vite, c'est littéralement la surface qui défile plus vite.
 */
export interface LoopRecipe {
  seconds: number;
  gain: number;
  make(sr: number, rng: Rng): Clip;
}
const loop = (gain: number, seconds: number, peak: number, f: (c: Clip, rng: Rng) => void, overlap?: number, tonal?: (c: Clip) => void): LoopRecipe => ({
  gain,
  seconds,
  make: (sr, rng) => makeLoop(sr, seconds, peak, (c) => f(c, rng), overlap, tonal),
});

/** Bruit filtré continu, niveau constant quelle que soit la largeur de bande. */
function hiss(c: Clip, rng: Rng, gain: number, type: 'low' | 'band' | 'high', f: number, q = 0.707, shape?: (t: number) => number): void {
  const s = new Svf(c.sr, f, q);
  const nyq = c.sr / 2;
  const width = type === 'low' ? f * 1.1 : type === 'high' ? nyq - f : (f / q) * 1.57;
  const k = gain * 0.6 * Math.sqrt(nyq / Math.min(nyq, Math.max(20, width)));
  let a = 1;
  c.fill((t, i) => {
    s.run(rng.bi());
    if (shape && (i & 31) === 0) a = shape(t);
    return (type === 'low' ? s.low : type === 'high' ? s.high : s.band) * k * a;
  });
}
/** Grains au hasard : gravier, gouttes, crépitements. */
function grains(c: Clip, rng: Rng, perSecond: number, gain: number, f: [number, number], t60: [number, number], q = 2): void {
  const n = Math.round(perSecond * c.seconds);
  for (let i = 0; i < n; i++) {
    const g = rng.next();
    c.burst(rng.next() * c.seconds, gain * (0.15 + g * g * 0.85), { t60: rng.range(...t60), attack: 0.0006, type: 'band', f: rng.range(...f), q }, rng);
  }
}
/** Chocs réguliers : barreaux, planches, joints. `every` en secondes, à vitesse de lecture 1. */
function beats(c: Clip, rng: Rng, every: number, gain: number, modes: readonly Mode[], jitter = 0.04): void {
  for (let t = 0; t < c.seconds; t += every) {
    const k = 1 + rng.bi() * 0.03;
    c.modes(t + rng.next() * every * jitter, gain * rng.range(0.6, 1), modes.map(([f, d, a]) => [f * k, d, a * rng.range(0.6, 1)] as const));
  }
}
/** Ronflement harmonique, à passer en `tonal` : il boucle tout seul, à condition que f × durée soit entier. */
function hum(c: Clip, gain: number, f: number, harmonics: readonly number[]): void {
  c.tone(0, gain, { f, dur: c.seconds, harmonics, attack: 0, release: 0 });
}

/** Vitesse (m/s) à laquelle les boucles de roulement sont lues telles quelles. */
export const ROLL_REF = 8;

export const LOOPS = {
  // ── roulement (le mètre parcouru par seconde de boucle vaut ROLL_REF) ──
  'roll.stone': loop(0.26, 2, 0.8, (c, r) => {
    hiss(c, r, 0.4, 'band', 520, 0.6);
    hiss(c, r, 0.16, 'high', 2600);
    grains(c, r, 50, 0.3, [700, 2600], [0.006, 0.02]);
    // joints de dalle tous les 4 m : « ta-tac », roue avant puis roue arrière
    for (const t of [0.1, 0.6, 1.1, 1.6]) for (const d of [0, 0.17]) c.burst(t + d, 0.8, { t60: 0.05, type: 'low', f: 420 }, r);
  }),
  'roll.metal': loop(0.42, 2, 0.8, (c, r) => {
    hiss(c, r, 0.3, 'low', 420);
    hiss(c, r, 0.14, 'band', 1900, 0.8);
    // nervures de la tôle tous les 25 cm
    beats(c, r, 0.03125, 0.3, [[176, 0.12, 1], [312, 0.1, 0.9], [548, 0.07, 0.6], [1190, 0.04, 0.35]], 0.1);
    for (const t of [0.35, 1.45]) c.modes(t, 0.34, [[131, 0.5, 1], [243, 0.42, 0.8], [391, 0.3, 0.6]]);
  }),
  'roll.wood': loop(0.46, 2, 0.8, (c, r) => {
    hiss(c, r, 0.2, 'low', 500);
    // une planche tous les 16 cm, certaines mal clouées
    for (let t = 0, i = 0; t < c.seconds; t += 0.02, i++) {
      const loose = i % 7 === 3 ? 1.9 : 1;
      c.modes(t + r.next() * 0.003, 0.3 * loose * r.range(0.5, 1), [[162 * r.range(0.92, 1.08), 0.06, 1], [335 * r.range(0.92, 1.08), 0.045, 0.8], [690, 0.03, 0.5], [1240, 0.02, 0.3]]);
    }
  }),
  'roll.grate': loop(0.24, 2, 0.8, (c, r) => {
    // caillebotis : un barreau tous les 4 cm, le pneu chante
    beats(c, r, 0.005, 0.24, [[610, 0.03, 0.8], [1420, 0.03, 1], [2290, 0.025, 0.7], [3650, 0.015, 0.4]], 0.05);
    hiss(c, r, 0.12, 'high', 2400);
    beats(c, r, 0.25, 0.4, [[290, 0.2, 1], [874, 0.25, 0.6]]);
  }),
  'roll.dirt': loop(0.38, 2, 0.8, (c, r) => {
    hiss(c, r, 0.28, 'low', 260);
    grains(c, r, 240, 0.4, [450, 3200], [0.008, 0.035], 1.6);
    grains(c, r, 12, 0.8, [200, 500], [0.03, 0.07], 1.2);
  }),
  'roll.wet': loop(0.22, 2, 0.8, (c, r) => {
    hiss(c, r, 0.3, 'band', 3300, 0.6);
    hiss(c, r, 0.18, 'low', 500);
    grains(c, r, 70, 0.3, [1800, 6000], [0.01, 0.03]);
  }),

  // ── frottements ──
  'skid.hard': loop(0.2, 1.5, 0.8, (c, r) => {
    // le pneu colle et décolle des centaines de fois par seconde : trois hauteurs voisines, instables
    for (const [f, g] of [[742, 0.5], [1010, 0.36], [1484, 0.24]] as const) {
      let ph = 0;
      let drift = 0;
      c.fill(() => {
        drift += (r.bi() * 0.6 - drift) * 0.004;
        ph += (f * (1 + drift * 1.4)) / c.sr;
        ph -= Math.floor(ph);
        return (Math.sin(ph * 6.2832) + 0.35 * Math.sin(ph * 12.566)) * g * (0.55 + 0.45 * r.next());
      });
    }
    hiss(c, r, 0.35, 'band', 1300, 0.8);
  }),
  'skid.loose': loop(0.24, 1.5, 0.8, (c, r) => {
    hiss(c, r, 0.35, 'band', 900, 0.6);
    grains(c, r, 420, 0.42, [900, 4800], [0.005, 0.025], 1.6);
  }),
  scrape: loop(0.22, 1.5, 0.8, (c, r) => {
    // moto couchée qui glisse : métal qui broute
    hiss(c, r, 0.35, 'band', 2300, 1.2);
    for (let t = 0; t < c.seconds; t += r.range(0.008, 0.03)) c.modes(t, 0.24 * r.next(), [[690 * r.range(0.9, 1.1), 0.05, 1], [1530 * r.range(0.9, 1.1), 0.04, 0.8], [2870, 0.03, 0.6]]);
  }),
  wind: loop(0.3, 3, 0.7, (c, r) => {
    hiss(c, r, 0.55, 'low', 900);
    hiss(c, r, 0.12, 'band', 2200, 0.6);
  }, 0.6),

  // ── machines ──
  winch: loop(0.42, 2, 0.8, (c, r) => {
    // maillons sur le barbotin
    beats(c, r, 0.125, 0.4, [[820, 0.07, 1], [1510, 0.06, 0.8], [2640, 0.04, 0.5]], 0.08);
    hiss(c, r, 0.12, 'low', 700);
  }, undefined, (c) => {
    hum(c, 0.24, 50, [0.6, 1, 0.5, 0.7, 0.3, 0.4, 0.2, 0.25, 0.1, 0.15]);
    hum(c, 0.05, 418, [1, 0.4, 0.2]);
  }),
  hydro: loop(0.26, 2, 0.8, (c, r) => {
    // vérin : pompe à engrenages et huile sous pression
    hiss(c, r, 0.14, 'band', 2600, 0.7);
  }, undefined, (c) => {
    hum(c, 0.16, 156, [1, 0.7, 0.5, 0.2, 0.3, 0.1, 0.16]);
    hum(c, 0.06, 1092, [1, 0.3]);
    hum(c, 0.18, 52, [1, 0.6, 0.3]);
  }),
  creak: loop(0.3, 3, 0.8, (c, r) => {
    // grincement : la friction lâche par à-coups dont le rythme monte et descend
    const wood: Mode[] = [[418, 0.05, 1], [733, 0.045, 0.9], [1190, 0.03, 0.6], [1910, 0.02, 0.35]];
    for (let t = 0; t < c.seconds; ) {
      const slow = 0.5 + 0.5 * Math.sin(t * 2.0944 * 2 + 0.6);
      const k = 0.86 + slow * 0.3;
      c.modes(t, 0.3 * (0.35 + 0.65 * slow) * r.range(0.7, 1), wood.map(([f, d, a]) => [f * k, d, a] as const));
      t += 0.011 + (1 - slow) * 0.03 + r.next() * 0.002;
    }
  }),
  dyno: loop(0.22, 2, 0.8, () => {}, undefined, (c) => {
    // alternateur : fondamentale et raies d'encoches (la vitesse de lecture suit la charge)
    hum(c, 0.4, 110, [1, 0.5, 0.3, 0.12, 0.1, 0.42, 0.06, 0.05, 0.05, 0.04, 0.04, 0.3, 0, 0, 0, 0, 0, 0.12]);
    hum(c, 0.1, 111, [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0.5]);
  }),
  rollers: loop(0.4, 2, 0.8, (c, r) => {
    hiss(c, r, 0.4, 'low', 240);
    beats(c, r, 0.04, 0.34, [[208, 0.07, 1], [447, 0.06, 0.7], [1060, 0.03, 0.4]], 0.08);
  }),
  chain: loop(0.24, 2.4, 0.8, (c, r) => {
    for (let t = 0; t < c.seconds; t += r.range(0.03, 0.11)) c.modes(t, 0.5 * r.range(0.2, 1), [[1240 * r.range(0.9, 1.1), 0.07, 1], [2380 * r.range(0.9, 1.1), 0.05, 0.8], [3910, 0.03, 0.5]]);
  }),

  // ── dangers ──
  fire: loop(0.4, 3, 0.8, (c, r) => {
    let gust = 0.6;
    hiss(c, r, 0.5, 'low', 330, 0.8, () => (gust += (r.range(0.35, 1) - gust) * 0.05));
    hiss(c, r, 0.2, 'band', 1300, 0.6, () => gust);
    grains(c, r, 22, 0.8, [900, 4200], [0.006, 0.03]);
  }, 0.5),
  steam: loop(0.26, 2, 0.7, (c, r) => {
    hiss(c, r, 0.5, 'high', 3000);
    hiss(c, r, 0.25, 'band', 1500, 0.8);
  }),
  molten: loop(0.4, 3, 0.8, (c, r) => {
    hiss(c, r, 0.4, 'low', 180);
    // grosses bulles de métal, puis grésillement
    for (let i = 0; i < 16; i++) c.sweep(r.next() * c.seconds, 0.5 * r.range(0.3, 1), { f0: r.range(70, 130), f1: r.range(150, 300), glide: 0.05, t60: 0.14, attack: 0.02 });
    grains(c, r, 70, 0.3, [3000, 8000], [0.005, 0.02]);
  }),
  arc: loop(0.24, 2, 0.8, (c, r) => {
    grains(c, r, 60, 0.9, [2500, 9000], [0.003, 0.015], 1);
  }, undefined, (c) => hum(c, 0.3, 100, [0.4, 1, 0.3, 0.85, 0.25, 0.7, 0.2, 0.5, 0.15, 0.4, 0.1, 0.3, 0.1, 0.2])),

  // ── temps et lieux (deux versions gauche / droite pour la largeur) ──
  'rain.l': loop(0.15, 4, 0.7, (c, r) => {
    hiss(c, r, 0.3, 'high', 1800);
    hiss(c, r, 0.14, 'low', 900);
    grains(c, r, 130, 0.5, [1500, 7000], [0.004, 0.018], 3);
  }, 0.5),
  'rain.r': loop(0.15, 4.6, 0.7, (c, r) => {
    hiss(c, r, 0.3, 'high', 1800);
    hiss(c, r, 0.14, 'low', 900);
    grains(c, r, 130, 0.5, [1500, 7000], [0.004, 0.018], 3);
  }, 0.5),
  // clapot contre le quai : deux houles de périodes différentes
  sea: loop(0.2, 8, 0.8, (c, r) => {
    hiss(c, r, 0.5, 'low', 420, 0.707, (t) => 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin((t * 6.2832) / 4), 2));
    hiss(c, r, 0.16, 'band', 1500, 0.6, (t) => Math.pow(0.5 + 0.5 * Math.sin((t * 6.2832) / 4 - 0.7), 3));
    for (let i = 0; i < 9; i++) c.sweep(r.next() * c.seconds, 0.24 * r.range(0.4, 1), { f0: r.range(180, 260), f1: r.range(320, 520), glide: 0.06, t60: 0.12, attack: 0.015 });
  }, 1),
  furnace: loop(0.42, 5, 0.8, (c, r) => {
    let flick = 0.7;
    hiss(c, r, 0.6, 'low', 110, 0.9, () => (flick += (r.range(0.5, 1) - flick) * 0.03));
    hiss(c, r, 0.1, 'band', 480, 0.7, () => flick);
  }, 0.8, (c) => hum(c, 0.05, 50, [0.5, 1, 0.3, 0.6])),
  // vent en altitude : il siffle dans les câbles
  gust: loop(0.2, 9, 0.8, (c, r) => {
    hiss(c, r, 0.4, 'low', 380, 0.707, (t) => 0.45 + 0.55 * Math.sin((t * 6.2832) / 9) ** 2);
    const s = new Svf(c.sr, 700, 9);
    c.fill((t, i) => {
      if ((i & 31) === 0) s.set(640 + 260 * Math.sin((t * 6.2832) / 4.5) + 90 * Math.sin((t * 6.2832) / 1.5), 9);
      s.run(r.bi());
      return s.band * 1.6 * (0.3 + 0.7 * Math.sin((t * 6.2832) / 9 + 0.4) ** 2);
    });
  }, 1),
} satisfies Record<string, LoopRecipe>;

export type LoopId = keyof typeof LOOPS;

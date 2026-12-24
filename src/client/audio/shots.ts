import { Clip, Rng, type Mode } from './dsp';
import { speak, type Speaker, type Utterance } from './voicebox';

/** Bruitages ponctuels. Chaque recette rend une prise prête à jouer ; `v` est le numéro de variante. */
export interface Recipe {
  /** nombre de variantes, tirées au hasard à la lecture (2 = une par joueur pour les voix et klaxons) */
  variants: number;
  /** niveau de lecture, réglé à l'oreille… et au vumètre */
  gain: number;
  make(sr: number, rng: Rng, v: number): Clip;
}

const shot = (gain: number, variants: number, make: Recipe['make']): Recipe => ({ gain, variants, make });
/** Décline une liste de résonances : aucun choc réel ne sonne deux fois exactement pareil. */
const vary = (list: readonly Mode[], rng: Rng, k = 1, spread = 0.05, ring = 1): Mode[] =>
  list.map(([f, t, a]) => [f * k * (1 + rng.bi() * spread), t * ring * (1 + rng.bi() * 0.2), a * (1 + rng.bi() * 0.3)] as const);

// Signatures acoustiques des matières
const SHEET: Mode[] = [[186, 0.9, 1], [297, 0.75, 0.8], [402, 0.7, 0.75], [533, 0.55, 0.6], [718, 0.45, 0.5], [1130, 0.32, 0.4], [1870, 0.2, 0.28], [2950, 0.12, 0.18]];
const TIMBER: Mode[] = [[148, 0.17, 1], [268, 0.14, 0.9], [436, 0.1, 0.7], [702, 0.07, 0.5], [1150, 0.05, 0.35]];
const BARS: Mode[] = [[874, 0.42, 0.8], [1423, 0.38, 1], [2291, 0.3, 0.7], [3374, 0.2, 0.5], [4716, 0.14, 0.3]];
const DRUM: Mode[] = [[171, 0.85, 1], [319, 0.7, 0.9], [512, 0.55, 0.7], [744, 0.42, 0.5], [1086, 0.3, 0.35], [1640, 0.2, 0.22]];
const GIRDER: Mode[] = [[122, 0.7, 1], [337, 0.6, 0.8], [660, 0.5, 0.7], [1091, 0.4, 0.5], [1629, 0.3, 0.35], [2275, 0.2, 0.2]];
const ANVIL: Mode[] = [[612, 0.7, 0.5], [1236, 1.1, 0.7], [1893, 1.3, 1], [2714, 1, 0.7], [3982, 0.6, 0.4], [5210, 0.35, 0.25]];
const FAIRING: Mode[] = [[312, 0.08, 1], [538, 0.07, 0.8], [905, 0.05, 0.7], [1620, 0.035, 0.5], [2840, 0.025, 0.4]];

/** Tube d'acier frappé : le « carillon de chantier » qui sert à toutes les bonnes nouvelles. */
function chime(c: Clip, t: number, gain: number, f: number, t60 = 1.1): void {
  c.modes(t, gain, [[f, t60, 1], [f * 2.003, t60 * 0.7, 0.35], [f * 2.756, t60 * 0.45, 0.3], [f * 5.404, t60 * 0.2, 0.16], [f * 8.93, t60 * 0.08, 0.08]], 0.0012);
}
const BRASS = [0.55, 0.8, 1, 0.8, 0.62, 0.45, 0.32, 0.22, 0.14, 0.09];
const REED = [1, 0.12, 0.7, 0.1, 0.5, 0.08, 0.36, 0.05, 0.24, 0, 0.16, 0, 0.1];
const TRUCK = [0.8, 1, 0.85, 0.7, 0.55, 0.4, 0.3, 0.2, 0.14, 0.1];

/** Accords : do majeur 7e et 9e. J1 joue do-sol, J2 mi-si, l'équipe joue le tout. */
const C4 = 261.63;
const E4 = 329.63;
const G4 = 392;
const C5 = 523.25;
const E5 = 659.26;
const G5 = 783.99;
const B5 = 987.77;
const D6 = 1174.66;
const C6 = 1046.5;

/** J1 a la voix claire, J2 la voix grave : on sait qui parle sans regarder. */
const SPEAKERS: Speaker[] = [
  { pitch: 1.06, mouth: 1.12, rasp: 0.25 },
  { pitch: 0.72, mouth: 0.95, rasp: 0.45 },
];
type Lang = 'fr' | 'en';
type Word = 'wait' | 'go' | 'help' | 'thanks' | 'oops' | 'laugh';

const LAUGH: Utterance = {
  say: [
    ['h', 0.05, 330], ['a', 0.1, 330], ['h', 0.06, 300], ['a', 0.1, 310], ['h', 0.06, 280], ['a', 0.1, 285],
    ['h', 0.06, 255], ['a', 0.1, 262], ['h', 0.07, 230], ['a', 0.17, 236],
  ],
  end: 190,
};
const GO: Utterance = { say: [['g', 0.07, 215], ['o', 0.13, 235], ['ou', 0.05, 240], ['g', 0.075, 240], ['o', 0.2, 285], ['ou', 0.08, 300]], end: 250 };
const OOPS: Utterance = { say: [['ou', 0.2, 300], ['p', 0.11, 215], ['s', 0.17, 200]], end: 190 };
const WORDS: Record<Lang, Record<Word, Utterance>> = {
  fr: {
    // « attends ! » : la seconde syllabe tombe, comme quand on retient quelqu'un
    wait: { say: [['a', 0.11, 262], ['t', 0.09, 268], ['an', 0.34, 275]], end: 172 },
    go: GO,
    // « à l'aide ! »
    help: { say: [['a', 0.11, 270], ['l', 0.07, 300], ['ai', 0.36, 420], ['d', 0.09, 300], ['eu', 0.06, 250]], end: 225 },
    // « merci ! »
    thanks: { say: [['m', 0.07, 215], ['ai', 0.11, 235], ['r', 0.07, 235], ['s', 0.1, 250], ['i', 0.22, 285]], end: 345 },
    oops: OOPS,
    laugh: LAUGH,
  },
  en: {
    wait: { say: [['w', 0.09, 215], ['ai', 0.17, 285], ['i', 0.1, 235], ['t', 0.11, 200]], end: 185 },
    go: GO,
    help: { say: [['h', 0.07, 280], ['ai', 0.24, 400], ['l', 0.1, 300], ['p', 0.12, 260]], end: 240 },
    thanks: { say: [['th', 0.1, 220], ['ae', 0.19, 275], ['ng', 0.08, 235], ['k', 0.08, 220], ['s', 0.14, 220]], end: 210 },
    oops: OOPS,
    laugh: LAUGH,
  },
};

/** Un petit motif sous chaque mot : on le reconnaît même noyé dans deux moteurs. */
function word(lang: Lang, w: Word): Recipe {
  return shot(0.54, 2, (sr, rng, v) => {
    const voice = speak(sr, WORDS[lang][w], SPEAKERS[v], 11 + v);
    const c = new Clip(sr, Math.max(voice.seconds, 0.5) + 0.5);
    c.add(voice, 0.03);
    const k = v === 0 ? 1 : 0.75;
    if (w === 'wait') {
      c.modes(0, 0.3, vary(TIMBER, rng, 3 * k), 0.0005).modes(0.13, 0.3, vary(TIMBER, rng, 3 * k), 0.0005);
    } else if (w === 'go') {
      chime(c, 0.02, 0.09, G5 * k, 0.4);
      chime(c, 0.25, 0.12, C6 * k, 0.6);
    } else if (w === 'help') {
      // coup de sifflet à roulette
      c.tone(0, 0.09, { f: 2350 * k, dur: 0.2, harmonics: [1, 0.15], vib: 0.05, vibHz: 34, attack: 0.01, release: 0.04 });
      c.tone(0.6, 0.09, { f: 2350 * k, dur: 0.3, harmonics: [1, 0.15], vib: 0.05, vibHz: 34, attack: 0.01, release: 0.08 });
    } else if (w === 'thanks') {
      chime(c, 0.32, 0.1, E5 * 2 * k, 0.6);
      chime(c, 0.44, 0.1, G5 * 2 * k, 0.7);
    } else if (w === 'oops') {
      c.sweep(0, 0.2, { f0: 620 * k, f1: 190 * k, glide: 0.12, t60: 0.4 });
    }
    return c.finish(0.85, 0.08);
  });
}

const landing = (hard: boolean): Recipe =>
  shot(hard ? 0.95 : 0.85, 3, (sr, rng) => {
    const c = new Clip(sr, hard ? 0.75 : 0.4);
    if (!hard) {
      c.sweep(0, 0.6, { f0: 170, f1: 76, glide: 0.03, t60: 0.2 });
      c.burst(0, 1, { t60: 0.08, type: 'low', f: 620 }, rng);
      c.burst(0.004, 0.55, { t60: 0.1, type: 'band', f: 1250, fEnd: 700, q: 1.1 }, rng);
      // la suspension qui se tasse
      c.burst(0.02, 0.3, { t60: 0.16, attack: 0.04, type: 'band', f: 380, fEnd: 240, q: 2 }, rng);
      return c.finish(0.85);
    }
    c.sweep(0, 1, { f0: 140, f1: 44, glide: 0.05, t60: 0.45, drive: 0.5 });
    c.burst(0, 0.9, { t60: 0.16, type: 'low', f: 1500, fEnd: 260 }, rng);
    // talonnage : la fourche arrive en butée, le métal parle
    c.modes(0.03, 0.42, vary([[405, 0.2, 1], [872, 0.16, 0.8], [1394, 0.12, 0.7], [2290, 0.08, 0.5], [3600, 0.05, 0.3]], rng));
    c.burst(0.03, 0.4, { t60: 0.03, type: 'high', f: 1800 }, rng);
    for (let i = 0; i < 7; i++) {
      // la chaîne fouette le bras oscillant
      const t = 0.07 + i * 0.045 + rng.next() * 0.02;
      c.modes(t, 0.14 * (1 - i / 8), vary([[2650, 0.04, 1], [3880, 0.03, 0.8], [5400, 0.02, 0.5]], rng, 1, 0.12));
    }
    c.burst(0.09, 0.2, { t60: 0.28, attack: 0.05, type: 'band', f: 520, fEnd: 260, q: 1.5 }, rng);
    return c.crush(1.4).finish(0.95);
  });

const tap = (gain: number, make: (c: Clip, rng: Rng) => void, seconds: number): Recipe =>
  shot(gain, 3, (sr, rng) => {
    const c = new Clip(sr, seconds);
    make(c, rng);
    return c.finish(0.85, 0.05);
  });

const horn = (gain: number, make: (sr: number, k: number, rng: Rng) => Clip): Recipe =>
  shot(gain, 2, (sr, rng, v) => make(sr, v === 0 ? 1.06 : 0.92, rng));

/** Une note de cuivre, avec l'attaque qui « monte » dans la note. */
const brass = (c: Clip, t: number, g: number, f: number, dur: number, vib = 0): void => {
  c.tone(t, g, { f, dur, harmonics: BRASS, attack: 0.025, release: 0.09, vib, vibHz: 5.2, bend: (x) => 1 - 0.035 * Math.exp((-x * dur) / 0.02) });
};

export const SHOTS = {
  'land.soft': landing(false),
  'land.hard': landing(true),

  'hit.stone': tap(0.6, (c, r) => c.burst(0, 1, { t60: 0.06, type: 'band', f: 1700, q: 0.8 }, r).burst(0, 0.7, { t60: 0.05, type: 'low', f: 500 }, r), 0.16),
  'hit.metal': tap(0.6, (c, r) => c.modes(0, 0.5, vary(SHEET, r)).burst(0, 0.7, { t60: 0.05, type: 'band', f: 1300, q: 0.7 }, r), 1),
  'hit.wood': tap(0.8, (c, r) => c.modes(0, 0.8, vary(TIMBER, r)).burst(0, 0.5, { t60: 0.03, type: 'band', f: 1100 }, r), 0.3),
  'hit.grate': tap(0.4, (c, r) => {
    c.modes(0, 0.4, vary(BARS, r)).burst(0, 0.4, { t60: 0.04, type: 'high', f: 1500 }, r);
    c.modes(0.055, 0.2, vary(BARS, r)).modes(0.1, 0.1, vary(BARS, r));
  }, 0.55),
  'hit.dirt': tap(0.65, (c, r) => {
    c.burst(0, 1, { t60: 0.13, type: 'low', f: 520 }, r);
    for (let i = 0; i < 14; i++) c.burst(0.01 + r.next() * 0.22, 0.3 * r.next(), { t60: 0.015, type: 'band', f: r.range(900, 3200), q: 2 }, r);
  }, 0.34),
  'hit.wet': tap(0.5, (c, r) => {
    c.burst(0, 0.8, { t60: 0.3, attack: 0.012, type: 'band', f: 1100, fEnd: 3400, q: 0.7 }, r);
    for (let i = 0; i < 9; i++) c.sweep(0.05 + r.next() * 0.35, 0.12 * r.next(), { f0: r.range(700, 1500), f1: r.range(1600, 2600), glide: 0.02, t60: 0.05 });
  }, 0.55),

  crash: shot(0.95, 3, (sr, rng) => {
    const c = new Clip(sr, 1.25);
    c.sweep(0, 1, { f0: 155, f1: 42, glide: 0.06, t60: 0.5, drive: 0.6 });
    c.burst(0, 0.95, { t60: 0.3, type: 'low', f: 3600, fEnd: 380 }, rng);
    c.modes(0, 0.35, vary(SHEET, rng, 1.6, 0.08, 0.35));
    // carénages qui craquent
    for (let i = 0; i < 6; i++) c.burst(rng.next() * 0.13, 0.6 * rng.range(0.4, 1), { t60: 0.035, type: 'band', f: rng.range(1500, 3600), q: 2 }, rng);
    // la moto culbute : quelques coups de plus en plus espacés et faibles
    let t = 0.17;
    for (let i = 0; i < 5; i++) {
      const g = 0.5 * Math.pow(0.68, i);
      c.modes(t, g, rng.next() < 0.5 ? vary(FAIRING, rng, rng.range(0.9, 1.5), 0.1, 1.6) : vary(SHEET, rng, rng.range(1.2, 2.2), 0.1, 0.28));
      c.burst(t, g * 0.8, { t60: 0.05, type: 'low', f: 1400 }, rng);
      t += rng.range(0.09, 0.19);
    }
    c.burst(0.1, 0.16, { t60: 0.5, hold: 0.15, attack: 0.05, type: 'band', f: 2100, fEnd: 1300, q: 1.2 }, rng);
    return c.crush(1.5).finish(0.95, 0.1);
  }),
  // la réaction du pilote, jamais douloureuse : « ouf », « aïe », « oh là »
  oof: shot(0.42, 6, (sr, _rng, v) => {
    const lines: Utterance[] = [
      { say: [['h', 0.03, 300], ['ou', 0.15, 300], ['th', 0.13, 160]], end: 140 },
      { say: [['a', 0.13, 400], ['i', 0.15, 330], ['eu', 0.05, 210]], end: 180 },
      { say: [['o', 0.16, 330], ['l', 0.05, 250], ['a', 0.17, 240]], end: 150 },
    ];
    return speak(sr, lines[v % 3], SPEAKERS[v < 3 ? 0 : 1], 31 + v);
  }),
  // les dockers qui regardent : « ooooh »
  crowd: shot(0.2, 2, (sr, rng, v) => {
    const c = new Clip(sr, 2.1);
    for (let i = 0; i < 11; i++) {
      const p = rng.range(120, 265);
      const d = rng.range(0.5, 0.85);
      const u: Utterance = { say: [[v === 0 ? 'o' : 'a', 0.14, p], ['o', d, p * rng.range(1.05, 1.2)], ['ou', 0.25, p * 0.85]], end: p * 0.7 };
      c.add(speak(sr, u, { pitch: 1, mouth: rng.range(0.88, 1.15), rasp: 0.5 }, 50 + i), rng.next() * 0.16, rng.range(0.4, 1));
    }
    return c.filter('low', 2600).room(1.1, 0.4).finish(0.8, 0.3);
  }),

  respawn: shot(0.6, 1, (sr, rng) => {
    const c = new Clip(sr, 0.95);
    c.burst(0, 0.6, { t60: 0.16, attack: 0.3, type: 'band', f: 320, fEnd: 3000, q: 1.6 }, rng);
    c.modes(0.32, 0.4, vary(GIRDER, rng, 1.5)).sweep(0.32, 0.6, { f0: 130, f1: 70, glide: 0.03, t60: 0.18 });
    chime(c, 0.34, 0.16, C5, 0.4);
    chime(c, 0.42, 0.18, G5, 0.5);
    return c.finish(0.85, 0.1);
  }),

  'cp.0': shot(0.52, 1, (sr) => {
    const c = new Clip(sr, 1.2);
    chime(c, 0, 0.5, C5, 0.9);
    chime(c, 0.085, 0.55, G5, 1);
    return c.finish(0.8, 0.1);
  }),
  'cp.1': shot(0.44, 1, (sr) => {
    const c = new Clip(sr, 1.2);
    chime(c, 0, 0.5, E5, 0.9);
    chime(c, 0.085, 0.55, B5, 1);
    return c.finish(0.8, 0.1);
  }),
  // les deux motifs réunis, plus la basse et la neuvième : jaune + bleu = vert
  'cp.team': shot(0.82, 1, (sr, rng) => {
    const c = new Clip(sr, 2.4);
    c.sweep(0, 0.7, { f0: 170, f1: 65, glide: 0.04, t60: 0.35 });
    c.modes(0, 0.2, vary(GIRDER, rng));
    c.tone(0, 0.16, { f: C4 / 2, dur: 1.9, harmonics: [1, 0.6, 0.35, 0.2, 0.1], attack: 0.03, release: 0.9 });
    for (const f of [C4, E4, G4]) c.tone(0.02, 0.07, { f, dur: 1.8, harmonics: [1, 0.5, 0.4, 0.2, 0.12, 0.06], attack: 0.06, release: 1, vib: 0.003 });
    [C5, E5, G5, B5, D6].forEach((f, i) => chime(c, i * 0.06, 0.3, f, 1.7));
    chime(c, 0.38, 0.14, C6 * 2, 1.2);
    return c.finish(0.9, 0.4);
  }),

  count: shot(0.75, 1, (sr, rng) => {
    const c = new Clip(sr, 0.5);
    c.tone(0, 0.5, { f: 440, dur: 0.17, harmonics: REED, attack: 0.003, release: 0.05 });
    c.modes(0, 0.3, vary(GIRDER, rng, 1.2)).sweep(0, 0.6, { f0: 150, f1: 75, glide: 0.03, t60: 0.16 });
    return c.finish(0.8, 0.05);
  }),
  go: shot(0.46, 1, (sr, rng) => {
    const c = new Clip(sr, 1.25);
    c.tone(0, 0.4, { f: 880, dur: 0.5, harmonics: REED, attack: 0.003, release: 0.12 });
    for (const f of [440, 554.4, 659.3]) c.tone(0.01, 0.28, { f, dur: 0.72, harmonics: TRUCK, attack: 0.015, release: 0.18 });
    c.burst(0, 0.5, { t60: 0.5, type: 'high', f: 3800 }, rng);
    c.sweep(0, 0.9, { f0: 180, f1: 58, glide: 0.04, t60: 0.35 });
    return c.crush(1.2).finish(0.9, 0.1);
  }),
  finish: shot(0.85, 1, (sr, rng) => {
    const c = new Clip(sr, 2.6);
    [G4, C5, E5].forEach((f, i) => brass(c, i * 0.115, 0.3, f, 0.14));
    for (const [f, g] of [[C4, 0.2], [E4, 0.18], [G4, 0.18], [G5, 0.26], [C5, 0.2]] as const) brass(c, 0.345, g, f, 1.15, 0.004);
    c.tone(0.345, 0.4, { f: C4 / 2, dur: 1.2, harmonics: [1, 0.7, 0.4, 0.2], attack: 0.02, release: 0.4 });
    c.sweep(0.345, 0.9, { f0: 170, f1: 55, glide: 0.04, t60: 0.4 });
    c.burst(0.345, 0.35, { t60: 1.5, type: 'high', f: 4800 }, rng);
    [C6, G5 * 2, C6 * 2].forEach((f, i) => chime(c, 0.5 + i * 0.09, 0.12, f, 1.3));
    return c.room(1.2, 0.18).finish(0.92, 0.4);
  }),
  flip: shot(0.34, 1, (sr, rng) => {
    const c = new Clip(sr, 1);
    c.burst(0, 0.5, { t60: 0.2, attack: 0.09, type: 'band', f: 500, fEnd: 2600, q: 1.4 }, rng);
    [G5, B5, D6, G5 * 2].forEach((f, i) => chime(c, 0.05 + i * 0.05, 0.3, f, 0.6));
    return c.finish(0.8, 0.1);
  }),

  'plate.on': shot(0.75, 1, (sr, rng) => {
    const c = new Clip(sr, 0.8);
    c.sweep(0, 0.9, { f0: 145, f1: 72, glide: 0.025, t60: 0.17 }).modes(0, 0.35, vary(GIRDER, rng, 1.3));
    c.burst(0.03, 0.3, { t60: 0.12, attack: 0.01, type: 'band', f: 3400, fEnd: 2200, q: 1 }, rng);
    c.modes(0.055, 0.25, [[2700, 0.03, 1], [4300, 0.02, 0.6]]);
    chime(c, 0.07, 0.17, E5, 0.4);
    chime(c, 0.14, 0.2, B5, 0.55);
    return c.finish(0.85, 0.05);
  }),
  'plate.off': shot(0.55, 1, (sr, rng) => {
    const c = new Clip(sr, 0.6);
    c.modes(0, 0.3, vary(GIRDER, rng, 1.6)).sweep(0, 0.6, { f0: 95, f1: 130, glide: 0.03, t60: 0.12 });
    chime(c, 0.02, 0.2, B5, 0.3);
    chime(c, 0.09, 0.18, E5, 0.35);
    return c.finish(0.8, 0.05);
  }),

  bump: shot(0.95, 3, (sr, rng) => {
    const c = new Clip(sr, 0.5);
    c.sweep(0, 0.9, { f0: 190, f1: 75, glide: 0.03, t60: 0.2, drive: 0.4 });
    c.modes(0, 0.5, vary(FAIRING, rng)).modes(0.012, 0.25, vary(SHEET, rng, 1.8, 0.08, 0.3));
    c.burst(0, 0.6, { t60: 0.06, type: 'low', f: 2200 }, rng);
    c.modes(0.09, 0.2, vary(FAIRING, rng, 1.4));
    return c.finish(0.9, 0.05);
  }),
  'prop.crate': shot(0.85, 3, (sr, rng) => {
    const c = new Clip(sr, 0.45);
    c.modes(0, 0.8, vary(TIMBER, rng)).burst(0, 0.6, { t60: 0.05, type: 'low', f: 1300 }, rng);
    c.modes(0.035, 0.35, vary(TIMBER, rng, 1.35)).sweep(0, 0.4, { f0: 110, f1: 70, glide: 0.03, t60: 0.13 });
    return c.finish(0.88);
  }),
  'prop.block': shot(0.95, 2, (sr, rng) => {
    const c = new Clip(sr, 0.9);
    c.sweep(0, 1, { f0: 92, f1: 40, glide: 0.05, t60: 0.4, drive: 0.4 }).burst(0, 0.7, { t60: 0.14, type: 'low', f: 700, fEnd: 200 }, rng);
    c.modes(0, 0.22, vary(GIRDER, rng));
    for (let i = 0; i < 8; i++) c.burst(0.03 + rng.next() * 0.25, 0.15 * rng.next(), { t60: 0.02, type: 'band', f: rng.range(900, 2600), q: 2 }, rng);
    return c.finish(0.92);
  }),
  'prop.barrel': shot(0.6, 3, (sr, rng) => {
    const c = new Clip(sr, 1);
    c.modes(0, 0.7, vary(DRUM, rng)).burst(0, 0.5, { t60: 0.03, type: 'band', f: 1500 }, rng);
    return c.finish(0.88, 0.08);
  }),
  'prop.cart': shot(0.45, 2, (sr, rng) => {
    const c = new Clip(sr, 0.7);
    for (let i = 0; i < 5; i++) c.modes(i * rng.range(0.03, 0.06), 0.5 * Math.pow(0.7, i), vary(BARS, rng, rng.range(0.5, 0.9)));
    c.sweep(0, 0.6, { f0: 130, f1: 70, glide: 0.03, t60: 0.2 });
    return c.finish(0.85, 0.05);
  }),
  'prop.plank': shot(0.65, 3, (sr, rng) => {
    const c = new Clip(sr, 0.4);
    c.modes(0, 0.8, vary(TIMBER, rng, 2.1)).burst(0, 0.4, { t60: 0.02, type: 'band', f: 2400 }, rng);
    c.modes(0.07, 0.4, vary(TIMBER, rng, 2.4));
    return c.finish(0.85);
  }),

  'mech.start': shot(0.75, 2, (sr, rng) => {
    const c = new Clip(sr, 0.7);
    c.modes(0, 0.3, [[2400, 0.03, 1], [3900, 0.02, 0.6]]);
    c.modes(0.05, 0.4, vary(GIRDER, rng)).sweep(0.05, 0.7, { f0: 120, f1: 60, glide: 0.03, t60: 0.22 });
    c.tone(0.06, 0.12, { f: 58, dur: 0.5, harmonics: [1, 0.8, 0.6, 0.5, 0.3, 0.2], attack: 0.08, release: 0.2, bend: (t) => 0.55 + 0.45 * Math.min(1, t * 2) });
    return c.finish(0.85, 0.1);
  }),
  'mech.stop': shot(0.8, 2, (sr, rng) => {
    const c = new Clip(sr, 0.9);
    c.sweep(0, 1, { f0: 110, f1: 48, glide: 0.04, t60: 0.3 }).modes(0, 0.45, vary(GIRDER, rng, 0.9)).burst(0, 0.4, { t60: 0.06, type: 'low', f: 1500 }, rng);
    // frein à air
    c.burst(0.09, 0.22, { t60: 0.4, attack: 0.02, type: 'band', f: 4200, fEnd: 2400, q: 0.9 }, rng);
    return c.finish(0.88, 0.1);
  }),
  shift: shot(0.4, 2, (sr, rng) => {
    const c = new Clip(sr, 0.12);
    c.modes(0, 0.6, vary([[1240, 0.035, 1], [2210, 0.03, 0.8], [3650, 0.02, 0.5]], rng)).burst(0, 0.5, { t60: 0.02, type: 'low', f: 900 }, rng);
    return c.finish(0.8);
  }),
  // une chaîne qu'on rembobine : la section se remet en place
  reset: shot(0.65, 1, (sr, rng) => {
    const c = new Clip(sr, 1.5);
    for (let i = 0, t = 0; i < 15; i++) {
      c.modes(t, 0.2 + i * 0.012, vary(BARS, rng, 0.9 + i * 0.03));
      t += 0.075 - i * 0.0028;
    }
    c.burst(0.1, 0.35, { t60: 0.2, attack: 0.65, type: 'band', f: 260, fEnd: 1900, q: 1.3 }, rng);
    c.sweep(0.84, 0.9, { f0: 130, f1: 50, glide: 0.04, t60: 0.35 }).modes(0.84, 0.5, vary(GIRDER, rng));
    return c.finish(0.88, 0.1);
  }),

  // ── klaxons (variante = joueur) ──
  'horn.puce': horn(0.5, (sr, k) => {
    const c = new Clip(sr, 0.36);
    for (const t of [0, 0.15])
      c.tone(t, 0.4, { f: 655 * k, dur: 0.1, harmonics: REED, attack: 0.004, release: 0.02 }).tone(t, 0.3, { f: 824 * k, dur: 0.1, harmonics: REED, attack: 0.004, release: 0.02 });
    return c.crush(1.3).finish(0.85);
  }),
  'horn.mistral': horn(0.42, (sr, k) => {
    const c = new Clip(sr, 0.55);
    for (const f of [415, 523]) c.tone(0, 0.35, { f: f * k, dur: 0.46, harmonics: [0.7, 1, 0.8, 0.7, 0.55, 0.4, 0.3, 0.2, 0.12], attack: 0.008, release: 0.05 });
    return c.crush(1.3).finish(0.85, 0.03);
  }),
  'horn.mule': horn(0.42, (sr, k) => {
    const c = new Clip(sr, 0.9);
    for (const f of [233, 294, 349]) c.tone(0, 0.3, { f: f * k, dur: 0.72, harmonics: TRUCK, attack: 0.03, release: 0.12, bend: (t) => 1 - 0.04 * Math.exp(-t * 26) });
    return c.crush(1.5).finish(0.88, 0.05);
  }),
  // pot « pavillon » : une vraie corne de brume
  'horn.fog': horn(0.92, (sr, k, rng) => {
    const c = new Clip(sr, 2.2);
    for (const [f, g] of [[98, 0.5], [98.9, 0.35], [147, 0.18]] as const)
      c.tone(0, g, { f: f * k, dur: 1.45, harmonics: [0.7, 1, 0.95, 0.8, 0.7, 0.55, 0.42, 0.3, 0.2, 0.14, 0.09], attack: 0.07, release: 0.25, bend: (t) => 1 - 0.06 * Math.exp(-t * 14) - 0.05 * Math.max(0, t - 0.88) });
    c.burst(0, 0.12, { t60: 0.4, hold: 1.1, attack: 0.05, type: 'band', f: 700, q: 0.8 }, rng);
    return c.crush(1.6).room(1.5, 0.22).finish(0.92, 0.3);
  }),

  'say.wait.fr': word('fr', 'wait'),
  'say.go.fr': word('fr', 'go'),
  'say.help.fr': word('fr', 'help'),
  'say.thanks.fr': word('fr', 'thanks'),
  'say.oops.fr': word('fr', 'oops'),
  'say.laugh.fr': word('fr', 'laugh'),
  'say.wait.en': word('en', 'wait'),
  'say.go.en': word('en', 'go'),
  'say.help.en': word('en', 'help'),
  'say.thanks.en': word('en', 'thanks'),
  'say.oops.en': word('en', 'oops'),
  'say.laugh.en': word('en', 'laugh'),

  // ── ambiances ──
  thunder: shot(0.8, 3, (sr, rng, v) => {
    const c = new Clip(sr, 5);
    // le claquement : des dizaines d'arcs qui n'arrivent pas tous en même temps
    if (v < 2) for (let i = 0; i < 26; i++) c.burst(rng.next() * rng.next() * 0.5, rng.range(0.15, 0.6), { t60: 0.06, type: 'low', f: rng.range(1200, 5200) }, rng);
    let roll = 0;
    let aim = 1;
    let brown = 0;
    c.fill((t, i) => {
      if (i % Math.floor(sr * 0.11) === 0) aim = rng.range(0.25, 1);
      roll += (aim - roll) * 0.0004;
      brown = brown * 0.995 + rng.bi() * 0.09;
      return brown * roll * Math.min(1, t * 14) * Math.exp(-t / 1.35) * 1.6;
    });
    return c.room(2.2, 0.35).filter('low', v < 2 ? 3400 : 700).finish(0.92, 1);
  }),
  gull: shot(0.1, 3, (sr, rng) => {
    const c = new Clip(sr, 3);
    const n = 2 + Math.floor(rng.next() * 4);
    const f = rng.range(880, 1080);
    for (let i = 0, t = 0.02; i < n; i++) {
      const d = rng.range(0.2, 0.36);
      c.tone(t, 0.5, {
        f, dur: d, harmonics: [0.6, 1, 0.5, 0.34, 0.16], attack: 0.03, release: 0.09, vib: 0.02, vibHz: 28,
        bend: (x) => 0.85 + 0.75 * Math.sin(Math.min(1, x * 1.7) * Math.PI * 0.62) - 0.35 * x,
      });
      t += d + rng.range(0.07, 0.16);
    }
    return c.filter('high', 700).room(1.4, 0.45).finish(0.8, 0.4);
  }),
  shiphorn: shot(0.16, 2, (sr, rng, v) => {
    const c = new Clip(sr, 5.5);
    for (const f of v === 0 ? [87.3, 88.1] : [116.5, 146.8]) c.tone(0.05, 0.4, { f, dur: 2.7, harmonics: [0.8, 1, 0.8, 0.6, 0.4, 0.26, 0.15, 0.08], attack: 0.25, release: 0.5 });
    c.burst(0.05, 0.05, { t60: 0.5, hold: 2.2, attack: 0.2, type: 'low', f: 500 }, rng);
    return c.filter('low', 620).room(2.6, 0.5).finish(0.85, 1);
  }),
  forge: shot(0.13, 3, (sr, rng) => {
    const c = new Clip(sr, 3.2);
    const n = 1 + Math.floor(rng.next() * 3);
    for (let i = 0; i < n; i++) c.modes(0.01 + i * 0.42, 0.6 - i * 0.12, vary(ANVIL, rng, 0.8, 0.01)).sweep(0.01 + i * 0.42, 0.7, { f0: 120, f1: 55, glide: 0.03, t60: 0.25 });
    return c.filter('low', 3000).room(2.4, 0.5).finish(0.85, 0.6);
  }),
  clank: shot(0.1, 3, (sr, rng) => {
    const c = new Clip(sr, 2);
    for (let i = 0, t = 0.01; i < 4; i++) {
      c.modes(t, rng.range(0.2, 0.6), vary(BARS, rng, 1.1, 0.02));
      t += rng.range(0.12, 0.42);
    }
    return c.room(1, 0.4).finish(0.8, 0.4);
  }),
  // le brûleur qui s'allume
  ignite: shot(0.5, 2, (sr, rng) => {
    const c = new Clip(sr, 0.9);
    c.burst(0, 1, { t60: 0.5, attack: 0.05, type: 'low', f: 320, fEnd: 900 }, rng).sweep(0, 0.6, { f0: 95, f1: 45, glide: 0.08, t60: 0.35 });
    c.burst(0.02, 0.2, { t60: 0.35, attack: 0.05, type: 'band', f: 1700, q: 0.8 }, rng);
    return c.finish(0.88, 0.1);
  }),
  puff: shot(0.34, 2, (sr, rng) => {
    const c = new Clip(sr, 0.8);
    c.burst(0, 0.9, { t60: 0.5, attack: 0.01, type: 'band', f: 5200, fEnd: 2600, q: 0.7 }, rng).burst(0, 0.4, { t60: 0.08, type: 'low', f: 600 }, rng);
    return c.finish(0.8, 0.1);
  }),
  zap: shot(0.36, 3, (sr, rng) => {
    const c = new Clip(sr, 0.35);
    for (let i = 0; i < 9; i++) c.burst(rng.next() * 0.2, rng.range(0.3, 1), { t60: 0.02, type: 'high', f: 1800 }, rng);
    c.tone(0, 0.3, { f: 100, dur: 0.25, harmonics: [0.3, 1, 0.3, 0.9, 0.2, 0.7, 0.2, 0.5], release: 0.1 });
    return c.finish(0.85);
  }),

  // ── interface ──
  'ui.move': shot(0.28, 3, (sr, rng) => new Clip(sr, 0.08).modes(0, 0.7, vary([[1380, 0.04, 1], [2760, 0.02, 0.5]], rng, 1, 0.02)).finish(0.7, 0.01)),
  'ui.select': shot(0.55, 2, (sr, rng) => {
    // un coup de tampon sur la tôle
    const c = new Clip(sr, 0.28);
    c.sweep(0, 0.8, { f0: 210, f1: 92, glide: 0.018, t60: 0.1 }).modes(0, 0.4, vary([[705, 0.11, 1], [1290, 0.08, 0.7], [2210, 0.05, 0.4]], rng, 1, 0.02));
    c.burst(0, 0.4, { t60: 0.02, type: 'band', f: 1800 }, rng);
    return c.finish(0.85, 0.02);
  }),
  'ui.back': shot(0.45, 1, (sr, rng) => {
    const c = new Clip(sr, 0.24);
    c.modes(0, 0.6, [[520, 0.09, 1], [835, 0.07, 0.6]]).modes(0.06, 0.5, [[390, 0.11, 1], [640, 0.08, 0.6]]).burst(0, 0.25, { t60: 0.02, type: 'low', f: 900 }, rng);
    return c.finish(0.8, 0.02);
  }),
  'ui.error': shot(0.42, 1, (sr) => {
    const c = new Clip(sr, 0.36);
    for (const t of [0, 0.15]) c.tone(t, 0.4, { f: 148, dur: 0.11, harmonics: REED, attack: 0.004, release: 0.03 }).tone(t, 0.3, { f: 157, dur: 0.11, harmonics: REED, attack: 0.004, release: 0.03 });
    return c.finish(0.8, 0.02);
  }),
  'ui.unlock': shot(0.62, 1, (sr, rng) => {
    // la chaîne tombe, le cadenas s'ouvre
    const c = new Clip(sr, 1.9);
    for (let i = 0; i < 9; i++) c.modes(i * 0.032 + rng.next() * 0.012, 0.16 * rng.range(0.5, 1), vary(BARS, rng, 1, 0.12));
    c.modes(0.34, 0.45, vary(GIRDER, rng, 1.4)).sweep(0.34, 0.7, { f0: 150, f1: 70, glide: 0.03, t60: 0.2 });
    [C5, E5, G5, C6].forEach((f, i) => chime(c, 0.42 + i * 0.075, 0.26, f, 1.2));
    return c.finish(0.88, 0.3);
  }),
  'ui.medal': shot(0.46, 1, (sr, rng) => {
    const c = new Clip(sr, 1.9);
    c.sweep(0, 0.8, { f0: 160, f1: 70, glide: 0.03, t60: 0.2 }).burst(0, 0.3, { t60: 0.03, type: 'band', f: 2000 }, rng);
    c.modes(0, 0.5, [[1568, 1.4, 1], [1573, 1.3, 0.6], [2489, 1, 0.5], [3951, 0.7, 0.35], [5920, 0.4, 0.2]], 0.001);
    chime(c, 0.13, 0.3, C6, 1.3);
    return c.finish(0.85, 0.3);
  }),
  'ui.shutter': shot(0.55, 1, (sr, rng) => {
    const c = new Clip(sr, 0.22);
    for (const [t, k] of [[0, 1], [0.075, 0.8]] as const)
      c.burst(t, 0.8, { t60: 0.022, type: 'band', f: 3400 * k, q: 1 }, rng).modes(t, 0.4, vary([[980, 0.03, 1], [2150, 0.025, 0.8], [4300, 0.015, 0.5]], rng, k, 0.03));
    return c.finish(0.85, 0.01);
  }),

  // ── repli des jingles, tant que les musiques ne sont pas livrées ──
  victory: shot(0.6, 1, (sr, rng) => {
    const c = new Clip(sr, 4.4);
    const q = 0.15;
    ([[G4, 0, 1], [G4, 1, 1], [G4, 2, 1], [C5, 3, 3], [G4, 6, 2], [C5, 8, 2], [E5, 10, 9]] as const).forEach(([f, t, d]) => {
      brass(c, t * q, 0.28, f, d * q * 0.94, d > 4 ? 0.004 : 0);
      brass(c, t * q, 0.16, f * 0.75, d * q * 0.94);
    });
    for (const f of [C4 / 2, C4, G4]) c.tone(10 * q, 0.22, { f, dur: 1.4, harmonics: TRUCK, attack: 0.02, release: 0.4 });
    for (const t of [0, 3, 6, 8, 10]) c.sweep(t * q, 0.8, { f0: 160, f1: 55, glide: 0.04, t60: 0.3 }).burst(t * q, 0.25, { t60: t === 10 ? 1.6 : 0.2, type: 'high', f: 4500 }, rng);
    [C6, E5 * 2, G5 * 2, C6 * 2].forEach((f, i) => chime(c, 10 * q + 0.1 + i * 0.09, 0.13, f, 1.5));
    return c.room(1.4, 0.2).finish(0.9, 0.5);
  }),
  // le trombone qui se dégonfle
  defeat: shot(0.55, 1, (sr, rng) => {
    const c = new Clip(sr, 3.6);
    [233.1, 220, 207.7].forEach((f, i) => brass(c, i * 0.42, 0.4, f, 0.36, 0.006));
    c.tone(1.26, 0.42, { f: 196, dur: 1.5, harmonics: BRASS, attack: 0.03, release: 0.3, vib: 0.028, vibHz: 5, bend: (t) => 1 - 0.16 * t * t });
    for (let i = 0, t = 2.55; i < 7; i++) {
      c.sweep(t, 0.6 * Math.pow(0.86, i), { f0: 130, f1: 62, glide: 0.02, t60: 0.1, drive: 0.8 }).burst(t, 0.2, { t60: 0.04, type: 'low', f: 900 }, rng);
      t += 0.07 + i * 0.018;
    }
    return c.room(0.9, 0.18).finish(0.88, 0.3);
  }),
} satisfies Record<string, Recipe>;

export type ShotId = keyof typeof SHOTS;

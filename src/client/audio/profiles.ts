import type { BikeId } from '@shared/types';
import type { ExhaustId } from '@shared/cosmetics';

/** Tout ce qui fait le timbre d'un moteur. Lu tel quel par engine.worklet.js. */
export interface EngineProfile {
  /** un deux-temps explose à chaque tour, un quatre-temps un tour sur deux */
  strokes: 2 | 4;
  /** régimes en tr/min */
  idle: number;
  limit: number;
  /** durée (ms) de la bouffée vive à l'ouverture de l'échappement, puis de la poussée du piston */
  blow: number;
  push: number;
  /** part de la poussée lente : le « corps » du son */
  body: number;
  /** irrégularité d'une explosion à l'autre, 0..1 */
  rough: number;
  /** tubes : fréquence propre, réflexion au bout, clarté de la réflexion, niveau */
  pipes: { hz: number; refl: number; damp: number; gain: number }[];
  /** part de l'onde rayonnée en dérivée : 0 = tout le grave passe, 1 = son sec */
  radiate: number;
  /** son direct du tube, à côté des résonances du silencieux */
  direct: number;
  formants: { f: number; q: number; gain: number }[];
  /** souffle des gaz */
  noise: number;
  intake: { f: number; q: number; gain: number };
  /** résonances des ailettes et des carters */
  mech: number[];
  mechGain: number;
  /** instants des chocs mécaniques dans le cycle, 0..1 croissants */
  ticks: number[];
  whine: { teeth: number; gain: number };
  drive: number;
  /** coupure du filtre de sortie (Hz), gaz fermés et gaz ouverts */
  closed: number;
  open: number;
  /** tendance à pétarader */
  pops: number;
  gain: number;
}

/** Le comportement du régime : boîte et inertie. */
export interface GearboxSpec {
  /** vitesse (m/s) au rupteur sur chaque rapport */
  gears: number[];
  /** régime où l'embrayage patine au démarrage, en part du rupteur */
  launch: number;
  /** constantes de temps (s) de montée et de descente du régime à vide */
  up: number;
  down: number;
  /** durée d'un passage de rapport (s) */
  shift: number;
}

const BASE: Record<BikeId, EngineProfile> = {
  // 125 deux-temps : une explosion par tour, pot de détente qui chante dans l'aigu, ailettes qui tintent
  puce: {
    strokes: 2,
    idle: 1900,
    limit: 11600,
    blow: 0.26,
    push: 0.9,
    body: 0.55,
    rough: 0.34,
    pipes: [{ hz: 410, refl: 0.7, damp: 0.72, gain: 1 }],
    radiate: 0.82,
    direct: 0.45,
    formants: [
      { f: 640, q: 2.6, gain: 0.8 },
      { f: 1480, q: 3.4, gain: 1.1 },
      { f: 3150, q: 4, gain: 0.8 },
    ],
    noise: 0.5,
    intake: { f: 1050, q: 1.8, gain: 0.34 },
    mech: [3900, 5650],
    mechGain: 0.1,
    ticks: [0.12, 0.62],
    whine: { teeth: 17, gain: 0.012 },
    drive: 6,
    closed: 2600,
    open: 9500,
    pops: 0.55,
    gain: 0.5,
  },
  // 250 quatre-temps : le son « moto » plein et rond, médiums présents
  mistral: {
    strokes: 4,
    idle: 1650,
    limit: 9800,
    blow: 0.38,
    push: 1.9,
    body: 0.6,
    rough: 0.3,
    pipes: [{ hz: 172, refl: 0.68, damp: 0.5, gain: 1 }],
    radiate: 0.72,
    direct: 0.5,
    formants: [
      { f: 235, q: 1.8, gain: 0.8 },
      { f: 560, q: 2.4, gain: 1.3 },
      { f: 1350, q: 2.6, gain: 1.3 },
    ],
    noise: 0.55,
    intake: { f: 520, q: 1.5, gain: 0.42 },
    mech: [2350, 4300],
    mechGain: 0.07,
    ticks: [0.08, 0.3, 0.56, 0.78],
    whine: { teeth: 13, gain: 0.007 },
    drive: 6.5,
    closed: 1900,
    open: 7800,
    pops: 0.8,
    gain: 0.5,
  },
  // 450 longue course : peu d'explosions, chacune énorme et bien détachée
  mule: {
    strokes: 4,
    idle: 1250,
    limit: 6900,
    blow: 0.62,
    push: 3.6,
    body: 0.75,
    rough: 0.42,
    pipes: [{ hz: 88, refl: 0.6, damp: 0.34, gain: 1 }],
    radiate: 0.62,
    direct: 0.5,
    formants: [
      { f: 120, q: 1.4, gain: 0.7 },
      { f: 285, q: 2, gain: 1.5 },
      { f: 710, q: 2.2, gain: 1.7 },
    ],
    noise: 0.6,
    intake: { f: 310, q: 1.3, gain: 0.42 },
    mech: [1500, 2900],
    mechGain: 0.08,
    ticks: [0.07, 0.33, 0.55, 0.8],
    whine: { teeth: 11, gain: 0.005 },
    drive: 8,
    closed: 1500,
    open: 6000,
    pops: 1,
    gain: 0.52,
  },
};

export const GEARBOX: Record<BikeId, GearboxSpec> = {
  puce: { gears: [5.4, 9.6, 14, 18.4], launch: 0.62, up: 0.075, down: 0.2, shift: 0.07 },
  mistral: { gears: [6.4, 12, 20.4], launch: 0.5, up: 0.1, down: 0.27, shift: 0.09 },
  mule: { gears: [8.2, 15, 23.5], launch: 0.4, up: 0.15, down: 0.38, shift: 0.13 },
};

/** Le pot choisi au garage transforme le timbre, sans toucher aux régimes. */
export function engineProfile(bike: BikeId, exhaust: ExhaustId): EngineProfile {
  const b = BASE[bike];
  const pipe = b.pipes[0];
  const shift = (k: number, extra: EngineProfile['formants'] = []) => [
    ...b.formants.map((f) => ({ ...f, f: f.f * k })),
    ...extra,
  ];
  switch (exhaust) {
    case 'twin':
      // deux sorties de longueurs inégales : battement, son plus large et plus ouvert
      return {
        ...b,
        pipes: [
          { ...pipe, gain: 0.62 },
          { ...pipe, hz: pipe.hz * 1.31, gain: 0.62 },
        ],
        drive: b.drive * 1.15,
        closed: b.closed * 1.2,
        open: b.open * 1.25,
        pops: b.pops * 1.25,
      };
    case 'stack':
      // cheminée verticale de camion : tube long, creux, clapet qui claque au ralenti
      return {
        ...b,
        pipes: [{ hz: pipe.hz * 0.64, refl: Math.min(0.8, pipe.refl + 0.12), damp: pipe.damp * 0.8, gain: 1 }],
        formants: shift(0.74),
        ticks: [0.03, ...b.ticks.filter((t) => t > 0.03)],
        mech: [b.mech[0] * 0.55, b.mech[1] * 0.6],
        mechGain: b.mechGain * 1.7,
        body: b.body * 1.2,
        open: b.open * 0.85,
      };
    case 'horn':
      // pavillon de cuivre : nasal et projeté, comme une trompette bouchée
      return {
        ...b,
        pipes: [{ ...pipe, hz: pipe.hz * 0.92, refl: Math.min(0.84, pipe.refl + 0.15), damp: Math.min(1, pipe.damp * 1.35) }],
        formants: shift(1.12, [{ f: 930, q: 5, gain: 1.3 }]),
        direct: b.direct * 0.6,
        radiate: Math.min(0.9, b.radiate + 0.15),
        closed: b.closed * 1.3,
        open: b.open * 1.3,
        gain: b.gain * 1.35,
      };
    default:
      return b;
  }
}

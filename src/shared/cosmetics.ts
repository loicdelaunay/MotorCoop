import type { BikeId } from './types';

/** Peintures proposées (motos et tenues). Les deux premières sont les couleurs de joueur. */
export const PAINTS = [
  { id: 'crane', hex: 0xf2b91d, fr: 'Jaune grue', en: 'Crane yellow' },
  { id: 'tarp', hex: 0x3fa7d6, fr: 'Bleu bâche', en: 'Tarp blue' },
  { id: 'oxide', hex: 0xa63d2a, fr: 'Rouge minium', en: 'Red lead' },
  { id: 'signal', hex: 0x5fae6b, fr: 'Vert signal', en: 'Signal green' },
  { id: 'bone', hex: 0xe6dfcf, fr: 'Blanc os', en: 'Bone white' },
  { id: 'soot', hex: 0x2b2e33, fr: 'Noir suie', en: 'Soot black' },
  { id: 'rust', hex: 0xb8622b, fr: 'Rouille', en: 'Rust' },
  { id: 'plum', hex: 0x6d4a8f, fr: 'Prune', en: 'Plum' },
  { id: 'teal', hex: 0x1f7a78, fr: 'Pétrole', en: 'Petrol' },
  { id: 'pink', hex: 0xe07a9a, fr: 'Rose chewing-gum', en: 'Bubblegum' },
] as const;

export const WHEELS = ['spokes', 'mags', 'disc', 'rusty', 'neon'] as const;
export const HELMETS = ['open', 'cross', 'hardhat', 'welder', 'diver'] as const;
export const EXHAUSTS = ['stock', 'twin', 'stack', 'horn'] as const;
export const DECALS = ['none', 'stripe', 'bolt', 'flames', 'checker', 'number'] as const;
export const ACCESSORIES = ['none', 'scarf', 'cape', 'backpack', 'duck', 'antenna'] as const;
/** visages dessinés par le jeu quand on ne veut pas de webcam */
export const BUILTIN_FACES = 6;

export type WheelId = (typeof WHEELS)[number];
export type HelmetId = (typeof HELMETS)[number];
export type ExhaustId = (typeof EXHAUSTS)[number];
export type DecalId = (typeof DECALS)[number];
export type AccessoryId = (typeof ACCESSORIES)[number];

export interface PlayerLook {
  /** 1 à 14 caractères */
  name: string;
  bike: BikeId;
  /** indices dans PAINTS */
  paint: number;
  accent: number;
  suit: number;
  suitAccent: number;
  wheels: WheelId;
  exhaust: ExhaustId;
  decal: DecalId;
  /** 0..99 */
  number: number;
  helmet: HelmetId;
  accessory: AccessoryId;
  /** 0..BUILTIN_FACES-1, ou -1 = visage webcam (transmis à part, voir FaceSet) */
  face: number;
}

/**
 * Visage webcam : trois expressions du même visage, détourées, en data URL (webp ou png, 192×192).
 * Cadrage normalisé : yeux à y = 0,42, menton à y = 0,93, centre du visage à x = 0,5.
 */
export interface FaceSet {
  neutral: string;
  /** dents serrées, yeux plissés : gros efforts, réceptions */
  effort: string;
  /** bouche grande ouverte : en l'air trop longtemps, chute */
  scream: string;
}

export type Unlock =
  | { type: 'free' }
  /** nombre total de médailles, toutes couleurs */
  | { type: 'medals'; n: number }
  | { type: 'gold'; n: number }
  /** niveaux d'entraide ou mixtes terminés */
  | { type: 'coop'; n: number };

const free: Unlock = { type: 'free' };
export const UNLOCKS: {
  bike: Record<BikeId, Unlock>;
  wheels: Record<WheelId, Unlock>;
  helmet: Record<HelmetId, Unlock>;
  exhaust: Record<ExhaustId, Unlock>;
  decal: Record<DecalId, Unlock>;
  accessory: Record<AccessoryId, Unlock>;
} = {
  bike: { puce: free, mistral: free, mule: free },
  wheels: { spokes: free, mags: free, disc: { type: 'medals', n: 3 }, rusty: { type: 'medals', n: 5 }, neon: { type: 'gold', n: 4 } },
  helmet: { open: free, cross: free, hardhat: { type: 'medals', n: 2 }, welder: { type: 'coop', n: 2 }, diver: { type: 'coop', n: 4 } },
  exhaust: { stock: free, twin: { type: 'medals', n: 1 }, stack: { type: 'medals', n: 6 }, horn: { type: 'coop', n: 3 } },
  decal: { none: free, stripe: free, number: free, bolt: { type: 'medals', n: 4 }, checker: { type: 'medals', n: 7 }, flames: { type: 'gold', n: 2 } },
  accessory: { none: free, scarf: free, backpack: { type: 'coop', n: 1 }, antenna: { type: 'medals', n: 8 }, cape: { type: 'gold', n: 3 }, duck: { type: 'coop', n: 6 } },
};

export const defaultLook = (player: 0 | 1): PlayerLook => ({
  name: player === 0 ? 'Pilote 1' : 'Pilote 2',
  bike: 'mistral',
  paint: player,
  accent: 5,
  suit: player,
  suitAccent: 4,
  wheels: 'spokes',
  exhaust: 'stock',
  decal: 'stripe',
  number: player === 0 ? 7 : 42,
  helmet: 'open',
  accessory: 'none',
  face: player,
});

const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list.includes(v as T) ? (v as T) : d);
const int = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : d;

export function cleanName(v: unknown, d = 'Pilote'): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim() : '';
  return [...s].slice(0, 14).join('') || d;
}
/** Nettoie un look venu du réseau ou du stockage : ne lève jamais. */
export function sanitizeLook(v: unknown, player: 0 | 1 = 0): PlayerLook {
  const d = defaultLook(player);
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    name: cleanName(o.name, d.name),
    bike: oneOf(['puce', 'mistral', 'mule'] as const, o.bike, d.bike),
    paint: int(o.paint, 0, PAINTS.length - 1, d.paint),
    accent: int(o.accent, 0, PAINTS.length - 1, d.accent),
    suit: int(o.suit, 0, PAINTS.length - 1, d.suit),
    suitAccent: int(o.suitAccent, 0, PAINTS.length - 1, d.suitAccent),
    wheels: oneOf(WHEELS, o.wheels, d.wheels),
    exhaust: oneOf(EXHAUSTS, o.exhaust, d.exhaust),
    decal: oneOf(DECALS, o.decal, d.decal),
    number: int(o.number, 0, 99, d.number),
    helmet: oneOf(HELMETS, o.helmet, d.helmet),
    accessory: oneOf(ACCESSORIES, o.accessory, d.accessory),
    face: int(o.face, -1, BUILTIN_FACES - 1, d.face),
  };
}

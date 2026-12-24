import type { Skin, WorldId } from '@shared/types';

/** Couleurs de jeu (voir DESIGN.md, « Identité visuelle ») : le code couleur est une règle, pas une décoration. */
export const P1 = 0xf2b91d;
export const P2 = 0x3fa7d6;
export const SIGNAL = 0x5fae6b;
/** vert signal poussé vers la lumière, pour les ampoules et les câbles sous tension */
export const SIGNAL_HOT = 0x8dffa0;
export const DANGER = 0xa63d2a;
export const DANGER_HOT = 0xff4a2c;
export const PLAYER_COLORS = [P1, P2] as const;

/**
 * Peintures des conteneurs et poutres (SolidDef.paint, 0..7).
 * Volontairement sourdes : le jaune, le bleu vif et le vert signal restent réservés aux joueurs et au jeu à deux.
 */
export const CONTAINER_PAINTS = [0xb8452f, 0x2f7f83, 0xc9c6b4, 0xcf6e2c, 0x5f7a86, 0x86323f, 0x7d8052, 0x3d5478] as const;

export type RGB = readonly [number, number, number];
export const rgb = (hex: number): [number, number, number] => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
export const css = (hex: number, a = 1): string => `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;
export const mixHex = (a: number, b: number, t: number): number => {
  const c = (s: number) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (c(16) << 16) | (c(8) << 8) | c(0);
};

/** Ambiance d'un monde : tout ce que le nuanceur du relief et les décors doivent partager. */
export interface Theme {
  /** lumière du ciel (faces tournées vers le haut) et rebond (faces tournées vers le bas) */
  ambTop: RGB;
  ambBot: RGB;
  /** direction VERS la source principale (x, y, z ; z négatif = vers la caméra) */
  keyDir: RGB;
  keyCol: RGB;
  /** brume : couleur au pied des murs, et couleur du lointain */
  fog: RGB;
  fogAmount: number;
  /** reflet du ciel sur les surfaces mouillées */
  sky: RGB;
  /** halo général derrière la piste, pour détacher les silhouettes */
  haze: number;
  hazeAlpha: number;
  /** fond sous l'horizon */
  abyss: number;
  /** phares : teinte des lampes d'ambiance */
  lamp: RGB;
  /** étalonnage : voile haut / bas en teinte additive discrète */
  gradeTop: number;
  gradeBottom: number;
  /** peinture par défaut des poutres */
  beamPaint: number;
  /** poussière soulevée, à défaut de couleur propre au sol */
  dust: number;
}

const norm = (x: number, y: number, z: number): RGB => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

export const THEMES: Record<WorldId, Theme> = {
  // crépuscule : ciel pétrole, dernière bande ambrée au ras de la mer, lampes au sodium
  docks: {
    ambTop: [0.66, 0.82, 0.92],
    ambBot: [0.24, 0.3, 0.36],
    keyDir: norm(0.55, 0.62, -0.42),
    keyCol: [0.95, 0.66, 0.4],
    fog: [0.13, 0.215, 0.25],
    fogAmount: 0.85,
    sky: [0.5, 0.62, 0.66],
    haze: 0x5d7f86,
    hazeAlpha: 0.42,
    abyss: 0x0e191f,
    lamp: [1, 0.62, 0.26],
    gradeTop: 0x12303a,
    gradeBottom: 0x2a1a10,
    beamPaint: 0x8a4a34,
    dust: 0xa39b8b,
  },
  // nuit d'usine : la lumière monte du métal en fusion, liseré sarcelle venu des verrières
  foundry: {
    ambTop: [0.5, 0.62, 0.64],
    ambBot: [0.62, 0.3, 0.14],
    keyDir: norm(-0.5, 0.45, -0.55),
    keyCol: [0.95, 0.6, 0.36],
    fog: [0.34, 0.12, 0.035],
    fogAmount: 0.8,
    sky: [0.62, 0.42, 0.28],
    haze: 0x8a4a22,
    hazeAlpha: 0.38,
    abyss: 0x2a0f06,
    lamp: [1, 0.55, 0.2],
    gradeTop: 0x0c1c1e,
    gradeBottom: 0x3a1403,
    beamPaint: 0x5c4a42,
    dust: 0x8a7564,
  },
  // orage en altitude : lumière froide des projecteurs, feux rouges, ville tiède très loin dessous
  skyline: {
    ambTop: [0.62, 0.7, 0.98],
    ambBot: [0.26, 0.25, 0.36],
    keyDir: norm(-0.45, 0.6, -0.55),
    keyCol: [0.66, 0.78, 1],
    fog: [0.13, 0.135, 0.21],
    fogAmount: 0.9,
    sky: [0.52, 0.58, 0.78],
    haze: 0x66709a,
    hazeAlpha: 0.36,
    abyss: 0x0f111d,
    lamp: [0.9, 0.93, 1],
    gradeTop: 0x141a38,
    gradeBottom: 0x1c1526,
    beamPaint: 0x9c4a33,
    dust: 0x9a9aa6,
  },
};

/** Comment une matière se construit en volume et réagit à la lumière. */
export interface SkinLook {
  /** clé de texture (dossier tex/) */
  tex: string;
  /** mètres couverts par une répétition */
  m: number;
  /** profondeur : avant (vers la caméra, négatif) et arrière */
  z0: number;
  z1: number;
  /** 0..1 : brillance (reflets) */
  gloss: number;
  /** creux et bosses déduits de la texture */
  relief: number;
  /** multiplicateur de teinte (0xffffff = texture telle quelle) */
  tint: number;
  /** la bande de roulement est éclaircie d'autant */
  tread: number;
  /** lèvre avant : couleur du liseré */
  lip: number;
  /** fissures incandescentes */
  ember?: boolean;
  /** ligne de rive peinte sur la bande de roulement */
  line?: number;
}

const base = { gloss: 0.06, relief: 1, tint: 0xffffff, tread: 1.28, lip: 0xffffff } as const;
export const SKIN_LOOK: Record<Skin, SkinLook> = {
  concrete: { ...base, tex: 'concrete', m: 4, z0: -0.82, z1: 1.45, line: 0.75 },
  asphalt: { ...base, tex: 'asphalt', m: 4, z0: -0.82, z1: 1.45, tread: 1.5, line: 1 },
  brick: { ...base, tex: 'brick', m: 3, z0: -0.8, z1: 1.4 },
  dirt: { ...base, tex: 'dirt', m: 4, z0: -0.8, z1: 1.45, tread: 1.35, gloss: 0 },
  slag: { ...base, tex: 'slag', m: 4, z0: -0.8, z1: 1.4, ember: true, tread: 1.35 },
  steel: { ...base, tex: 'steel', m: 3, z0: -0.7, z1: 1.1, gloss: 0.32, tread: 1.45 },
  grate: { ...base, tex: 'grate', m: 1.5, z0: -0.68, z1: 1.05, gloss: 0.22, tread: 1.4 },
  beam: { ...base, relief: 0.4, tex: 'beam', m: 2, z0: -0.44, z1: 0.46, gloss: 0.18, tread: 1.35 },
  container: { ...base, relief: 0.35, tex: 'container', m: 3, z0: -0.86, z1: 1.35, gloss: 0.2, tread: 1.25 },
  scaffold: { ...base, tex: 'scaffold', m: 2.4, z0: -0.66, z1: 1.05, tread: 1.3 },
  pipe: { ...base, tex: 'steel', m: 3, z0: -0.5, z1: 0.5, gloss: 0.4, tread: 1.2 },
  wood: { ...base, tex: 'wood', m: 2.4, z0: -0.66, z1: 1.05, tread: 1.3 },
  pallet: { ...base, tex: 'wood', m: 1.6, z0: -0.6, z1: 0.7, tint: 0xf4e2c4, tread: 1.3 },
  spool: { ...base, tex: 'wood', m: 2, z0: -0.55, z1: 0.6, tread: 1.2 },
  tire: { ...base, tex: 'tire', m: 1.2, z0: -0.42, z1: 0.5, gloss: 0.12, tread: 1.6 },
  wet: { ...base, tex: 'wet', m: 4, z0: -0.82, z1: 1.45, gloss: 1, tread: 1.05 },
  hazard: { ...base, tex: 'hazard', m: 2, z0: -0.72, z1: 1.1, gloss: 0.2, tread: 1.2 },
};

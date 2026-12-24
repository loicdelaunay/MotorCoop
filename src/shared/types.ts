/**
 * Contrats partagés entre simulation, rendu, réseau, serveur et outils.
 * Unités : mètres, secondes (ou ticks de 1/60 s), radians, y vers le HAUT.
 */
export type Vec = [number, number];

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export type WorldId = 'docks' | 'foundry' | 'skyline';
export type LevelKind = 'race' | 'coop' | 'mixed';

/** Matière d'un solide : fixe à la fois l'adhérence (SKINS) et la texture côté rendu. */
export type Skin =
  | 'concrete'
  | 'asphalt'
  | 'brick'
  | 'dirt'
  | 'slag'
  | 'steel'
  | 'grate'
  | 'beam'
  | 'container'
  | 'scaffold'
  | 'pipe'
  | 'wood'
  | 'pallet'
  | 'spool'
  | 'tire'
  | 'wet'
  | 'hazard';

export const SKINS: Record<Skin, { friction: number }> = {
  concrete: { friction: 1.0 },
  asphalt: { friction: 1.05 },
  brick: { friction: 1.0 },
  dirt: { friction: 0.85 },
  slag: { friction: 0.8 },
  steel: { friction: 0.82 },
  grate: { friction: 0.95 },
  beam: { friction: 0.85 },
  container: { friction: 0.85 },
  scaffold: { friction: 0.9 },
  pipe: { friction: 0.8 },
  wood: { friction: 0.95 },
  pallet: { friction: 0.95 },
  spool: { friction: 0.95 },
  tire: { friction: 1.15 },
  wet: { friction: 0.5 },
  hazard: { friction: 0.6 },
};

export interface SolidDef {
  /** Polygone simple [x0,y0,x1,y1,…], concave autorisé, sens indifférent. */
  pts: number[];
  skin: Skin;
  /** Indice de peinture (conteneurs, poutres) : 0..7, voir CONTAINER_PAINTS côté rendu. */
  paint?: number;
  /** true : purement décoratif au premier plan, sans collision. */
  ghost?: boolean;
}

/** Condition sur les signaux. Valeurs 0..1 : all = min, any = max, not = 1 - x. */
export type SignalExpr = string | { all: SignalExpr[] } | { any: SignalExpr[] } | { not: SignalExpr };

export type Drive =
  /** Va-et-vient permanent. pause = secondes d'arrêt à chaque bout, phase = 0..1. */
  | { type: 'cycle'; pause?: number; phase?: number }
  /** Avance vers la fin du trajet tant que le signal ≥ 0,5, revient sinon (sauf latch). */
  | { type: 'signal'; signal: SignalExpr; latch?: boolean; returnSpeed?: number }
  /** Position proportionnelle à un signal analogique (dynamo). */
  | { type: 'analog'; signal: SignalExpr };

interface MechBase {
  id: string;
}

/** Plaque de pression au sol. Allumée si assez de motos (weight) ou un objet lourd sont dessus. */
export interface PlateDef extends MechBase {
  kind: 'plate';
  x: number;
  y: number;
  w: number;
  angle?: number;
  /** nombre de motos requises (1 par défaut, 2 = les deux ensemble) */
  weight?: 1 | 2;
  /** reste allumée n secondes après relâchement */
  hold?: number;
  latch?: boolean;
  signal: string;
}
/** Dynamo à rouleaux : on accélère sur place pour alimenter un signal analogique 0..1. */
export interface DynoDef extends MechBase {
  kind: 'dyno';
  /** centre entre les deux rouleaux, y = niveau du sol */
  x: number;
  y: number;
  signal: string;
  /** secondes de plein régime pour atteindre 1 (défaut 1,6) */
  charge?: number;
  /** secondes pour retomber à 0 (défaut 3) */
  decay?: number;
}
/** Plateforme cinématique sur un trajet. Les points de shape sont relatifs à path[0]. */
export interface MoverDef extends MechBase {
  kind: 'mover';
  path: Vec[];
  shape: number[];
  skin: Skin;
  paint?: number;
  speed: number;
  drive: Drive;
  /** broie / tue au contact du pilote ou de la moto */
  hazard?: boolean;
}
/** Pont levant ou porte tournante autour d'un pivot. shape relatif au pivot, à l'angle 0. */
export interface RotorDef extends MechBase {
  kind: 'rotor';
  x: number;
  y: number;
  shape: number[];
  skin: Skin;
  paint?: number;
  from: number;
  to: number;
  /** rad/s */
  speed: number;
  drive: Drive;
}
/** Bascule physique : le poids réel des motos compte. */
export interface SeesawDef extends MechBase {
  kind: 'seesaw';
  x: number;
  y: number;
  len: number;
  thick?: number;
  /** pivot décalé par rapport au centre, -0.5..0.5 × len */
  offset?: number;
  mass?: number;
  /** angle max en radians (défaut 0.45) */
  limit?: number;
  damping?: number;
  /** angle initial */
  angle?: number;
  skin?: Skin;
}
/** Deux nacelles reliées par des poulies : quand l'une descend, l'autre monte. */
export interface BalanceDef extends MechBase {
  kind: 'balance';
  /** centre du plancher de chaque nacelle à mi-course */
  a: Vec;
  b: Vec;
  w: number;
  /** demi-course en mètres */
  travel: number;
  /** position initiale -1..1 (1 = nacelle A en haut) */
  start?: number;
  /** contrepoids fixe ajouté côté A (kg, peut être négatif) */
  bias?: number;
}
/** Pont suspendu fait de planches articulées. */
export interface BridgeDef extends MechBase {
  kind: 'bridge';
  from: Vec;
  to: Vec;
  links: number;
  skin?: Skin;
}
/** Boule de démolition ou crochet, mouvement pendulaire cinématique. */
export interface PendulumDef extends MechBase {
  kind: 'pendulum';
  x: number;
  y: number;
  len: number;
  r: number;
  /** amplitude en radians */
  amp: number;
  /** période en secondes */
  period: number;
  phase?: number;
  hazard?: boolean;
}
/** Zone mortelle temporisée (jet de flammes, vapeur, coulée). */
export interface HazardDef extends MechBase {
  kind: 'hazard';
  look: 'fire' | 'steam' | 'metal' | 'electric';
  x: number;
  y: number;
  w: number;
  h: number;
  /** direction visuelle du jet */
  dir?: 'up' | 'down' | 'left' | 'right';
  on?: number;
  off?: number;
  phase?: number;
  /** éteint quand le signal ≥ 0,5 */
  disable?: SignalExpr;
}
export type MechDef =
  | PlateDef
  | DynoDef
  | MoverDef
  | RotorDef
  | SeesawDef
  | BalanceDef
  | BridgeDef
  | PendulumDef
  | HazardDef;

/** Objet dynamique poussable. */
export interface PropDef {
  id: string;
  kind: 'crate' | 'block' | 'barrel' | 'cart' | 'ball' | 'plank';
  x: number;
  y: number;
  /** largeur (ou diamètre pour barrel/ball) */
  w: number;
  h?: number;
  angle?: number;
  mass: number;
  friction?: number;
  skin?: Skin;
  paint?: number;
}

export interface CheckpointDef {
  x: number;
  y: number;
  /** points de réapparition (position au sol sous la moto) ; b = second joueur, défaut a - 2,6 m */
  spawn?: Vec;
  spawnB?: Vec;
  /** libellé de section facultatif */
  label?: { fr: string; en: string };
}
export interface RectDef {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Décor sans collision. Le rendu ignore proprement un kind inconnu. */
export type DecorKind =
  | 'crane'
  | 'gantry'
  | 'floodlight'
  | 'lamp'
  | 'cone'
  | 'barrier'
  | 'drum'
  | 'sign'
  | 'arrow'
  | 'fence'
  | 'chain'
  | 'cables'
  | 'pipes'
  | 'steam'
  | 'sparks'
  | 'smoke'
  | 'fireglow'
  | 'ladle'
  | 'furnace'
  | 'stack'
  | 'scaffolding'
  | 'girders'
  | 'tarp'
  | 'containers'
  | 'forklift'
  | 'ship'
  | 'puddle'
  | 'tires'
  | 'text';
export interface DecorDef {
  kind: DecorKind;
  x: number;
  y: number;
  /** échelle (défaut 1) */
  s?: number;
  flip?: boolean;
  /** -1 derrière la piste (défaut), 1 devant */
  layer?: -1 | 1;
  paint?: number;
  text?: string;
  w?: number;
  h?: number;
  angle?: number;
}

export interface LevelDef {
  /** ex. « docks-1 » */
  id: string;
  world: WorldId;
  /** 1..4 dans le monde */
  index: number;
  kind: LevelKind;
  name: { fr: string; en: string };
  /** une phrase affichée avant le départ */
  hint: { fr: string; en: string };
  spawn: Vec;
  spawnB?: Vec;
  solids: SolidDef[];
  mechs: MechDef[];
  props: PropDef[];
  checkpoints: CheckpointDef[];
  finish: RectDef;
  /** en dessous, on tombe */
  killY: number;
  kills: RectDef[];
  decor: DecorDef[];
  /** secondes, course solo ou temps d'équipe */
  medals: { gold: number; silver: number; bronze: number };
  weather?: 'clear' | 'rain' | 'storm' | 'embers' | 'fog';
  /** limites caméra */
  bounds: { x0: number; x1: number; y0: number; y1: number };
}

export type BikeId = 'puce' | 'mistral' | 'mule';

export interface PlayerSetup {
  bike: BikeId;
}

export type PlayerStatus = 'riding' | 'crashed' | 'finished';

export interface Pose {
  x: number;
  y: number;
  a: number;
}

/** Ordre fixe des morceaux du ragdoll dans BikeView.ragdoll. */
export const RAGDOLL_PARTS = [
  'torso',
  'head',
  'armUpper',
  'armLower',
  'thigh',
  'shin',
] as const;

/** Photographie de l'état lue par le rendu, l'audio et l'interface. Aucune référence à Rapier. */
export interface BikeView {
  status: PlayerStatus;
  /** repère châssis : +x avant, +y haut, origine = moteur */
  chassis: Pose;
  rear: Pose;
  front: Pose;
  /** repère pilote : origine = repose-pieds, +y vers la tête. Valide si status ≠ crashed. */
  rider: Pose;
  /** morceaux dans l'ordre RAGDOLL_PARTS, valide si status = crashed */
  ragdoll: Pose[];
  vx: number;
  vy: number;
  /** m/s signée le long du châssis */
  speed: number;
  /** rad/s, positif = marche avant */
  rearSpin: number;
  throttle: number;
  brake: number;
  /** -1..1 lissé */
  lean: number;
  rearGround: Skin | null;
  frontGround: Skin | null;
  /** glissement du pneu arrière en m/s */
  slip: number;
  emote: number;
  /** ticks restants d'affichage de l'émote */
  emoteT: number;
  checkpoint: number;
  faults: number;
  finishTick: number;
  /** false juste après un départ ou une réapparition : l'autre moto passe au travers */
  solid: boolean;
  /** ticks depuis la chute */
  crashT: number;
  airTicks: number;
}

export interface MechView {
  /** pose principale (mover, rotor, seesaw, pendulum = boule) */
  pose: Pose;
  /** balance : nacelle B ; dyno : a = angle des rouleaux */
  pose2?: Pose;
  /** bridge : pose de chaque planche */
  links?: Pose[];
  /** 0..1 : plaque enfoncée, charge de dynamo, danger actif, avancement du mover */
  value: number;
}

export interface WorldView {
  tick: number;
  /** ticks avant le GO, 0 ensuite */
  countdown: number;
  bikes: BikeView[];
  /** même ordre que level.mechs */
  mechs: MechView[];
  /** même ordre que level.props */
  props: Pose[];
  signals: Record<string, number>;
  /** checkpoint d'équipe (coop) ou le plus avancé */
  teamCheckpoint: number;
  over: boolean;
}

export type SimEventType =
  | 'count' // value = 3,2,1
  | 'go'
  | 'land' // value = vitesse d'impact m/s
  | 'crash'
  | 'respawn'
  | 'checkpoint' // value = indice
  | 'finish'
  | 'flip' // value = nombre de tours, signe + = arrière
  | 'plateOn'
  | 'plateOff'
  | 'moveStart'
  | 'moveStop'
  | 'impact' // choc d'un objet, value = vitesse
  | 'bump' // les deux motos se touchent, value = vitesse
  | 'emote'
  | 'reset' // la section est remise en place
  | 'over';

export interface SimEvent {
  tick: number;
  type: SimEventType;
  player?: number;
  id?: string;
  x: number;
  y: number;
  value?: number;
}

export interface PlayerResult {
  /** ticks depuis le GO, -1 si non arrivé */
  ticks: number;
  faults: number;
}
export type Medal = 'gold' | 'silver' | 'bronze' | null;

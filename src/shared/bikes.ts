import type { BikeId } from './types';

/** Caractère de chaque moto. Tout le reste de la personnalisation est cosmétique. */
export interface BikeSpec {
  id: BikeId;
  name: string;
  chassisMass: number;
  /** multiplicateur d'inertie du châssis */
  inertia: number;
  /** couple moteur max à la roue arrière (N·m) */
  torque: number;
  /** vitesse max (m/s) */
  topSpeed: number;
  /** raideur et amortissement de suspension */
  spring: number;
  damper: number;
  travel: number;
  /** autorité du pilote sur l'assiette en l'air (N·m) */
  airControl: number;
  /** même chose roues au sol */
  groundControl: number;
  /** part du couple moteur qui cabre la moto, 1 = physique pure */
  wheelie: number;
  grip: number;
  /** notes 1..5 affichées au garage */
  stats: { power: number; agility: number; stability: number; grip: number };
}

export const BIKES: Record<BikeId, BikeSpec> = {
  puce: {
    id: 'puce',
    name: 'Puce 125',
    chassisMass: 58,
    inertia: 0.85,
    torque: 470,
    topSpeed: 16.5,
    spring: 15500,
    damper: 1150,
    travel: 0.2,
    airControl: 1240,
    groundControl: 240,
    wheelie: 0.62,
    grip: 1.45,
    stats: { power: 2, agility: 5, stability: 3, grip: 4 },
  },
  mistral: {
    id: 'mistral',
    name: 'Mistral 250',
    chassisMass: 72,
    inertia: 1,
    torque: 590,
    topSpeed: 18.5,
    spring: 18000,
    damper: 1400,
    travel: 0.21,
    airControl: 1270,
    groundControl: 250,
    wheelie: 0.6,
    grip: 1.4,
    stats: { power: 3, agility: 3, stability: 4, grip: 3 },
  },
  mule: {
    id: 'mule',
    name: 'Mule 450',
    chassisMass: 92,
    inertia: 1.2,
    torque: 790,
    topSpeed: 20.5,
    spring: 22000,
    damper: 1750,
    travel: 0.22,
    airControl: 1340,
    groundControl: 270,
    wheelie: 0.6,
    grip: 1.35,
    stats: { power: 5, agility: 2, stability: 4, grip: 3 },
  },
};
export const BIKE_IDS: BikeId[] = ['puce', 'mistral', 'mule'];

/** Géométrie commune (repère châssis), partagée par la sim et le dessin. */
export const GEO = {
  /** centre moteur au-dessus du sol au repos */
  rideHeight: 0.6,
  rear: { x: -0.66, y: -0.27 },
  front: { x: 0.7, y: -0.27 },
  /** axe de débattement, orienté vers le haut */
  rearAxis: { x: 0, y: 1 },
  frontAxis: { x: -0.33, y: 0.944 },
  rearR: 0.335,
  frontR: 0.335,
  pegs: { x: -0.1, y: -0.06 },
  bars: { x: 0.36, y: 0.56 },
  seat: { x: -0.34, y: 0.3 },
  /** repère pilote (origine = repose-pieds) */
  rider: {
    hip: { x: -0.2, y: 0.5 },
    shoulder: { x: 0.08, y: 0.98 },
    head: { x: 0.2, y: 1.24 },
    headR: 0.16,
    torsoR: 0.13,
    com: { x: -0.04, y: 0.68 },
    mass: 62,
    /** angles extrêmes du corps, avant et arrière */
    leanFwd: -0.62,
    leanBack: 0.72,
  },
  thigh: 0.42,
  shin: 0.42,
  armUpper: 0.3,
  armLower: 0.3,
} as const;

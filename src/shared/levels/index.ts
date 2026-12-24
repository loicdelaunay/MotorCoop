import type { LevelDef } from '../types';
import { docks } from './docks';
import { foundry } from './foundry';
import { skyline } from './skyline';

/** Campagne complète, dans l'ordre de jeu. */
export const LEVELS: LevelDef[] = [...docks(), ...foundry(), ...skyline()];
export const levelById = (id: string): LevelDef | undefined => LEVELS.find((l) => l.id === id);
export const WORLDS = [
  { id: 'docks', fr: 'Les docks', en: 'The docks' },
  { id: 'foundry', fr: 'La fonderie', en: 'The foundry' },
  { id: 'skyline', fr: 'Le chantier', en: 'The high-rise' },
] as const;

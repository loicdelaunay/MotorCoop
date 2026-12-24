import type { EngineProfile } from './profiles';

/** Types du synthétiseur écrit en JavaScript pur (voir engine.worklet.js pour la raison). */
export class EngineCore {
  constructor(sr: number, profile: EngineProfile, seed?: number);
  rpm: number;
  set(rpm: number, load: number, run?: number): void;
  backfire(strength: number): void;
  render(out: Float32Array, n: number): void;
}

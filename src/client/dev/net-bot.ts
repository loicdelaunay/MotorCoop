/** Pilote automatique de la page de démonstration : assez bon pour finir une course, assez mauvais pour tomber. */
import { mk, NEUTRAL, type InputBits } from '../../shared/input';
import type { WorldView } from '../../shared/types';

export function autopilot(player: number): (v: WorldView) => InputBits {
  let still = 0;
  let n = 0;
  return (v) => {
    const b = v.bikes[player];
    n++;
    if (!b || v.countdown > 0 || b.status !== 'riding') return NEUTRAL;
    still = Math.abs(b.vx) < 0.6 ? still + 1 : 0;
    // coincé : on réapparaît d'un appui bref
    if (still > 150) {
      still = 0;
      return mk(0, 0, 0, true);
    }
    const air = b.airTicks > 4;
    const angle = b.chassis.a - 2 * Math.PI * Math.round(b.chassis.a / (2 * Math.PI));
    const lean = Math.max(-1, Math.min(1, (angle - (air ? 0.05 : 0.12)) * 2.4));
    const gas = !air && angle > 0.75 ? 0.35 : b.speed > 13 + player * 2 ? 0.3 : 1;
    // un coup de klaxon de temps en temps, pour vérifier que les émotes traversent le réseau
    const horn = n % 420 < 3 ? 1 : 0;
    return mk(gas, lean, 0, false, horn);
  };
}

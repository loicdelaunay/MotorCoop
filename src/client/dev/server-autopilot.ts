import { mk } from '../../shared/input';
import { LEVELS } from '../../shared/levels';
import { COUNTDOWN_TICKS, initPhysics, Sim } from '../../shared/sim/sim';

/**
 * Pilote sans finesse : gaz et assiette constants, il réapparaît quand il tombe. Il finit au moins une
 * course facile en quelques essais, ce qui donne une vraie partie à envoyer au classement même quand
 * les preuves du bot sont périmées parce qu'une piste vient d'être retouchée.
 */
export async function autopilot(): Promise<{ level: string; track: number[]; ticks: number } | null> {
  await initPhysics();
  for (const level of LEVELS.filter((l) => l.kind === 'race'))
    for (const lean of [0.3, 0.1, 0.5, 0, -0.1, 0.7])
      for (const gas of [1, 0.8, 0.65]) {
        const sim = new Sim(level, [{ bike: 'puce' }]);
        const track: number[] = [];
        while (!sim.over && track.length < COUNTDOWN_TICKS + 60 * 60) {
          track.push(track.length < COUNTDOWN_TICKS ? mk(0) : mk(gas, lean));
          sim.step([track[track.length - 1]]);
        }
        const { ticks } = sim.results()[0];
        sim.free();
        if (ticks >= 0) return { level: level.id, track, ticks };
      }
  return null;
}

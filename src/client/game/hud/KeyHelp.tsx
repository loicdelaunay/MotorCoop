import type { ComponentChildren } from 'preact';
import { settings } from '../../store';
import { t } from '../../i18n';
import type { InputDevices, PlayerDevice } from '../input';
import type { PadFamily } from '../input/gamepad';
import { keyLabel } from '../input/keyboard';

const PAD: Record<PadFamily, { gas: string; brake: string; respawn: string; horn: string }> = {
  xbox: { gas: 'RT', brake: 'LT', respawn: 'B', horn: 'Y' },
  playstation: { gas: 'R2', brake: 'L2', respawn: '○', horn: '△' },
  generic: { gas: 'RT', brake: 'LT', respawn: 'B', horn: 'Y' },
};

interface Row {
  label: string;
  keys: string[][];
}

/** Une ligne par action ; en solo les deux schémas de touches marchent, on montre les flèches seules. */
function rows(d: PlayerDevice): Row[] {
  if (d.kind === 'gamepad') {
    const p = PAD[d.pad ?? 'generic'];
    return [
      { label: t('hud.throttle'), keys: [[p.gas]] },
      { label: t('hud.brake'), keys: [[p.brake]] },
      { label: t('hud.lean'), keys: [[t('hud.pad.stick')]] },
      { label: t('hud.respawn'), keys: [[p.respawn]] },
    ];
  }
  const m = settings.value.keys[d.schemes[0] ?? 0];
  const k = (code: string) => keyLabel(code, t);
  return [
    { label: t('hud.throttle'), keys: [[k(m.throttle)]] },
    { label: t('hud.brake'), keys: [[k(m.brake)]] },
    { label: t('hud.lean'), keys: [[k(m.back), k(m.forward)]] },
    { label: t('hud.respawn'), keys: [[k(m.respawn)]] },
  ];
}

const Cap = ({ children }: { children: ComponentChildren }) => <kbd>{children}</kbd>;

/** Rappel des commandes de l'appareil en main. Au tactile, les boutons portent déjà leur nom. */
export function KeyHelp({ devices, flip }: { devices: InputDevices; /** joueur 2 à gauche */ flip: boolean }) {
  const list = devices.players.filter((d) => d.kind !== 'touch');
  if (list.length === 0) return null;
  const two = devices.players.length > 1;
  return (
    <div class={`mg-help${two ? ' mg-help-two' : ''}`}>
      {(flip ? [...list].reverse() : list).map((d) => (
        <dl key={d.player} class={two ? (d.player === 0 ? 'mg-j1' : 'mg-j2') : ''}>
          {rows(d).map((r) => (
            <div key={r.label}>
              <dd>
                {r.keys.flat().map((x) => (
                  <Cap key={x}>{x}</Cap>
                ))}
              </dd>
              <dt>{r.label}</dt>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}

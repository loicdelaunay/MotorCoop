import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t, tr } from '../i18n';
import { settings, type Settings } from '../store';
import type { AudioLike } from './engine';
import type { InputDevices, PlayerDevice } from './input';
import { listPads } from './input/gamepad';
import { keyLabel } from './input/keyboard';
import { MenuPad, type MenuAction } from './menu-pad';
import { KeyHelp } from './hud/KeyHelp';
import { brush } from './hud/paint';
import type { LevelDef } from '@shared/types';

const MARK = brush(19, 6);
const STEP = 0.05;

/** « clavier Z » : avec deux schémas de touches, seule la touche des gaz dit qui a quoi. */
const deviceName = (d: PlayerDevice): string =>
  d.kind === 'keyboard' ? `${t('hud.device.keyboard')} ${keyLabel(settings.value.keys[d.schemes[0] ?? 0].throttle, t)}` : t(`hud.device.${d.kind}`);

const patch = (p: Partial<Settings>) => (settings.value = { ...settings.peek(), ...p });

/**
 * Menu pause : le même parcours au clavier (flèches ou Tab), à la manette et au doigt. Les éléments
 * sont natifs (button, input range), la manette ne fait que déplacer le focus et cliquer.
 */
export function PauseMenu(props: {
  level: LevelDef;
  net: boolean;
  audio: AudioLike;
  devices: InputDevices;
  onResume(): void;
  onRestart?: () => void;
  onQuit(): void;
  /** à deux sur le même écran */
  onSwap?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [sure, setSure] = useState(false);
  const { audio } = props;
  const latest = useRef(props);
  latest.current = props;

  const items = () => [...root.current!.querySelectorAll<HTMLElement>('button, input')];
  const act = (a: MenuAction): void => {
    const list = items();
    const el = document.activeElement as HTMLElement | null;
    const k = el ? list.indexOf(el) : -1;
    if (a === 'up' || a === 'down') {
      const step = a === 'down' ? 1 : -1;
      list[k < 0 ? 0 : (k + step + list.length) % list.length].focus();
      audio.ui('move');
    } else if (a === 'back') {
      audio.ui('back');
      latest.current.onResume();
    } else if (a === 'ok') {
      if (k < 0) list[0].focus();
      else if (el instanceof HTMLButtonElement) el.click();
    } else if (el instanceof HTMLInputElement) {
      el.value = String(Number(el.value) + (a === 'right' ? STEP : -STEP));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (el?.getAttribute('role') === 'switch') el.click();
  };
  const actRef = useRef(act);
  actRef.current = act;

  // useLayoutEffect : le focus est posé avant la première image du menu
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    items()[0].focus();
    return () => before?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    // En capture et avec arrêt complet : Échap ne doit pas aussi rouvrir le menu via l'entrée du jeu.
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const range = document.activeElement instanceof HTMLInputElement;
      const map: Record<string, MenuAction> = { Escape: 'back', ArrowUp: 'up', ArrowDown: 'down', KeyW: 'up', KeyS: 'down' };
      if (!range) Object.assign(map, { ArrowLeft: 'left', ArrowRight: 'right' });
      let a: MenuAction | undefined = map[e.code];
      if (e.code === 'Tab') {
        // le focus tourne à l'intérieur du menu
        a = e.shiftKey ? 'up' : 'down';
      }
      if (!a || (a === 'back' && e.repeat)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      actRef.current(a);
    };
    window.addEventListener('keydown', onKey, true);
    const pad = new MenuPad();
    let raf = requestAnimationFrame(function loop(now) {
      raf = requestAnimationFrame(loop);
      for (const a of pad.poll(listPads(), now)) actRef.current(a);
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      cancelAnimationFrame(raf);
    };
  }, []);

  const s = settings.value;
  const quit = () => {
    if (props.net && !sure) {
      audio.ui('error');
      setSure(true);
      return;
    }
    audio.ui('back');
    props.onQuit();
  };
  const action = (label: string, run: () => void, cls = '') => (
    <button type="button" class={`mg-item ${cls}`} onClick={run}>
      <i style={{ clipPath: MARK }} />
      <span>{label}</span>
    </button>
  );
  const volume = (key: 'master' | 'music' | 'sfx', label: string) => (
    <label class="mg-slide">
      <span>{label}</span>
      <input
        type="range"
        min="0"
        max="1"
        step={STEP}
        value={s[key]}
        style={{ '--v': s[key] }}
        aria-valuetext={`${Math.round(s[key] * 100)} %`}
        onInput={(e) => {
          patch({ [key]: Number(e.currentTarget.value) });
          audio.ui('move');
        }}
      />
      <output>{Math.round(s[key] * 100)}</output>
    </label>
  );

  const title = t(props.net ? 'hud.pause.netTitle' : 'hud.pause');
  return (
    <div class="mg-pause" role="dialog" aria-modal="true" aria-label={title} ref={root}>
      <div class="mg-pause-in">
        <div class="mg-pause-head">
          <h1>{title}</h1>
          <p>{props.net ? t('hud.pause.net') : tr(props.level.name)}</p>
        </div>
        <div class="mg-pause-acts">
          {action(t('hud.resume'), () => {
            audio.ui('select');
            props.onResume();
          })}
          {props.onRestart &&
            action(t('hud.restart'), () => {
              audio.ui('select');
              props.onRestart!();
            })}
          {action(t(sure ? 'hud.quitSure' : 'hud.quit'), quit, sure ? 'mg-sure' : '')}
        </div>
        <div class="mg-pause-sets">
          {volume('master', t('hud.volMaster'))}
          {volume('music', t('hud.volMusic'))}
          {volume('sfx', t('hud.volSfx'))}
          <button
            type="button"
            role="switch"
            aria-checked={s.shake}
            class="mg-switch"
            onClick={() => {
              patch({ shake: !s.shake });
              audio.ui('select');
            }}
          >
            <span>{t('hud.shake')}</span>
            <b>{t(s.shake ? 'hud.on' : 'hud.off')}</b>
          </button>
          {props.onSwap && (
            <button
              type="button"
              class="mg-switch"
              onClick={() => {
                props.onSwap!();
                audio.ui('select');
              }}
            >
              <span>{t('hud.swap')}</span>
              <b class="mg-swap">
                {props.devices.players.map((d) => (
                  <em key={d.player} class={d.player === 0 ? 'mg-j1' : 'mg-j2'}>
                    {deviceName(d)}
                  </em>
                ))}
              </b>
            </button>
          )}
        </div>
        {/* au tactile, les boutons portent déjà leur nom : rien à rappeler */}
        {props.devices.players.some((d) => d.kind !== 'touch') && (
          <div class="mg-pause-keys">
            <h2>{t('hud.controls')}</h2>
            <KeyHelp devices={props.devices} flip={false} />
          </div>
        )}
      </div>
    </div>
  );
}

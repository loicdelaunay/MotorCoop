import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PlayerLook } from '@shared/cosmetics';
import { formatTicks } from '@shared/progress';
import { t, tr } from '../../i18n';
import type { InputDevices } from '../input';
import '../texts';
import type { NetHud } from '../runner';
import { KeyHelp } from './KeyHelp';
import type { HudModel, Lane, Notice, RiderHud } from './model';
import { brush } from './paint';

/** Un joueur a toujours la même couleur : jaune grue ou bleu bâche. */
export const playerClass = (i: number): string => (i === 0 ? 'mg-j1' : 'mg-j2');

const BANDS = [brush(3), brush(11), brush(29), brush(47)];
const PLATE = brush(5, 3);
const CELLS = 8;

/** Écrit dans le DOM à chaque image, hors du cycle de Preact. */
function usePainter(model: HudModel, paint: () => void): void {
  const fn = useRef(paint);
  fn.current = paint;
  useLayoutEffect(() => {
    const run = () => fn.current();
    model.painters.add(run);
    run();
    return () => void model.painters.delete(run);
  }, [model]);
}

export function Hud(props: {
  model: HudModel;
  looks: PlayerLook[];
  devices: InputDevices;
  net: NetHud | null;
  /** nom de l'autre joueur en réseau */
  mate: string;
  /** rappeler les commandes au départ */
  teach: boolean;
}) {
  const { model, looks, devices } = props;
  const solo = looks.length < 2;
  const n = model.count.value;
  const shared = model.local.length > 1;
  const flip = shared && model.swapped.value;
  const lanes: Lane[] = shared ? ['left', 'center', 'right'] : ['center'];
  return (
    <div class={`mg-hud${solo ? ' mg-solo' : ''}`}>
      <div class="mg-scrim" />
      <div class="mg-top">
        <Rail model={model} riders={looks.length} />
        <Timer model={model} />
        {model.left.value >= 0 && (
          <Band tone="danger" seed={2} class="mg-left">
            {leftText(model)}
          </Band>
        )}
      </div>
      {looks.map((l, i) => (
        <Rider key={i} i={i} look={l} state={model.riders.value[i]} other={looks[1 - i]?.name ?? ''} solo={solo} right={(i === 1) !== flip} />
      ))}
      {lanes.map((lane) => (
        <div key={lane} class={`mg-lane mg-lane-${lane}`}>
          {model.notices.value
            .filter((x) => x.lane === lane)
            .map((x) => (
              <NoticeBand key={x.id} n={x} />
            ))}
        </div>
      ))}
      {n >= 0 && <Count model={model} n={n} />}
      {model.intro.value && (
        <div class={`mg-intro${n < 0 ? ' mg-leaving' : ''}`}>
          <h2>{tr(model.level.name)}</h2>
          <p>{tr(model.level.hint)}</p>
        </div>
      )}
      {model.tip.value && !model.intro.value && (
        <div class="mg-intro mg-tip" role="status">
          <p>{'key' in model.tip.value ? t(model.tip.value.key) : tr(model.tip.value.label)}</p>
        </div>
      )}
      {props.teach && model.help.value && <KeyHelp devices={devices} flip={flip} />}
      <HoldBar model={model} shared={shared} />
      <NetBadge net={props.net} mate={props.mate} early={model.intro.value} />
      <Live model={model} count={n} />
    </div>
  );
}

function Count({ model, n }: { model: HudModel; n: number }) {
  const root = useRef<HTMLDivElement>(null);
  usePainter(model, () => root.current?.style.setProperty('--t', model.countPhase.toFixed(3)));
  return (
    <div class={`mg-count${n === 0 ? ' mg-go' : ''}`} ref={root} aria-hidden="true">
      <span>{n === 0 ? t('hud.go') : n}</span>
    </div>
  );
}

function Band(props: { tone: string; seed: number; class?: string; children: ComponentChildren }) {
  return (
    <div class={`mg-band mg-tone-${props.tone} ${props.class ?? ''}`}>
      <i style={{ clipPath: BANDS[props.seed % BANDS.length] }} />
      <span>{props.children}</span>
    </div>
  );
}

function NoticeBand({ n }: { n: Notice }) {
  const tone = n.tone === 'player' ? playerClass(n.player ?? 0) : n.tone;
  return (
    <div class="mg-notice" style={{ '--ms': `${n.ms}ms` }}>
      {n.delta ? (
        <>
          {n.key === 'hud.finished' && (
            <Band tone="plain" seed={n.id + 1}>
              {t(n.key)}
            </Band>
          )}
          <Band tone={tone} seed={n.id} class="mg-delta">
            {n.delta}
          </Band>
          <small>{t('hud.vsGhost')}</small>
        </>
      ) : (
        <Band tone={tone} seed={n.id}>
          {t(n.key, n.vars)}
        </Band>
      )}
    </div>
  );
}

/** Un final ne se valide qu'à deux : le premier arrivé croirait sinon avoir déjà gagné. */
function leftText(model: HudModel): string {
  const n = model.left.value;
  if (model.level.kind !== 'mixed') return t('hud.left', { n });
  const late = model.riders.value.findIndex((r) => r.finish < 0);
  return model.local.length === 1 && model.local[0] === late ? t('hud.leftMe', { n }) : t('hud.leftMate', { n, name: model.names[late] ?? '' });
}

/** Chrono à cases fixes : la police pochoir n'a pas de chiffres tabulaires, le texte tremblerait. */
function Timer({ model }: { model: HudModel }) {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef('');
  usePainter(model, () => {
    const text = formatTicks(model.ticks);
    if (text === shown.current || !root.current) return;
    shown.current = text;
    const pad = CELLS - text.length;
    for (let k = 0; k < CELLS; k++) {
      const cell = root.current.children[k] as HTMLElement;
      const ch = k < pad ? '' : text[k - pad];
      if (cell.textContent === ch) continue;
      cell.textContent = ch;
      cell.className = ch === '.' || ch === ':' ? 'sep' : ch === '' ? 'off' : '';
    }
  });
  return (
    <div class="mg-timer" ref={root} role="timer" aria-live="off" aria-label={t('hud.timer')}>
      {Array.from({ length: CELLS }, (_, k) => (
        <b key={k} class="off" />
      ))}
    </div>
  );
}

/** Le parcours comme un filin de grue : un trait fin, des encoches, et un repère par moto. */
function Rail({ model, riders }: { model: HudModel; riders: number }) {
  const marks = useRef<(HTMLElement | null)[]>([]);
  const ghost = useRef<HTMLElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const lit = useRef(-1);
  usePainter(model, () => {
    const p = model.progress;
    for (let i = 0; i < riders; i++) marks.current[i]?.style.setProperty('--at', (p[i] ?? 0).toFixed(4));
    ghost.current?.style.setProperty('--at', model.ghostProgress.toFixed(4));
    // une encoche s'allume quand la moto (ou l'équipe entière) l'a dépassée
    const reach = model.level.kind === 'race' ? Math.max(...p, 0) : Math.min(...p, 1);
    const n = model.course.marks.filter((m) => m <= reach + 1e-4).length;
    if (n === lit.current || !line.current) return;
    lit.current = n;
    line.current.querySelectorAll('.mg-notch').forEach((e, k) => e.classList.toggle('on', k < n));
  });
  const team = model.level.kind !== 'race' && riders > 1;
  return (
    <div class={`mg-rail${team ? ' mg-team' : ''}`} ref={line} aria-hidden="true">
      {model.course.marks.map((m, k) => (
        <i key={k} class="mg-notch" style={{ '--at': m.toFixed(4) }} />
      ))}
      <i class="mg-flag" />
      {model.ghostProgress >= 0 && <i class="mg-mark mg-ghost" ref={ghost} />}
      {Array.from({ length: riders }, (_, i) => (
        <i key={i} class={`mg-mark ${playerClass(i)}`} ref={(e) => void (marks.current[i] = e)} />
      ))}
    </div>
  );
}

function gapText(s: RiderHud, other: string): string {
  const m = Math.abs(s.gap);
  if (s.place === 0) return m < 3 ? t('hud.together') : t('hud.apart', { m, name: other });
  if (m < 1) return t('hud.level');
  return t(s.gap > 0 ? 'hud.ahead' : 'hud.behind', { m });
}

function Rider(props: { i: number; look: PlayerLook; state: RiderHud | undefined; other: string; solo: boolean; right: boolean }) {
  const { i, look, state, solo } = props;
  if (!state) return null;
  return (
    <div class={`mg-rider${props.right ? ' mg-rider-r' : ''} ${playerClass(i)}`}>
      {!solo && (
        <div class="mg-who">
          <div class="mg-plate">
            <i style={{ clipPath: PLATE }} />
            <b>{state.place === 0 ? look.number : t(state.place === 1 ? 'hud.first' : 'hud.second')}</b>
          </div>
          <div>
            <strong>{look.name}</strong>
            <span>{state.finish >= 0 ? formatTicks(state.finish) : gapText(state, props.other)}</span>
          </div>
        </div>
      )}
      <Faults n={state.faults} />
    </div>
  );
}

/** Fautes comptées en bâtons à la craie, par paquets de cinq, avec le nombre écrit à côté. */
function Faults({ n }: { n: number }) {
  const shown = Math.min(n, 15);
  const groups = Array.from({ length: Math.ceil(shown / 5) }, (_, g) => Math.min(5, shown - g * 5));
  return (
    <div class="mg-faults">
      <span key={n} class={n > 0 ? 'mg-hit' : ''}>
        {t(n === 0 ? 'hud.noFault' : n === 1 ? 'hud.fault' : 'hud.faults', { n })}
      </span>
      {groups.map((c, g) => (
        <svg key={g} viewBox="0 0 30 22" aria-hidden="true">
          {Array.from({ length: Math.min(4, c) }, (_, k) => (
            <path key={k} d={`M${5 + k * 6} ${2 + ((k * 7 + g) % 3)}l${((k + g) % 3) - 1} 17`} />
          ))}
          {c === 5 && <path d="M1 17 28 5" />}
        </svg>
      ))}
    </div>
  );
}

function HoldBar({ model, shared }: { model: HudModel; shared: boolean }) {
  return (
    <>
      {model.hold.value.map(
        (h, i) =>
          h > 0 && (
            <div key={i} class={`mg-hold${shared ? ` mg-hold-${(i === 1) !== model.swapped.value ? 'r' : 'l'}` : ''}`}>
              <span>{t('hud.resetHold')}</span>
              <div>
                <i style={{ transform: `scaleX(${h.toFixed(3)})` }} />
              </div>
            </div>
          ),
      )}
    </>
  );
}

/** Au-delà, le retour en arrière réseau commence à se voir. */
const SLOW_RTT = 140;
const SLOW_ROLLBACK = 7;

/** Rien quand tout va bien : la qualité ne s'affiche qu'au départ ou quand elle se dégrade. */
function NetBadge({ net, mate, early }: { net: NetHud | null; mate: string; early: boolean }) {
  if (!net) return null;
  const ms = Math.round(net.rttMs);
  const slow = net.rttMs > SLOW_RTT || net.rollback >= SLOW_ROLLBACK;
  return (
    <>
      {net.stalled && (
        <div class="mg-stall">
          <h2>{t(net.waiting?.reason === 'away' ? 'hud.net.away' : net.waiting?.reason === 'start' ? 'hud.net.start' : 'hud.net.wait', { name: mate })}</h2>
          <p>{net.waiting ? t('hud.net.giveUp', { n: net.waiting.left }) : t('hud.net.waitTip')}</p>
        </div>
      )}
      {(slow || early) && !net.stalled && (
        <div class={`mg-net${slow ? ' mg-slow' : ''}`}>
          <svg viewBox="0 0 20 14" aria-hidden="true">
            <path d="M2 13V9" />
            <path d="M8 13V6" class={net.rttMs > 220 ? 'off' : ''} />
            <path d="M14 13V2" class={slow ? 'off' : ''} />
          </svg>
          {t(slow ? 'hud.net.slow' : net.kind === 'p2p' ? 'hud.net.p2p' : 'hud.net.relay', { ms })}
        </div>
      )}
    </>
  );
}

/** Les annonces, lues par les lecteurs d'écran. Le compte à rebours et le chrono n'y sont pas répétés. */
function Live({ model, count }: { model: HudModel; count: number }) {
  const list = model.notices.value;
  const last = list[list.length - 1];
  const text = last ? [last.delta ? `${t(last.key)} ${last.delta} ${t('hud.vsGhost')}` : t(last.key, last.vars)] : count === 0 ? [t('hud.go')] : [];
  return (
    <div class="mg-sr" role="status" aria-live="polite">
      {text}
    </div>
  );
}

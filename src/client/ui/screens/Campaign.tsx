import { useEffect, useRef } from 'preact/hooks';
import { LEVELS, WORLDS } from '@shared/levels';
import { formatTicks, levelOpen } from '@shared/progress';
import { TICK_RATE, type LevelDef, type LevelKind } from '@shared/types';
import { t, tr } from '../../i18n';
import { looks, progress } from '../../store';
import { Backdrop, useImage } from '../Backdrop';
import { Profile } from '../art/Profile';
import { duel, ghostFor, mode, playable, preparing, rival, select, selected, selectedId, startLevel, chooseMode } from '../flow';
import { focusEl, lastInput } from '../focus';
import { IconCoop, IconCross, IconGhost, IconLock, IconMixed, IconRace, IconWrench, Medal } from '../icons';
import { Bar, Btn, Screen, Scroll } from '../kit';
import { loadGame } from '../modules';
import { go } from '../nav';
import { roomView, setReady } from '../roomflow';
import { Board } from './Board';

export const KindIcon = ({ kind }: { kind: LevelKind }) => (kind === 'race' ? <IconRace /> : kind === 'coop' ? <IconCoop /> : <IconMixed />);
const isOpen = (l: LevelDef) => levelOpen(LEVELS, l.id, progress.value);
/** Course à finir pour ouvrir ce niveau. */
const gate = (l: LevelDef): LevelDef | undefined => LEVELS.slice(0, LEVELS.indexOf(l)).reverse().find((x) => x.kind === 'race');

/** Score de la soirée : les chiffres de chacun dans sa couleur, comme peints au mur. */
export function DuelScore() {
  const [a, b] = duel.value;
  if (mode.value === 'solo' || a + b === 0) return null;
  const v = roomView.value;
  const names = mode.value === 'net' && v ? v.players.map((r, i) => r?.look.name ?? looks.value[i].name) : looks.value.map((l) => l.name);
  return (
    <p class="duel stencil num">
      <span class="sr">{t('map.duel.sr', { a: names[0], n: a, b: names[1], m: b })}</span>
      <span class="duel-1" aria-hidden="true">
        {a}
      </span>
      <span class="duel-2" aria-hidden="true">
        {b}
      </span>
    </p>
  );
}

function Cell({ level, locked, live }: { level: LevelDef; locked: boolean; live: boolean }) {
  const on = selectedId.value === level.id;
  const done = progress.value[level.id];
  const ref = useRef<HTMLButtonElement>(null);
  const state = locked ? t('map.locked') : done?.medal ? t(`map.medal.${done.medal}`) : done?.done ? t('map.done') : t('map.open');
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  const activate = () => {
    // au clavier et à la manette, la sélection suit le focus : valider lance donc le niveau
    if (on && lastInput.value !== 'pointer' && !locked && live) void startHere(level);
    else if (live) select(level.id);
  };
  return (
    <button
      ref={ref}
      type="button"
      role="radio"
      class={`cell${locked ? ' locked' : ''}`}
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      aria-disabled={!live}
      aria-label={t('map.level.sr', { n: level.index, name: tr(level.name), kind: t(`map.kind.${level.kind}`), state })}
      data-autofocus={on ? '' : undefined}
      onClick={activate}
      onFocus={() => live && lastInput.value !== 'pointer' && select(level.id)}
    >
      <Profile level={level} />
      <span class="cell-top">
        <KindIcon kind={level.kind} />
        <span class="cell-mark">{locked ? <IconLock /> : done?.done ? <Medal kind={done.medal} /> : null}</span>
      </span>
      <span class="cell-name stencil">
        <span class="cell-full">{tr(level.name)}</span>
        <span class="cell-num num">{level.index}</span>
      </span>
    </button>
  );
}

/** live = faux chez l'invité : c'est la progression de l'hôte qui ouvre les niveaux, ses verrous à lui ne comptent pas. */
function World({ id, name, n, live }: { id: (typeof WORLDS)[number]['id']; name: string; n: number; live: boolean }) {
  const pic = useImage(`ui/world-${id}`);
  const levels = LEVELS.filter((l) => l.world === id);
  return (
    <section class={`world w-${id}`} aria-label={t('map.world.sr', { n, name })} style={pic ? { '--pic': `url("${pic}")` } : undefined}>
      <h2>{name}</h2>
      <div class="cells">
        {levels.map((l) => (
          <Cell key={l.id} level={l} locked={live && (!isOpen(l) || !playable(l))} live={live} />
        ))}
      </div>
    </section>
  );
}

function MedalTimes({ level }: { level: LevelDef }) {
  const got = progress.value[level.id]?.medal ?? null;
  return (
    <ul class="targets">
      {(['gold', 'silver', 'bronze'] as const).map((k) => (
        <li key={k} class={got === k ? 'got' : ''}>
          <Medal kind={k} />
          <span class="sr">{t(`map.${k}`)}</span>
          {/* objectifs ronds à la demi-seconde : les centièmes ne diraient rien et font déborder la fiche */}
          <b class="num">{formatTicks(level.medals[k] * TICK_RATE).slice(0, -1)}</b>
        </li>
      ))}
    </ul>
  );
}

function GhostLine({ level }: { level: LevelDef }) {
  const g = ghostFor(level);
  if (mode.value !== 'solo' || level.kind !== 'race' || (!g && rival.value !== 'off')) return null;
  return (
    <p class="ghost-line">
      <IconGhost />
      <span>
        {!g ? t('board.vs.none') : g.id === 'local' ? t('board.vs.self', { t: formatTicks(g.ticks) }) : t('board.vs', { name: g.names[0], t: formatTicks(g.ticks) })}
      </span>
      {g && (
        <button type="button" class="btn icon-only" aria-label={t('board.drop')} title={t('board.drop')} onClick={() => (rival.value = 'off')}>
          <IconCross />
        </button>
      )}
    </p>
  );
}

function startHere(level: LevelDef): Promise<void> | void {
  if (mode.value === 'net') return setReady(!roomView.peek()?.players[roomView.peek()!.me]?.ready);
  return startLevel(level);
}

/** Ce qu'il faut faire maintenant, selon le mode : partir, être prêt, inviter quelqu'un, ou finir un niveau d'abord. */
function Action({ level }: { level: LevelDef }) {
  const m = mode.value;
  const v = roomView.value;
  if (m === 'solo' && level.kind !== 'race')
    return (
      <>
        <p class="why">{t('map.lock.duo')}</p>
        <Btn paint="duo" big wide onClick={() => chooseMode('net')}>
          {t('map.invite')}
        </Btn>
      </>
    );
  if (!isOpen(level) && !(m === 'net' && v?.me === 1))
    return (
      <p class="why locked-why">
        <IconLock />
        <span>{t('map.lock.race', { name: tr(gate(level)?.name ?? level.name) })}</span>
      </p>
    );
  if (m !== 'net')
    return (
      <Btn paint={m === 'solo' ? 'mist' : 'duo'} big wide disabled={preparing.value} onClick={() => void startLevel(level)}>
        {preparing.value ? t('play.preparing') : t(m === 'solo' ? 'map.start.solo' : 'map.start.duo')}
      </Btn>
    );
  const me = v?.players[v.me];
  const mate = v?.players[1 - v.me];
  if (!v || !mate) return <p class="why">{t('map.alone')}</p>;
  const starting = v.step === 'loading';
  return (
    <>
      <p class="why" role="status">
        <span class={`lamp ${mate.ready ? 'on' : mate.present ? 'wait' : 'off'}`} />
        <span>{!mate.present ? t('map.lost', { name: mate.look.name }) : mate.ready ? t('map.guest.ready', { name: mate.look.name }) : t('map.waiting', { name: mate.look.name })}</span>
      </p>
      <Btn paint={me?.ready ? 'steel2' : 'duo'} big wide disabled={!mate.present || starting} onClick={() => setReady(!me?.ready)}>
        {starting ? t('play.preparing') : t(me?.ready ? 'lobby.unready' : 'map.ready')}
      </Btn>
    </>
  );
}

export function LevelSheet() {
  const level = selected.value;
  const best = progress.value[level.id];
  // la ligne du fantôme donne déjà un temps à battre : sur petit écran, elle remplace le meilleur temps
  const told = ghostFor(level) !== null;
  return (
    <aside class={`sheet plate${told ? ' told' : ''}`} aria-live="polite" aria-label={tr(level.name)}>
      <h2>{tr(level.name)}</h2>
      <p class="sheet-kind">
        <KindIcon kind={level.kind} />
        <b>{t(`map.kind.${level.kind}`)}</b>
        <span class="quiet">{t(`map.kind.${level.kind}.${level.kind === 'race' && mode.value === 'solo' ? 'solo' : 'tip'}`)}</span>
      </p>
      <p class="sheet-hint">{tr(level.hint)}</p>
      <MedalTimes level={level} />
      <p class="sheet-best">
        {best?.done ? (
          <>
            <span class="quiet">{t(level.kind === 'race' ? 'map.best' : 'map.best.team')}</span> <b class="num">{formatTicks(best.best)}</b>
          </>
        ) : (
          <span class="quiet">{t('map.noBest')}</span>
        )}
      </p>
      <div class="sheet-board">
        <Board level={level} limit={8} />
      </div>
      <div class="sheet-act">
        <GhostLine level={level} />
        <Action level={level} />
        <button type="button" class="link sheet-more" onClick={() => go('board')}>
          {t('map.board')}
        </button>
      </div>
    </aside>
  );
}

export function Campaign() {
  const v = roomView.value;
  const guest = mode.value === 'net' && v?.me === 1;
  const host = v?.players[0]?.look.name;
  useEffect(() => {
    // Rapier et PixiJS se chargent pendant que le joueur choisit : le départ est ensuite immédiat
    void loadGame().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (lastInput.value !== 'pointer') focusEl(document.querySelector<HTMLElement>('.cell[aria-checked=true]'));
  }, []);
  return (
    <Screen name="map" label={t('map.title')}>
      <Backdrop dim={0.72} />
      <Bar title={t('map.title')}>
        <p class="bar-note">{guest && host ? t('map.guest', { name: host }) : v ? t('lobby.room', { code: v.code }) : t(mode.value === 'local' ? 'map.local' : 'map.solo')}</p>
        <DuelScore />
        <button type="button" class="btn plate icon-only" aria-label={t('garage.title')} title={t('garage.title')} onClick={() => go('garage')}>
          <IconWrench />
        </button>
      </Bar>
      <div class="map">
        <Scroll class="worlds-scroll">
          <div class="worlds" role="radiogroup" aria-label={t('map.title')}>
            {WORLDS.map((w, i) => (
              <World key={w.id} id={w.id} name={tr(w)} n={i + 1} live={!guest} />
            ))}
          </div>
        </Scroll>
        <LevelSheet />
      </div>
    </Screen>
  );
}

import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { levelById } from '@shared/levels';
import { formatTicks } from '@shared/progress';
import { TICK_RATE } from '@shared/types';
import { t, tr } from '../../i18n';
import { Accessory, Decal, Exhaust, Helmet, paintHex, Wheel } from '../art/BikeArt';
import { Scene, useImage } from '../Backdrop';
import { Bike } from '../Bike';
import { ContainerSign } from '../ContainerSign';
import { nextLevel, outcome, preparing, restartFrom, select, sending, startLevel, type Outcome, type UnlockedItem } from '../flow';
import { Medal } from '../icons';
import { Btn, Screen, Scroll } from '../kit';
import { audio } from '../modules';
import { backTo, go } from '../nav';
import { mate, roomView, setReady } from '../roomflow';
import { DuelScore } from './Campaign';
import { openGarageAt } from './Garage';

/** Chaque monde a sa tôle. */
const TOLE = { docks: '#8f3423', foundry: '#5a4338', skyline: '#3d5a6e' };
const secs = (ticks: number) => formatTicks(Math.max(1, Math.round(ticks)));

/** Une pique gentille, choisie par le chrono : la même pour les deux joueurs en réseau. */
function joke(o: Outcome): string {
  if (o.winner !== 0 && o.winner !== 1) return '';
  const w = o.results[o.winner].ticks;
  const l = o.results[1 - o.winner].ticks;
  const names = { winner: o.looks[o.winner].name, loser: o.looks[1 - o.winner].name };
  if (l < 0) return t('result.alone', { name: names.loser });
  const gap = (l - w) / TICK_RATE;
  return t(`result.joke.${gap < 0.6 ? 'close' : gap < 5 ? 'mid' : 'far'}.${(w + l) % 3}`, names);
}

function headline(o: Outcome): ComponentChildren {
  if (o.ticks < 0) return t('result.dnf');
  if (o.winner === 'tie') return t('result.tie');
  if (o.winner !== null)
    return <span class={`paint-name-${o.winner + 1}`}>{t('result.win', { name: o.looks[o.winner].name })}</span>;
  return o.looks.length > 1 ? t('result.team') : t('result.solo', { name: o.looks[0].name });
}

/** Ce qu'il reste à gagner, ou ce qu'on vient de battre : une seule ligne, la plus utile. */
function RecordLine({ o }: { o: Outcome }) {
  // un final perdu par le délai : le premier arrivé croirait à un bug si on ne lui rappelait pas la règle
  if (o.ticks < 0) return <p>{t(o.winner !== null && o.level.kind === 'mixed' ? 'result.dnf.both' : 'result.dnf.tip')}</p>;
  const target = o.medal === 'gold' ? null : o.medal === 'silver' ? 'gold' : o.medal === 'bronze' ? 'silver' : 'bronze';
  return (
    <p class="record">
      {o.newBest && o.before >= 0 && (
        <>
          <b class="stamp stencil">{t('result.best')}</b> <span class="num">{t('result.was', { t: formatTicks(o.before) })}</span>
        </>
      )}
      {!o.newBest && o.before >= 0 && o.ticks > o.before && <span class="num">{t('result.behind', { gap: secs(o.ticks - o.before) })}</span>}
      {target && <span class="num quiet">{t(`result.next.${target}`, { gap: secs(o.ticks - o.level.medals[target] * TICK_RATE) })}</span>}
    </p>
  );
}

export function ItemArt({ item, o }: { item: UnlockedItem; o: Outcome }) {
  const look = o.looks[0];
  const color = paintHex(look.suit);
  const trim = paintHex(look.suitAccent);
  const box = { wheels: '-35 -35 70 70', helmet: '-30 -42 60 72', exhaust: '-72 -72 104 94', decal: '-36 -24 72 48', accessory: '-130 -134 150 120', bike: '-100 -76 200 140' }[item.slot];
  return (
    <svg viewBox={box} aria-hidden="true">
      {item.slot === 'wheels' && <Wheel kind={item.id as 'disc'} />}
      {item.slot === 'helmet' && <Helmet kind={item.id as 'open'} color={color} trim={trim} />}
      {item.slot === 'exhaust' && <Exhaust kind={item.id as 'twin'} />}
      {item.slot === 'accessory' && <Accessory kind={item.id as 'cape'} color={trim} />}
      {item.slot === 'decal' && <Decal kind={item.id as 'bolt'} color="#dce4e0" number={look.number} />}
    </svg>
  );
}

function Unlocked({ o }: { o: Outcome }) {
  if (!o.unlocked.length) return null;
  return (
    <button
      type="button"
      class="unlocked plate is-steel2"
      onClick={() => {
        openGarageAt(o.unlocked[0]);
        go('garage');
      }}
    >
      <span class="unlocked-art">
        {o.unlocked.slice(0, 3).map((i) => (
          <ItemArt key={`${i.slot}${i.id}`} item={i} o={o} />
        ))}
      </span>
      <span>
        <b>{t('result.unlocked')}</b>
        <span>{o.unlocked.map((i) => t(`garage.${i.slot}.${i.id}`)).join(', ')}</span>
        <small>{t('result.toGarage')}</small>
      </span>
    </button>
  );
}

function Sending() {
  const s = sending.value;
  if (s === 'none') return null;
  const text =
    s === 'sending' ? t('result.send') : s === 'failed' ? t('result.unsent') : s === 'outdated' ? t('result.outdated') : s === 'long' ? t('result.long') : s.rank === 1 ? t('result.sent1') : t('result.sent', { rank: s.rank });
  return (
    <p class="sending quiet" role="status">
      {text}
    </p>
  );
}

function Next({ o }: { o: Outcome }) {
  const next = o.ticks >= 0 ? nextLevel(o.level) : null;
  const map = (
    <Btn onClick={() => backTo('map')}>{t('result.map')}</Btn>
  );
  if (o.mode !== 'net') {
    const duo = o.mode === 'local';
    return (
      <div class="next">
        {next && (
          <Btn
            paint={duo ? 'duo' : 'mist'}
            big
            wide
            autofocus
            disabled={preparing.value}
            onClick={() => {
              select(next.id);
              void startLevel(next, 'replace');
            }}
          >
            {t('result.next')}
          </Btn>
        )}
        <Btn paint={next ? 'steel' : 'mist'} autofocus={!next} disabled={preparing.value} onClick={() => restartFrom(o)}>
          {t('result.replay')}
        </Btn>
        {map}
      </div>
    );
  }
  const v = roomView.value;
  const other = mate.value;
  if (!v || !other) return <div class="next">{map}</div>;
  const mine = v.players[v.me];
  const busy = v.step === 'loading';
  const offer = v.me === 1 && v.levelId !== o.level.id ? levelById(v.levelId ?? '') : undefined;
  const who = { name: other.look.name };
  const status = offer
    ? t('result.proposes', { ...who, level: tr(offer.name) })
    : other.ready
      ? t('map.guest.ready', who)
      : mine?.ready
        ? t('map.waiting', who)
        : t(v.me === 1 ? 'result.wait.host' : 'result.wait.mate', who);
  return (
    <div class="next">
      <p class="why" role="status">
        <span class={`lamp ${other.ready ? 'on' : 'wait'}`} />
        <span>{status}</span>
      </p>
      {v.me === 0 && next && !mine?.ready && (
        <Btn
          paint="duo"
          big
          wide
          autofocus
          disabled={busy}
          onClick={() => {
            select(next.id);
            setReady(true);
          }}
        >
          {t('result.next')}
        </Btn>
      )}
      <Btn paint={mine?.ready ? 'steel2' : v.me === 1 || !next ? 'duo' : 'steel'} wide={v.me === 1} disabled={busy} onClick={() => setReady(!mine?.ready)}>
        {busy ? t('play.preparing') : t(mine?.ready ? 'lobby.unready' : offer ? 'result.join.next' : 'result.replay')}
      </Btn>
      {map}
    </div>
  );
}

const SPARKS = Array.from({ length: 16 }, (_, i) => ({ a: (i / 16) * 360 + (i % 3) * 9, d: 70 + ((i * 37) % 60) }));

export function Results() {
  const o = outcome.value;
  const [hit, setHit] = useState(false);
  const medals = useImage('ui/medals');
  useEffect(() => {
    if (!o) return;
    // la médaille tombe quand le conteneur s'est stabilisé ; le son part avec l'impact
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // défaite : pas d'arrivée, ou course perdue par le seul pilote de cet appareil
    const lost = o.ticks < 0 || (typeof o.winner === 'number' && mate.value !== null && o.winner !== roomView.value?.me);
    audio.jingle(lost ? 'defeat' : 'victory');
    const timers = [
      window.setTimeout(
        () => {
          setHit(true);
          if (o.medal) audio.ui('medal');
        },
        still ? 0 : 900,
      ),
    ];
    if (o.unlocked.length) timers.push(window.setTimeout(() => audio.ui('unlock'), 1900));
    return () => timers.forEach(clearTimeout);
  }, [o]);
  if (!o) return null;
  const duo = o.looks.length > 1;
  const team = duo && o.level.kind !== 'race';
  const sign = o.ticks < 0 ? t('result.sign.dnf') : formatTicks(o.ticks);
  return (
    <Screen name="results" label={t('result.title')}>
      <div class="stage">
        <Scene world={o.level.world} horizon={0.63} tall={0.4} />
        <div class="title-shade" />
        <div class={`faceoff${duo ? '' : ' alone'}`}>
          {o.looks.map((look, i) => (
            <figure key={i} class={`slot slot-${i + 1}${o.winner === i ? ' won' : o.winner === 1 - i ? ' lost' : ''}`}>
              <Bike look={look} flip={i === 1} face={o.faces[i]} />
              {duo && (
                <figcaption>
                  <b>{look.name}</b>
                  <span class="slot-state num">
                    {o.results[i].ticks < 0 ? '–' : formatTicks(o.results[i].ticks)}
                    <span class="quiet"> {t(o.results[i].faults === 0 ? 'board.faults0' : o.results[i].faults === 1 ? 'board.faults1' : 'board.faults', { n: o.results[i].faults })}</span>
                  </span>
                </figcaption>
              )}
            </figure>
          ))}
        </div>
        <div class={`verdict${hit ? ' hit' : ''}`}>
          <ContainerSign text={sign} color={TOLE[o.level.world]} ink="#e3e6de" seed={19} ratio={2.7} tilt={-0.8} size={0.6} room={o.medal ? 0.25 : 0} marks={[tr(o.level.name)]} />
          {o.medal && (
            <div class="medal-drop" aria-hidden="true">
              {medals ? <span class={`medal medal-pic is-${o.medal}`} style={{ backgroundImage: `url("${medals}")` }} /> : <Medal kind={o.medal} />}
              <span class="sparks">
                {SPARKS.map((s, i) => (
                  <i key={i} style={{ '--a': `${s.a}deg`, '--d': `${s.d}%` }} />
                ))}
              </span>
            </div>
          )}
        </div>
      </div>
      <div class="results-side">
        <Scroll class="results-text">
          <DuelScore />
          <h1>{headline(o)}</h1>
          {/* en course à deux, chaque temps est déjà écrit sous sa moto */}
          <p class={o.ticks >= 0 && (!duo || team) ? 'result-time num' : 'sr'}>
            {o.ticks >= 0 && t(team ? 'result.time.team' : 'result.time', { t: sign })} {t(o.medal ? `result.${o.medal}` : 'result.noMedal')}
          </p>
          {joke(o) && <p class="joke">{joke(o)}</p>}
          {(o.winner === 0 || o.winner === 1) && o.results[1 - o.winner].ticks >= 0 && (
            <p class="result-gap num quiet">{t('result.gap', { gap: secs(o.results[1 - o.winner].ticks - o.results[o.winner].ticks), name: o.looks[1 - o.winner].name })}</p>
          )}
          {!duo && o.ticks >= 0 && <p>{t(o.results[0].faults === 0 ? 'result.clean' : o.results[0].faults === 1 ? 'result.fault1' : 'result.faults', { n: o.results[0].faults })}</p>}
          <RecordLine o={o} />
          <Unlocked o={o} />
          <Sending />
        </Scroll>
        <Next o={o} />
      </div>
    </Screen>
  );
}

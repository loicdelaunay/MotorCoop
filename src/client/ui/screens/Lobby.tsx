import { useEffect, useRef, useState } from 'preact/hooks';
import { CODE_LENGTH, CODE_LETTERS, filterCode } from '@shared/net/protocol';
import { cleanName } from '@shared/cosmetics';
import { t } from '../../i18n';
import { looks, setLook } from '../../store';
import { Scene } from '../Backdrop';
import { Bike } from '../Bike';
import { ContainerSign } from '../ContainerSign';
import type { Dir } from '../focus';
import { IconCopy, IconShare } from '../icons';
import { Bar, Btn, closers, Dialog, Screen, toast } from '../kit';
import { backTo, go } from '../nav';
import { closeRoom, createRoom, invitation, inviteUrl, joining, joinRoom, netErrorText, rider, roomError, roomView, setReady } from '../roomflow';
import { DuelScore } from './Campaign';

const SIGN = { color: '#2f6a52', ink: '#e3e6de', seed: 73, wear: 0.05, ratio: 2.9, tilt: 0.9, marks: ['MCOU 220418 4   22G1'] };

/** Lien collé en entier, code avec espaces ou en minuscules : on garde ce qui peut être un code. */
function readCode(text: string): string {
  const link = /[?&]salon=([^&#\s]+)/i.exec(text);
  return filterCode(link ? link[1] : text);
}

function JoinForm({ code, setCode }: { code: string; setCode(v: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [short, setShort] = useState(false);
  useEffect(() => {
    // à la manette : haut et bas changent la dernière lettre, droite en ajoute une, gauche l'enlève
    const e = input.current!;
    const pad = (ev: Event) => {
      const d = (ev as CustomEvent<Dir>).detail;
      const v = e.value;
      if (d === 'left') return setCode(v.slice(0, -1));
      if (d === 'right') return setCode(v.length < CODE_LENGTH ? v + CODE_LETTERS[0] : v);
      const k = v ? CODE_LETTERS.indexOf(v[v.length - 1]) + (d === 'up' ? 1 : -1) : 0;
      setCode(v.slice(0, -1) + CODE_LETTERS[(k + CODE_LETTERS.length) % CODE_LETTERS.length]);
    };
    e.addEventListener('mc-pad', pad);
    return () => e.removeEventListener('mc-pad', pad);
  }, []);
  const missing = CODE_LENGTH - code.length;
  return (
    <form
      class="join"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing > 0) {
          setShort(true);
          input.current?.focus();
        } else void joinRoom(code);
      }}
    >
      <label for="code">{t('lobby.join.title')}</label>
      <div class="join-row">
        <input
          id="code"
          ref={input}
          class="field code-field stencil"
          value={code}
          inputMode="text"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck={false}
          enterkeyhint="go"
          data-pad=""
          aria-label={t('lobby.code')}
          aria-invalid={short && missing > 0}
          aria-describedby={short && missing > 0 ? 'code-err' : undefined}
          placeholder="KRVT"
          onInput={(e) => {
            const v = readCode(e.currentTarget.value);
            e.currentTarget.value = v;
            setCode(v);
          }}
        />
        <Btn type="submit" paint={missing ? 'steel2' : 'mist'} disabled={joining.value !== null}>
          {t('lobby.join')}
        </Btn>
      </div>
      {short && missing > 0 && (
        <p id="code-err" class="note plate is-danger" role="alert">
          {t('lobby.code.short', { n: missing })}
        </p>
      )}
    </form>
  );
}

/** Pas encore de salon : en créer un, ou saisir le code reçu. */
function Entrance({ code, setCode }: { code: string; setCode(v: string): void }) {
  const j = joining.value;
  const err = roomError.value;
  if (j)
    return (
      <p class="note plate" role="status">
        <span class="lamp wait" /> {j.what === 'create' ? t('lobby.creating') : t('lobby.joining', { code: j.code })}
      </p>
    );
  return (
    <>
      {err && (
        <p class="note plate is-danger" role="alert">
          {netErrorText(err.type)}
        </p>
      )}
      <div class="create">
        <Btn paint="duo" big wide autofocus onClick={() => void createRoom()}>
          {t('lobby.create')}
        </Btn>
        <p class="quiet">{t('lobby.create.tip')}</p>
      </div>
      <JoinForm code={code} setCode={setCode} />
    </>
  );
}

async function copy(code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(inviteUrl(code));
    toast(t('lobby.copied'));
  } catch {
    // page servie en http sur le réseau local : le presse-papiers est interdit
    toast(t('lobby.copyFail', { code }), true);
  }
}

function Connection() {
  const v = roomView.value!;
  const other = v.players[1 - v.me];
  const [lamp, text] = v.waiting
    ? ['wait', t('lobby.state.reconnecting')]
    : !other
      ? ['wait', t('lobby.state.waiting')]
      : v.transport === 'connecting' || v.transport === 'none'
        ? ['wait', t('lobby.state.connecting', { name: other.look.name })]
        : ['on', t(`lobby.state.${v.transport}`)];
  return (
    <p class="connection" role="status">
      <span class={`lamp ${lamp}`} />
      <span>
        {text}
        {lamp === 'on' && v.rttMs > 0 && <span class="quiet num"> {t('lobby.state.ms', { ms: v.rttMs })}</span>}
      </span>
    </p>
  );
}

function MyName() {
  const mine = looks.value[0];
  // le salon peut m'avoir renommé (« Pilote 2 » pour l'invité) : on montre le nom que l'autre voit
  const shown = roomView.value?.players[roomView.value.me]?.look.name ?? mine.name;
  return (
    <label class="my-name">
      <span>{t('garage.name')}</span>
      <input
        class="field"
        value={shown}
        maxLength={14}
        autocomplete="nickname"
        enterkeyhint="done"
        onChange={(e) => {
          const name = cleanName(e.currentTarget.value, shown);
          e.currentTarget.value = name;
          setLook(0, { ...mine, name });
        }}
      />
    </label>
  );
}

/** Le code en lettres pleines : au pochoir, un N se lit mal au téléphone. */
export function RoomName({ code }: { code: string }) {
  const [before, after] = t('lobby.room', { code: '|' }).split('|');
  return (
    <>
      {before}
      <span class="plain-code">{code}</span>
      {after}
    </>
  );
}

/** Salon ouvert : partager le code, voir qui est là, passer à la carte. */
function Inside() {
  const v = roomView.value!;
  const mine = v.players[v.me];
  const other = v.players[1 - v.me];
  const alone = !other;
  return (
    <>
      <Connection />
      {alone && (
        <>
          <p>{t('lobby.share.tip')}</p>
          <div class="share-row">
            <Btn paint="mist" autofocus onClick={() => void copy(v.code)}>
              <IconCopy />
              {t('lobby.copy')}
            </Btn>
            {typeof navigator.share === 'function' && (
              <Btn
                paint="steel2"
                onClick={() => {
                  // l'utilisateur peut fermer la feuille de partage : ce n'est pas une erreur
                  navigator.share({ title: 'MotorCoop', text: t('lobby.share.text', { code: v.code }), url: inviteUrl(v.code) }).catch(() => undefined);
                }}
              >
                <IconShare />
                {t('lobby.share')}
              </Btn>
            )}
          </div>
        </>
      )}
      <MyName />
      {other &&
        (v.me === 0 ? (
          <Btn paint="duo" big wide autofocus onClick={() => go('map')}>
            {t('lobby.choose')}
          </Btn>
        ) : (
          <>
            <p class="quiet">{t('lobby.hostChooses', { name: other.look.name })}</p>
            <Btn paint={mine?.ready ? 'steel2' : 'duo'} big wide autofocus onClick={() => (v.levelId ? go('map') : setReady(!mine?.ready))}>
              {v.levelId ? t('lobby.follow') : t(mine?.ready ? 'lobby.unready' : 'lobby.ready')}
            </Btn>
          </>
        ))}
      <div class="lobby-links">
        <button type="button" class="link" onClick={() => go('garage')}>
          {t('lobby.garage')}
        </button>
        {/* un lien d'invitation mène droit ici : l'invité n'a jamais vu l'écran titre ni son aide */}
        <button type="button" class="link" onClick={() => go('help')}>
          {t('lobby.help')}
        </button>
      </div>
    </>
  );
}

function Slot({ i }: { i: 0 | 1 }) {
  const v = roomView.value;
  const p = rider(i);
  const mine = v ? v.me === i : i === 0;
  const look = p?.look ?? (v ? null : i === 0 ? looks.value[0] : null);
  return (
    <figure class={`slot slot-${i + 1}${look ? '' : ' free'}`}>
      <Bike look={look ?? looks.value[1]} flip={i === 1} face={p?.face} />
      {v && (
        <figcaption>
          {p ? (
            <>
              <b>
                {p.look.name}
                {mine && <span class="quiet"> ({t('ui.you')})</span>}
              </b>
              <span class="slot-state">
                <span class={`lamp ${!p.present ? 'off' : p.ready ? 'on' : ''}`} />
                {t(!p.present ? 'lobby.away' : p.ready ? 'lobby.isReady' : 'lobby.notReady')}
              </span>
            </>
          ) : (
            <>
              <b>{t('lobby.empty')}</b>
              <span class="slot-state quiet">{t('lobby.empty.tip')}</span>
            </>
          )}
        </figcaption>
      )}
    </figure>
  );
}

export function Lobby() {
  const v = roomView.value;
  const [typed, setTyped] = useState(roomError.value?.code ?? '');
  const [leaving, setLeaving] = useState(false);
  const code = v?.code || (joining.value?.what === 'join' ? joining.value.code : typed);
  const leave = () => {
    closeRoom();
    backTo('title');
  };
  useEffect(() => {
    // arrivée par un lien d'invitation : on entre sans rien demander
    if (invitation.code && !roomView.peek() && !joining.peek()) {
      const clean = readCode(invitation.code);
      invitation.code = null;
      setTyped(clean);
      if (clean.length === CODE_LENGTH) void joinRoom(clean);
    }
  }, []);
  const ask = () => setLeaving(true);
  const occupied = !!v && !!v.players[1 - v.me];
  useEffect(() => {
    // à deux, Échap ou B demandent confirmation : on ne plante pas son coéquipier par mégarde
    if (!occupied) return;
    closers.unshift(ask);
    return () => void closers.splice(closers.indexOf(ask), 1);
  }, [occupied]);
  return (
    <Screen name="lobby" label={t('lobby.title')}>
      <div class="stage">
        <Scene horizon={0.63} tall={0.4} />
        <div class="title-shade" />
        <div class="faceoff">
          <Slot i={0} />
          <Slot i={1} />
        </div>
        <ContainerSign text={code} size={0.72} {...SIGN} />
      </div>
      <Bar title={v ? <RoomName code={v.code} /> : t('lobby.title')} onBack={v ? () => (occupied ? ask() : leave()) : undefined}>
        <DuelScore />
      </Bar>
      <div class="lobby-side">{v ? <Inside /> : <Entrance code={typed} setCode={setTyped} />}</div>
      {leaving && (
        <Dialog title={t('lobby.leave.sure')} onClose={() => setLeaving(false)}>
          <p>{t('lobby.leave.tip')}</p>
          <div class="row">
            <Btn paint="mist" onClick={() => setLeaving(false)}>
              {t('lobby.stay')}
            </Btn>
            <Btn paint="danger" onClick={leave}>
              {t('lobby.leave')}
            </Btn>
          </div>
        </Dialog>
      )}
    </Screen>
  );
}

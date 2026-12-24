import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { t } from '../../i18n';
import { looks, settings, type KeyMap } from '../../store';
import { Backdrop } from '../Backdrop';
import { Bike, useFaces } from '../Bike';
import { padPresent } from '../focus';
import { canFullscreen } from '../fullscreen';
import { Bar, Screen } from '../kit';
import { go } from '../nav';
import { Key, openKeys, Tabs } from './Settings';

type Page = 'ride' | 'duo' | 'keyboard' | 'pad' | 'touch';
const PAGES: Page[] = ['keyboard', 'pad', 'touch', 'ride', 'duo'];
/** On ouvre sur l'appareil que le joueur a en main. */
const page = signal<Page>(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'touch' : padPresent.peek() ? 'pad' : 'keyboard');
export function helpTab(step: -1 | 1): void {
  page.value = PAGES[(PAGES.indexOf(page.value) + step + PAGES.length) % PAGES.length];
}

/** Les touches de chaque joueur, disposées comme sous ses doigts, et telles qu'il les a réglées. */
function KeySet({ map, player }: { map: KeyMap; player: 0 | 1 }) {
  const key = (a: keyof KeyMap, text: string) => (
    <div class={`hk hk-${a}`}>
      <Key code={map[a]} />
      <span>{text}</span>
    </div>
  );
  return (
    <section class={`keyset who-${player + 1}`}>
      <h2>{t(`garage.p${player + 1}`)}</h2>
      <div class="hk-grid">
        {key('throttle', t('help.throttle'))}
        {key('back', t('help.back'))}
        {key('brake', t('help.brake'))}
        {key('forward', t('help.forward'))}
        {key('respawn', t('help.respawn'))}
        {key('horn', t('help.horn'))}
      </div>
    </section>
  );
}

const Tag = ({ x, y, anchor = 'start', children }: { x: number; y: number; anchor?: 'start' | 'end' | 'middle'; children: ComponentChildren }) => (
  <text x={x} y={y} text-anchor={anchor}>
    {children}
  </text>
);

function PadDrawing() {
  return (
    <svg class="diagram" viewBox="0 0 640 330" role="img" aria-label={t('help.pad')}>
      <g class="d-body">
        <path d="M214 92Q230 82 262 82H378Q410 82 426 92Q470 100 488 160L508 236Q514 276 484 282Q462 284 446 258L424 226H216L194 258Q178 284 156 282Q126 276 132 236L152 160Q170 100 214 92Z" />
        <path class="d-lit" d="M206 72Q206 50 232 48L252 50V74Q226 76 212 86ZM434 72Q434 50 408 48L388 50V74Q414 76 428 86Z" />
        <circle class="d-lit" cx="216" cy="138" r="27" />
        <circle class="d-dark" cx="216" cy="138" r="15" />
        <circle class="d-dark" cx="372" cy="194" r="24" />
        <path class="d-lit" d="M259 171h18v14h14v18h-14v14h-18v-14h-14v-18h14z" />
        <circle class="d-lit" cx="424" cy="116" r="12" />
        <circle class="d-lit" cx="446" cy="138" r="12" />
        <circle class="d-lit" cx="424" cy="160" r="12" />
        <circle class="d-dark" cx="402" cy="138" r="12" />
        <rect class="d-lit" x="336" y="126" width="22" height="11" />
      </g>
      <g class="d-letters">
        <Tag x={229} y={67} anchor="middle">
          LT
        </Tag>
        <Tag x={411} y={67} anchor="middle">
          RT
        </Tag>
        <Tag x={424} y={121} anchor="middle">
          Y
        </Tag>
        <Tag x={446} y={143} anchor="middle">
          B
        </Tag>
        <Tag x={424} y={165} anchor="middle">
          A
        </Tag>
      </g>
      <g class="d-lines">
        <path d="M206 60H150M434 60H490M189 138H118M436 114L500 104M458 138H508M436 162L506 176M268 217V296M347 126V22" />
      </g>
      <g class="d-text">
        <Tag x={144} y={65} anchor="end">
          {t('hud.brake')}
        </Tag>
        <Tag x={496} y={65}>{t('hud.throttle')}</Tag>
        <Tag x={112} y={143} anchor="end">
          {t('help.lean')}
        </Tag>
        <Tag x={506} y={108}>{t('help.horn')}</Tag>
        <Tag x={514} y={143}>{t('hud.checkpoint')}</Tag>
        <Tag x={512} y={182}>{t('hud.throttle')}</Tag>
        <Tag x={268} y={314} anchor="middle">
          {t('help.emote')}
        </Tag>
        <Tag x={347} y={16} anchor="middle">
          {t('help.pause')}
        </Tag>
      </g>
    </svg>
  );
}

function TouchDrawing() {
  const btn = (x: number, y: number, r: number, cls = 'd-lit') => <circle class={cls} cx={x} cy={y} r={r} />;
  return (
    <svg class="diagram" viewBox="0 0 640 330" role="img" aria-label={t('help.touch')}>
      <g class="d-body">
        <rect x="104" y="40" width="432" height="216" rx="24" />
        <rect class="d-dark" x="122" y="54" width="396" height="188" rx="8" />
        <path class="d-ground" d="M122 200L250 196L320 170L352 196L518 190V242H122Z" />
        {btn(158, 206, 25)}
        {btn(216, 206, 25)}
        {btn(156, 152, 15)}
        {btn(424, 206, 25)}
        {btn(482, 206, 25)}
        {btn(484, 152, 15)}
      </g>
      <g class="d-glyph">
        <path d="M166 212a9 9 0 1 0-13-9M208 212a9 9 0 1 1 13-9" />
        <path class="f" d="M147 200h12l-6 8zM227 200h-12l6 8z" />
        <circle cx="424" cy="206" r="9" />
        <path class="f" d="M471 198h6l8 8-8 8h-6l8-8zM481 198h6l8 8-8 8h-6l8-8z" />
        <path class="f" d="M148 149h4l7-5v16l-7-5h-4zM480 160v-16h11l-3 4 3 4h-8v8z" />
      </g>
      <g class="d-lines">
        <path d="M187 236V276M453 236V276M141 152H84M499 152H556" />
      </g>
      <g class="d-text">
        <Tag x={187} y={296} anchor="middle">
          {t('help.touch.left')}
        </Tag>
        <Tag x={453} y={296} anchor="middle">
          {t('help.touch.right')}
        </Tag>
        <Tag x={78} y={157} anchor="end">
          {t('help.horn')}
        </Tag>
        <Tag x={562} y={157}>{t('hud.checkpoint')}</Tag>
      </g>
    </svg>
  );
}

interface Rider {
  /** 1 = second joueur */
  p?: 1;
  left: number;
  bottom: number;
  turn?: number;
  lean?: number;
}
interface Lesson {
  ground: string;
  /** dessiné sur le relief, derrière les motos */
  props?: ComponentChildren;
  riders: Rider[];
}
const GREEN = '#5fae6b';
const flag = (
  <g>
    <path d="M44 160V62" stroke="#dce4e0" stroke-width="5" />
    <path d="M46 62H88L78 78L88 94H46Z" fill={GREEN} />
  </g>
);
/** Petites scènes : le relief, puis la ou les motos posées dessus dans la bonne posture. */
const RIDE: Lesson[] = [
  { ground: 'M0 150H70Q140 148 182 100H190V190H0Z', riders: [{ left: 32, bottom: 30, turn: -27, lean: -1 }] },
  { ground: 'M0 168H62V190H0ZM156 190V152L240 172V190Z', riders: [{ left: 34, bottom: 44, turn: 10 }] },
  { ground: 'M0 176Q60 172 240 60V190H0Z', riders: [{ left: 36, bottom: 25, turn: -28, lean: 1 }] },
  { ground: 'M0 160H240V190H0Z', props: flag, riders: [{ left: 44, bottom: 15 }] },
];
/** Le vert signal est ici ce qu'il est en jeu : tout ce qui se fait à deux. */
const DUO: Lesson[] = [
  {
    ground: 'M0 150H112V190H0ZM204 150H240V190H204Z',
    props: (
      <g>
        <path d="M112 150H204V158H112Z" fill="#7d8f98" />
        <path d="M10 150L16 143H82L88 150Z" fill={GREEN} />
        <path d="M49 150V174H158V160" fill="none" stroke={GREEN} stroke-width="4" />
      </g>
    ),
    riders: [{ left: 3, bottom: 24 }, { p: 1, left: 49, bottom: 21 }],
  },
  {
    ground: 'M0 160H240V190H0Z',
    props: (
      <g>
        <path d="M181 160V104M196 160V104" stroke="#7d8f98" stroke-width="6" />
        <path d="M138 96H238V106H138Z" fill={GREEN} />
        <path d="M150 150V122M142 131L150 121L158 131" fill="none" stroke={GREEN} stroke-width="5" />
        <circle cx="21" cy="163" r="10" fill={GREEN} />
        <circle cx="45" cy="163" r="10" fill={GREEN} />
      </g>
    ),
    riders: [{ left: 3, bottom: 18, lean: -1 }, { p: 1, left: 61, bottom: 49.5 }],
  },
  {
    ground: 'M0 160H240V190H0Z',
    props: (
      <g>
        <path d="M22 160V50H64" fill="none" stroke="#dce4e0" stroke-width="5" />
        <path d="M46 42H94V64H46Z" fill="#141b20" />
        <circle cx="59" cy="53" r="7" fill={GREEN} />
        <circle cx="81" cy="53" r="7" fill={GREEN} />
      </g>
    ),
    riders: [{ left: 23, bottom: 15 }, { p: 1, left: 61, bottom: 15 }],
  },
  {
    ground: 'M0 160H240V190H0Z',
    props: (
      <g>
        {flag}
        <path d="M110 40H226V52H110Z" fill="#141b20" />
        <path d="M110 40H196V52H110Z" fill={GREEN} />
      </g>
    ),
    riders: [{ left: 22, bottom: 15 }, { p: 1, left: 61, bottom: 15 }],
  },
];

function Lessons({ of, scenes }: { of: 'ride' | 'duo'; scenes: Lesson[] }) {
  const both = looks.value;
  const faces = useFaces(both);
  return (
    <ol class="lessons">
      {scenes.map((s, i) => (
        <li key={i}>
          <div class={`scene${s.riders.length > 1 ? ' scene-duo' : ''}`}>
            <svg viewBox="0 0 240 190" aria-hidden="true">
              <path d={s.ground} fill="#0c161c" />
              {s.props}
            </svg>
            {s.riders.map(({ p = 0, left, bottom, turn = 0, lean = 0 }) => (
              <Bike key={p} look={both[p]} face={faces[p]} lean={lean} style={{ left: `${left}%`, bottom: `${bottom}%`, rotate: `${turn}deg` }} />
            ))}
          </div>
          <h2>{t(`help.${of}.${i + 1}.t`)}</h2>
          <p>{t(`help.${of}.${i + 1}`)}</p>
        </li>
      ))}
    </ol>
  );
}

function Panel() {
  switch (page.value) {
    case 'keyboard':
      return (
        <>
          <div class="keysets">
            <KeySet map={settings.value.keys[1]} player={1} />
            <KeySet map={settings.value.keys[0]} player={0} />
          </div>
          <p>{t('help.solo')}</p>
          <p>{t('help.emotes.keys')}</p>
          <button
            type="button"
            class="link"
            onClick={() => {
              openKeys();
              go('settings');
            }}
          >
            {t('help.change')}
          </button>
        </>
      );
    case 'pad':
      return (
        <>
          <PadDrawing />
          <p>{t('help.pads2')}</p>
        </>
      );
    case 'touch':
      return (
        <>
          <TouchDrawing />
          <p>{t('help.touch.emote')}</p>
          {!canFullscreen() && <p>{t('help.touch.iphone')}</p>}
        </>
      );
    case 'duo':
      return <Lessons key="duo" of="duo" scenes={DUO} />;
    default:
      return <Lessons key="ride" of="ride" scenes={RIDE} />;
  }
}

export function Help() {
  return (
    <Screen name="help" label={t('help.title')}>
      <Backdrop dim={0.72} />
      <Bar title={t('help.title')} />
      <Tabs label={t('help.title')} tabs={PAGES.map((id) => ({ id, name: t(`help.${id}`) }))} value={page.value} onPick={(v) => (page.value = v)}>
        <Panel />
      </Tabs>
    </Screen>
  );
}

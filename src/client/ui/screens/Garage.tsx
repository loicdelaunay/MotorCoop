import { signal } from '@preact/signals';
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { BIKE_IDS, BIKES } from '@shared/bikes';
import {
  ACCESSORIES,
  BUILTIN_FACES,
  cleanName,
  DECALS,
  EXHAUSTS,
  HELMETS,
  PAINTS,
  WHEELS,
  type FaceSet,
  type PlayerLook,
  type Unlock,
} from '@shared/cosmetics';
import { isUnlocked } from '@shared/progress';
import type { BikeId } from '@shared/types';
import type { Showroom } from '../../render/showroom';
import { lang, t } from '../../i18n';
import { looks, setLook } from '../../store';
import { Accessory, BikeArt, Decal, Exhaust, Helmet, paintHex, Wheel } from '../art/BikeArt';
import { useImage, useNoImage } from '../Backdrop';
import { Bike } from '../Bike';
import { GarageArt } from '../GarageArt';
import { counters, mode, ruleOf, type UnlockedItem } from '../flow';
import { lastInput } from '../focus';
import { IconDice, IconLock } from '../icons';
import { Bar, Btn, closers, Screen, Scroll, Seg, toast } from '../kit';
import { audio, loadDrawnFaces, loadFace, loadShowroom } from '../modules';

type Side = 'bike' | 'rider';
type Part = 'model' | 'paint' | 'accent' | 'wheels' | 'exhaust' | 'decal' | 'name' | 'face' | 'helmet' | 'suit' | 'suitAccent' | 'accessory';
const PARTS: Record<Side, Part[]> = {
  bike: ['model', 'paint', 'accent', 'wheels', 'exhaust', 'decal'],
  rider: ['face', 'helmet', 'suit', 'suitAccent', 'accessory', 'name'],
};

const side = signal<Side>('bike');
const part = signal<Part>('model');
const slot = signal<0 | 1>(0);
/** Objet verrouillé qu'on essaie : visible sur l'aperçu, jamais enregistré. */
const trying = signal<Partial<PlayerLook> | null>(null);

export function openGarageAt(i: UnlockedItem): void {
  side.value = i.slot === 'helmet' || i.slot === 'accessory' ? 'rider' : 'bike';
  part.value = i.slot === 'bike' ? 'model' : i.slot;
}

function needText(u: Unlock): string {
  if (u.type === 'free') return '';
  const c = counters.value;
  const have = u.type === 'medals' ? c.medals : u.type === 'gold' ? c.gold : c.coop;
  if (u.n === 1 && u.type !== 'gold') return t(`garage.need.${u.type}1`);
  return t(`garage.need.${u.type}`, { n: u.n, have });
}

const edit = (p: Partial<PlayerLook>) => {
  trying.value = null;
  setLook(slot.value, { ...looks.peek()[slot.value], ...p });
};

// ───────────────────────── aperçu ─────────────────────────

/** Aperçu vivant ; tant que le rendu n'est pas chargé (ou sans WebGL), la moto dessinée tient la place. */
function Preview({ look, face, box }: { look: PlayerLook; face: FaceSet | null; box: RefObject<HTMLDivElement | null> }) {
  const host = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Showroom | null>(null);
  const latest = useRef({ look, face });
  latest.current = { look, face };
  useEffect(() => {
    let gone = false;
    let made: Showroom | null = null;
    loadShowroom()
      .then((m) => m.Showroom.create(host.current!, latest.current.look, latest.current.face))
      .then((s) => {
        if (gone) return s.destroy();
        made = s;
        void s.setLook(latest.current.look);
        void s.setFace(latest.current.face);
        setRoom(s);
      })
      .catch((e: unknown) => console.warn('[garage] aperçu animé indisponible', e));
    const ro = new ResizeObserver(() => made?.resize());
    ro.observe(host.current!);
    return () => {
      gone = true;
      ro.disconnect();
      made?.destroy();
    };
  }, []);
  useEffect(() => void room?.setLook(look), [room, look]);
  useEffect(() => void room?.setFace(face), [room, face]);
  return (
    <div class="preview" ref={box}>
      <div class="preview-gl" ref={host} aria-hidden="true" />
      {!room && <BikeArt look={look} photo={face?.neutral} />}
      {room && (
        <Btn paint="steel2" class="rev" onClick={() => (room.rev(), audio.rev(look))}>
          {t('garage.rev')}
        </Btn>
      )}
    </div>
  );
}

// ───────────────────────── options ─────────────────────────

interface TileProps {
  label: string;
  on: boolean;
  rule?: Unlock;
  patch: Partial<PlayerLook>;
  children: ComponentChildren;
  class?: string;
}
/** Une option. Verrouillée, elle s'essaie quand même et dit comment l'obtenir. */
function Tile({ label, on, rule, patch, children, class: cls = '' }: TileProps) {
  const locked = !!rule && !isUnlocked(rule, counters.value);
  const tried = locked && trying.value !== null && Object.entries(patch).every(([k, v]) => trying.value![k as keyof PlayerLook] === v);
  return (
    <button
      type="button"
      role="radio"
      class={`tile plate ${cls}${locked ? ' locked' : ''}${tried ? ' tried' : ''}`}
      aria-checked={on}
      tabIndex={on ? 0 : -1}
      aria-label={locked ? `${label}. ${t('garage.locked')}. ${needText(rule!)}` : label}
      data-autofocus={on ? '' : undefined}
      onClick={() => (locked ? (trying.value = patch) : edit(patch))}
    >
      {locked && <IconLock />}
      <span class="tile-art">{children}</span>
      <span class="tile-name">{label}</span>
    </button>
  );
}

const Art = ({ box, children }: { box: string; children: ComponentChildren }) => (
  <svg viewBox={box} aria-hidden="true">
    {children}
  </svg>
);

function Stats({ id }: { id: BikeId }) {
  const s = BIKES[id].stats;
  return (
    <dl class="stats">
      {(['power', 'agility', 'stability', 'grip'] as const).map((k) => (
        <div key={k}>
          <dt>{t(`garage.stat.${k}`)}</dt>
          <dd>
            <span class="sr">{t('garage.stat.sr', { name: t(`garage.stat.${k}`), n: s[k] })}</span>
            {[1, 2, 3, 4, 5].map((i) => (
              <i key={i} class={i <= s[k] ? 'on' : ''} />
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Paints({ field, look }: { field: 'paint' | 'accent' | 'suit' | 'suitAccent'; look: PlayerLook }) {
  return (
    <div class="paints" role="radiogroup" aria-label={t(`garage.${field}`)}>
      {PAINTS.map((p, i) => (
        <button
          key={p.id}
          type="button"
          role="radio"
          class="paint"
          aria-checked={look[field] === i}
          tabIndex={look[field] === i ? 0 : -1}
          aria-label={p[lang.value]}
          title={p[lang.value]}
          data-autofocus={look[field] === i ? '' : undefined}
          onClick={() => edit({ [field]: i })}
        >
          <span style={{ background: paintHex(i) }} />
        </button>
      ))}
    </div>
  );
}

function NumberPicker({ look }: { look: PlayerLook }) {
  const set = (n: number) => edit({ number: (n + 100) % 100 });
  return (
    <div class="number">
      <Btn paint="steel2" class="icon-only" aria-label={t('garage.minus')} onClick={() => set(look.number - 1)}>
        <span class="stencil">−</span>
      </Btn>
      <input
        class="field stencil num"
        inputMode="numeric"
        aria-label={t('garage.number')}
        value={look.number}
        onInput={(e) => {
          const v = Number(e.currentTarget.value.replace(/\D/g, '').slice(-2));
          e.currentTarget.value = String(v);
          edit({ number: v });
        }}
      />
      <Btn paint="steel2" class="icon-only" aria-label={t('garage.plus')} onClick={() => set(look.number + 1)}>
        <span class="stencil">+</span>
      </Btn>
      <p class="quiet">{t('garage.number.tip')}</p>
    </div>
  );
}

function FaceOptions({ look, photo, onShoot, onDelete }: { look: PlayerLook; photo: FaceSet | null; onShoot(): void; onDelete(): void }) {
  const [drawn, setDrawn] = useState<FaceSet[]>([]);
  useEffect(() => {
    let alive = true;
    loadDrawnFaces().then(
      (f) => alive && setDrawn(f),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  return (
    <>
      <div class="tiles" role="radiogroup" aria-label={t('garage.face')}>
        {photo && (
          <Tile label={t('garage.face.mine')} on={look.face === -1} patch={{ face: -1 }}>
            <img src={photo.neutral} alt="" />
          </Tile>
        )}
        {Array.from({ length: BUILTIN_FACES }, (_, i) => (
          <Tile key={i} label={t('garage.face.draw', { n: i + 1 })} on={look.face === i} patch={{ face: i }}>
            {drawn[i] && <img src={drawn[i].neutral} alt="" />}
          </Tile>
        ))}
      </div>
      <div class="face-actions">
        <Btn paint="mist" onClick={onShoot}>
          {t(photo ? 'garage.face.again' : 'garage.face.shoot')}
        </Btn>
        {photo && (
          <Btn paint="steel2" onClick={onDelete}>
            {t('garage.face.delete')}
          </Btn>
        )}
      </div>
      <p class="quiet">{t('garage.face.tip')}</p>
    </>
  );
}

function Options({ look, saved, photo, onShoot, onDelete }: { look: PlayerLook; saved: PlayerLook; photo: FaceSet | null; onShoot(): void; onDelete(): void }) {
  const p = part.value;
  const accent = paintHex(look.accent);
  const suit = paintHex(look.suit);
  const trim = paintHex(look.suitAccent);
  const rule = (s: UnlockedItem['slot'], id: string) => ruleOf({ slot: s, id });
  switch (p) {
    case 'model':
      return (
        <>
          <div class="tiles models" role="radiogroup" aria-label={t('garage.model')}>
            {BIKE_IDS.map((id) => (
              <Tile key={id} label={BIKES[id].name} on={saved.bike === id} rule={rule('bike', id)} patch={{ bike: id }}>
                <Bike look={{ ...look, bike: id }} rider={false} />
              </Tile>
            ))}
          </div>
          <p>{t(`garage.${look.bike}.tip`)}</p>
          <Stats id={look.bike} />
        </>
      );
    case 'paint':
    case 'accent':
    case 'suit':
    case 'suitAccent':
      return (
        <>
          <Paints field={p} look={look} />
          <p class="paint-name">{PAINTS[look[p]][lang.value]}</p>
        </>
      );
    case 'wheels':
      return (
        <div class="tiles" role="radiogroup" aria-label={t('garage.wheels')}>
          {WHEELS.map((id) => (
            <Tile key={id} label={t(`garage.wheels.${id}`)} on={saved.wheels === id} rule={rule('wheels', id)} patch={{ wheels: id }}>
              <Art box="-35 -35 70 70">
                <Wheel kind={id} />
              </Art>
            </Tile>
          ))}
        </div>
      );
    case 'exhaust':
      return (
        <div class="tiles" role="radiogroup" aria-label={t('garage.exhaust')}>
          {EXHAUSTS.map((id) => (
            <Tile key={id} label={t(`garage.exhaust.${id}`)} on={saved.exhaust === id} rule={rule('exhaust', id)} patch={{ exhaust: id }}>
              <Art box="-92 -76 122 98">
                <Exhaust kind={id} />
              </Art>
            </Tile>
          ))}
        </div>
      );
    case 'decal':
      return (
        <>
          <div class="tiles" role="radiogroup" aria-label={t('garage.decal')}>
            {DECALS.map((id) => (
              <Tile key={id} label={t(`garage.decal.${id}`)} on={saved.decal === id} rule={rule('decal', id)} patch={{ decal: id }}>
                <Art box="-36 -24 72 48">
                  <rect x="-34" y="-20" width="68" height="40" fill={paintHex(look.paint)} />
                  <Decal kind={id} color={accent} number={look.number} />
                </Art>
              </Tile>
            ))}
          </div>
          <NumberPicker look={look} />
        </>
      );
    case 'helmet':
      return (
        <div class="tiles" role="radiogroup" aria-label={t('garage.helmet')}>
          {HELMETS.map((id) => (
            <Tile key={id} label={t(`garage.helmet.${id}`)} on={saved.helmet === id} rule={rule('helmet', id)} patch={{ helmet: id }}>
              <Art box={id === 'welder' ? '-30 -42 60 60' : '-30 -30 60 60'}>
                <Helmet kind={id} color={suit} trim={trim} />
              </Art>
            </Tile>
          ))}
        </div>
      );
    case 'accessory':
      return (
        <div class="tiles" role="radiogroup" aria-label={t('garage.accessory')}>
          {ACCESSORIES.map((id) => (
            <Tile key={id} label={t(`garage.accessory.${id}`)} on={saved.accessory === id} rule={rule('accessory', id)} patch={{ accessory: id }}>
              {id === 'none' ? (
                <span class="none" />
              ) : (
                <Art box={{ scarf: '-70 -122 80 46', cape: '-92 -104 100 80', backpack: '-58 -112 50 70', duck: '-84 -72 54 40', antenna: '-128 -134 80 104' }[id]}>
                  <Accessory kind={id} color={trim} />
                </Art>
              )}
            </Tile>
          ))}
        </div>
      );
    case 'face':
      return <FaceOptions look={look} photo={photo} onShoot={onShoot} onDelete={onDelete} />;
    case 'name':
      return (
        <label class="name-edit">
          <input
            class="field"
            data-autofocus=""
            value={look.name}
            maxLength={14}
            autocomplete="nickname"
            enterkeyhint="done"
            aria-label={t('garage.name')}
            onChange={(e) => {
              const name = cleanName(e.currentTarget.value, look.name);
              e.currentTarget.value = name;
              edit({ name });
            }}
          />
          <span class="quiet">{t('garage.name.tip')}</span>
        </label>
      );
  }
}

/** Tirage au sort parmi ce que le joueur possède ; nom et visage ne bougent pas. */
function shuffle(look: PlayerLook): Partial<PlayerLook> {
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];
  const own = <T extends string>(s: UnlockedItem['slot'], ids: readonly T[]): T => pick(ids.filter((id) => isUnlocked(ruleOf({ slot: s, id }), counters.peek())));
  const paint = pick(PAINTS.map((_, i) => i));
  const suit = pick(PAINTS.map((_, i) => i));
  return {
    bike: own('bike', BIKE_IDS),
    paint,
    // une garniture de la même couleur que la peinture disparaîtrait
    accent: pick(PAINTS.map((_, i) => i).filter((i) => i !== paint)),
    suit,
    suitAccent: pick(PAINTS.map((_, i) => i).filter((i) => i !== suit)),
    wheels: own('wheels', WHEELS),
    exhaust: own('exhaust', EXHAUSTS),
    decal: own('decal', DECALS),
    number: Math.floor(Math.random() * 100),
    helmet: own('helmet', HELMETS),
    accessory: own('accessory', ACCESSORIES),
    face: look.face,
  };
}

/** Onglet précédent ou suivant, pour les gâchettes de la manette. */
export function garageTab(step: -1 | 1): void {
  const all = [...PARTS.bike, ...PARTS.rider];
  const i = (all.indexOf(part.value) + step + all.length) % all.length;
  side.value = i < PARTS.bike.length ? 'bike' : 'rider';
  part.value = all[i];
  trying.value = null;
}

type Booth = Awaited<ReturnType<typeof loadFace>>;

export function Garage() {
  // en ligne, chacun n'habille que son pilote : le premier profil
  if (mode.value === 'net' && slot.peek() !== 0) slot.value = 0;
  const s = slot.value;
  const saved = looks.value[s];
  const look = trying.value ? { ...saved, ...trying.value } : saved;
  const art = useImage('ui/garage');
  const bare = useNoImage('ui/garage');
  const preview = useRef<HTMLDivElement>(null);
  const [photos, setPhotos] = useState<[FaceSet | null, FaceSet | null]>([null, null]);
  const [booth, setBooth] = useState<Booth | null>(null);
  const list = PARTS[side.value];

  useEffect(() => {
    let alive = true;
    // le module visage est lourd : il ne se charge que si une photo existe, ou quand on ouvre l'onglet
    if (part.value === 'face' || looks.peek().some((l) => l.face < 0))
      loadFace().then(
        (m) => alive && setPhotos([m.loadFace(0), m.loadFace(1)]),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [part.value === 'face']);
  useEffect(
    () => () => {
      trying.value = null;
    },
    [],
  );
  useEffect(() => {
    if (!booth) return;
    const close = () => setBooth(null);
    closers.push(close);
    return () => void closers.splice(closers.indexOf(close), 1);
  }, [booth]);
  // au clavier et à la manette, changer d'onglet par les gâchettes garde le focus dans la colonne
  useLayoutEffect(() => {
    if (lastInput.value === 'pad' && !document.querySelector('.options :focus, .rail :focus')) document.querySelector<HTMLElement>('.rail [aria-selected=true]')?.focus();
  }, [part.value]);

  const tryRule = trying.value ? Object.entries(trying.value).map(([k, v]) => ruleOf({ slot: k as UnlockedItem['slot'], id: String(v) }))[0] : null;
  const shoot = () =>
    void loadFace().then(setBooth, () => {
      toast(t('garage.face.fail'), true);
    });

  return (
    <Screen name="garage" label={t('garage.title')}>
      <div class="stage" aria-hidden="true">
        {art ? <GarageArt src={art} preview={preview} /> : bare && <Workshop />}
        <div class="garage-shade" />
      </div>
      <Bar title={t('garage.title')}>
        {mode.value !== 'net' && (
          <div class="who" role="radiogroup" aria-label={t('garage.rider')}>
            {([0, 1] as const).map((i) => (
              <button
                key={i}
                type="button"
                role="radio"
                class={`plate ${s === i ? `is-p${i + 1}` : ''}`}
                aria-checked={s === i}
                onClick={() => {
                  trying.value = null;
                  slot.value = i;
                }}
              >
                {t(`garage.p${i + 1}`)}
              </button>
            ))}
          </div>
        )}
      </Bar>
      <div class="garage">
        <div class="shop">
          <Seg
            label={t('garage.title')}
            value={side.value}
            options={[
              { value: 'bike', label: t('garage.bike') },
              { value: 'rider', label: t('garage.rider') },
            ]}
            onPick={(v) => {
              side.value = v;
              part.value = PARTS[v][0];
              trying.value = null;
            }}
          />
          <div class="rail" role="tablist" aria-orientation="vertical" aria-label={t(`garage.${side.value}`)}>
            {list.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={part.value === id}
                tabIndex={part.value === id ? 0 : -1}
                onClick={() => {
                  part.value = id;
                  trying.value = null;
                }}
              >
                {t(`garage.${id}`)}
              </button>
            ))}
          </div>
          <div class="options plate" role="tabpanel" aria-label={t(`garage.${part.value}`)}>
            <Scroll class="options-scroll" key={part.value}>
              <Options
                look={look}
                saved={saved}
                photo={photos[s]}
                onShoot={shoot}
                onDelete={() =>
                  void loadFace().then((m) => {
                    m.saveFace(s, null);
                    setPhotos((p) => (s === 0 ? [null, p[1]] : [p[0], null]));
                    if (saved.face < 0) edit({ face: s });
                  })
                }
              />
            </Scroll>
            <p class={`need${tryRule ? ' on' : ''}`} role="status">
              {tryRule && (
                <>
                  <IconLock />
                  {needText(tryRule)}
                </>
              )}
            </p>
          </div>
        </div>
        <div class="turntable">
          <Preview box={preview} look={look} face={look.face < 0 ? photos[s] : null} />
          <p class="plate-name stencil">{look.name}</p>
          <Btn
            class="dice"
            aria-label={t('garage.random')}
            onClick={() => {
              edit(shuffle(saved));
            }}
          >
            <IconDice />
            <span>{t('garage.random')}</span>
          </Btn>
        </div>
      </div>
      {booth && (
        <div class="booth" role="dialog" aria-modal="true" aria-label={t('garage.face.shoot')}>
          <booth.FaceBooth
            onDone={(f) => {
              booth.saveFace(s, f);
              setPhotos((p) => (s === 0 ? [f, p[1]] : [p[0], f]));
              edit({ face: -1 });
              audio.ui('unlock');
              setBooth(null);
            }}
            onCancel={() => setBooth(null)}
          />
        </div>
      )}
    </Screen>
  );
}

/** Atelier dans un conteneur, dessiné. Le plateau et sa lampe viennent de l'aperçu. */
function Workshop() {
  return (
    <>
      <svg class="workshop" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice">
        <defs>
          <pattern id="ws-ribs" width="46" height="900" patternUnits="userSpaceOnUse">
            <rect width="46" height="900" fill="#22343c" />
            <rect width="18" height="900" fill="#1a2930" />
            <rect x="18" width="5" height="900" fill="#31464f" />
          </pattern>
        </defs>
        <path d="M0 0H1600V900H0Z" fill="url(#ws-ribs)" />
        <path d="M0 0H1600V34H0Z" fill="#131f25" />
        <path d="M0 742H1600V900H0Z" fill="#121c21" />
        <path d="M0 742H1600V752H0Z" fill="#2b3d45" />
        {/* établi et outils au mur */}
        <g fill="#10191e">
          <path d="M1290 560h310v18h-310zM1306 578h16v164h-16zM1560 578h16v164h-16zM1330 640h226v12h-226z" />
          <path d="M1338 520h60v40h-60zM1420 500h34v60h-34zM1470 532h84v28h-84z" />
          <path d="M1330 250h14v120h-14zM1322 238h30v24h-30zM1380 246c-14 6-16 24-4 32v104h14V278c12-8 10-26-4-32v18h-6zM1430 240h60v10h-60zM1454 250h12v130h-12zM1520 244l24 10-52 120-12-6z" />
          <circle cx="1150" cy="690" r="54" />
          <circle cx="1238" cy="694" r="48" />
        </g>
        <circle cx="1150" cy="690" r="22" fill="#22343c" />
        <circle cx="1238" cy="694" r="20" fill="#22343c" />
      </svg>
    </>
  );
}

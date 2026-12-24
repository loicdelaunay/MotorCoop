import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { lang, setLang, t } from '../../i18n';
import { keyLabel, loadKeyLayout } from '../../game/input/keyboard';
import '../../game/texts';
import { DEFAULT_KEYS, progress, settings, type KeyMap, type Settings as Config } from '../../store';
import { Backdrop } from '../Backdrop';
import { counters } from '../flow';
import { Bar, Btn, closers, Dialog, Screen, Scroll, Seg, Slider, Switch, toast } from '../kit';
import { eraseBests } from '../records';

type Page = 'sound' | 'screen' | 'keys' | 'save';
const PAGES: Page[] = ['sound', 'screen', 'keys', 'save'];
const page = signal<Page>('sound');
export function settingsTab(step: -1 | 1): void {
  page.value = PAGES[(PAGES.indexOf(page.value) + step + PAGES.length) % PAGES.length];
}
/** Ouvre directement les touches, depuis l'aide. */
export const openKeys = (): void => void (page.value = 'keys');

const set = (p: Partial<Config>) => {
  settings.value = { ...settings.peek(), ...p };
};
/** Disposition réelle du clavier : Chrome la donne après coup, les étiquettes se corrigent alors. */
const layoutReady = signal(0);
void loadKeyLayout().then(() => layoutReady.value++);
export const keyName = (code: string): string => {
  void layoutReady.value;
  return keyLabel(code, t);
};

/** Touche dessinée. La police n'a que les flèches verticales : on tourne celles qui manquent. */
export function Key({ code }: { code: string }) {
  const name = keyName(code);
  const turn = name === '←' ? -90 : name === '→' ? 90 : 0;
  return <kbd>{turn ? <span class="turn" style={{ rotate: `${turn}deg` }}>↑</span> : name}</kbd>;
}

function Row({ label, tip, children, wide }: { label: string; tip?: string; children: ComponentChildren; wide?: boolean }) {
  return (
    <div class={`opt${wide ? ' opt-wide' : ''}`}>
      <div class="opt-label">
        <span>{label}</span>
        {tip && <small class="quiet">{tip}</small>}
      </div>
      <div class="opt-ctl">{children}</div>
    </div>
  );
}

function Volume({ k }: { k: 'master' | 'music' | 'sfx' }) {
  const v = Math.round(settings.value[k] * 100);
  return (
    <Row label={t(`set.${k}`)}>
      <Slider label={t(`set.${k}`)} value={v} text={`${v} %`} onInput={(n) => set({ [k]: n / 100 })} />
      <output class="num">{v}</output>
    </Row>
  );
}

const ACTIONS = ['throttle', 'brake', 'back', 'forward', 'respawn', 'horn'] as const satisfies readonly (keyof KeyMap)[];
interface Spot {
  p: 0 | 1;
  a: keyof KeyMap;
}
/** Première autre action qui utilise la même touche, chez l'un ou l'autre joueur. */
function clash(keys: [KeyMap, KeyMap], s: Spot): Spot | null {
  const code = keys[s.p][s.a];
  for (const p of [0, 1] as const) for (const a of ACTIONS) if ((p !== s.p || a !== s.a) && keys[p][a] === code) return { p, a };
  return null;
}

function Keys() {
  const keys = settings.value.keys;
  const [wait, setWait] = useState<Spot | null>(null);
  const first = ([0, 1] as const).flatMap((p) => ACTIONS.map((a) => ({ p, a }))).find((s) => clash(keys, s));
  const other = first && clash(keys, first);

  useEffect(() => {
    if (!wait) return;
    const stop = () => setWait(null);
    // capture : la touche choisie ne doit ni déplacer le focus ni activer un bouton
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') return stop();
      if (!e.code) return;
      const next: [KeyMap, KeyMap] = [{ ...keys[0] }, { ...keys[1] }];
      next[wait.p][wait.a] = e.code;
      set({ keys: next });
      stop();
    };
    const up = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', stop, true);
    closers.push(stop);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', stop, true);
      closers.splice(closers.indexOf(stop), 1);
    };
  }, [wait, keys]);

  return (
    <>
      <table class="keys">
        <thead>
          <tr>
            <td />
            <th scope="col" class="who-1">
              {t('garage.p1')}
            </th>
            <th scope="col" class="who-2">
              {t('garage.p2')}
            </th>
          </tr>
        </thead>
        <tbody>
          {ACTIONS.map((a) => (
            <tr key={a}>
              <th scope="row">{t(`set.key.${a}`)}</th>
              {([0, 1] as const).map((p) => {
                const listening = wait?.p === p && wait.a === a;
                const bad = clash(keys, { p, a }) !== null;
                const name = keyName(keys[p][a]);
                return (
                  <td key={p}>
                    <button
                      type="button"
                      class={`key-btn${bad ? ' bad' : ''}${listening ? ' listening' : ''}`}
                      aria-label={listening ? t('set.key.press') : t('set.key.change', { action: t(`set.key.${a}`), n: p + 1, key: name })}
                      onClick={() => setWait({ p, a })}
                    >
                      {listening ? <kbd>{t('set.key.press')}</kbd> : <Key code={keys[p][a]} />}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p role="status" class={first && other ? 'note plate is-danger' : 'quiet'}>
        {first && other ? t('set.key.conflict', { key: keyName(keys[first.p][first.a]), action: t(`set.key.${other.a}`), n: other.p + 1 }) : t('set.key.tip')}
      </p>
      <Btn
        paint="steel2"
        onClick={() => {
          set({ keys: [{ ...DEFAULT_KEYS[0] }, { ...DEFAULT_KEYS[1] }] });
          toast(t('set.key.resetDone'));
        }}
      >
        {t('set.key.reset')}
      </Btn>
    </>
  );
}

function Save() {
  const [sure, setSure] = useState(false);
  const n = Object.keys(progress.value).length;
  return (
    <>
      <Row label={t('set.lang')}>
        <Seg
          label={t('set.lang')}
          value={lang.value}
          options={[
            { value: 'fr', label: t('set.lang.fr') },
            { value: 'en', label: t('set.lang.en') },
          ]}
          onPick={setLang}
        />
      </Row>
      <Row label={t('set.erase')} tip={n ? t('set.erase.tip') : t('set.erase.none')}>
        <Btn paint="danger" disabled={!n} onClick={() => setSure(true)}>
          {t('set.erase')}
        </Btn>
      </Row>
      {sure && (
        <Dialog title={t('set.erase.sure')} onClose={() => setSure(false)}>
          <p>{t('set.erase.what', { m: counters.value.medals, n })}</p>
          <div class="row">
            <Btn paint="mist" onClick={() => setSure(false)}>
              {t('set.erase.keep')}
            </Btn>
            <Btn
              paint="danger"
              onClick={() => {
                progress.value = {};
                eraseBests();
                setSure(false);
                toast(t('set.erase.done'));
              }}
            >
              {t('set.erase.do')}
            </Btn>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Panel() {
  const s = settings.value;
  switch (page.value) {
    case 'sound':
      return (
        <>
          <Volume k="master" />
          <Volume k="music" />
          <Volume k="sfx" />
        </>
      );
    case 'screen':
      return (
        <>
          <Row label={t('set.quality')} tip={t('set.quality.tip')} wide>
            <Seg
              label={t('set.quality')}
              value={s.quality}
              options={(['auto', 'low', 'medium', 'high'] as const).map((q) => ({ value: q, label: t(`set.quality.${q}`) }))}
              onPick={(quality) => set({ quality })}
            />
          </Row>
          <Row label={t('set.shake')}>
            <Switch label={t('set.shake')} on={s.shake} onChange={(shake) => set({ shake })} />
          </Row>
          <Row label={t('set.vibration')}>
            <Switch label={t('set.vibration')} on={s.vibration} onChange={(vibration) => set({ vibration })} />
          </Row>
          <Row label={t('set.touch')}>
            <Slider label={t('set.touch')} value={Math.round(s.touchSize * 100)} min={70} max={150} text={`${Math.round(s.touchSize * 100)} %`} onInput={(v) => set({ touchSize: v / 100 })} />
            {/* le bouton grandit en direct : on juge avec son pouce, pas avec un pourcentage */}
            <span class="thumb-demo" style={{ '--k': s.touchSize }} aria-hidden="true">
              <i />
            </span>
          </Row>
        </>
      );
    case 'keys':
      return <Keys />;
    default:
      return <Save />;
  }
}

/** Rail d'onglets et panneau, communs aux réglages et à l'aide. */
export function Tabs<T extends string>({ label, tabs, value, onPick, children }: { label: string; tabs: { id: T; name: string }[]; value: T; onPick(v: T): void; children: ComponentChildren }) {
  return (
    <div class="tabs">
      <div class="rail" role="tablist" aria-orientation="vertical" aria-label={label}>
        {tabs.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={x.id === value} tabIndex={x.id === value ? 0 : -1} data-autofocus={x.id === value ? '' : undefined} onClick={() => onPick(x.id)}>
            {x.name}
          </button>
        ))}
      </div>
      <div class="tab-panel plate" role="tabpanel" aria-label={tabs.find((x) => x.id === value)!.name}>
        <Scroll class="tab-scroll" key={value}>
          {children}
        </Scroll>
      </div>
    </div>
  );
}

export function Settings() {
  return (
    <Screen name="settings" label={t('set.title')}>
      <Backdrop dim={0.72} />
      <Bar title={t('set.title')} />
      <Tabs label={t('set.title')} tabs={PAGES.map((id) => ({ id, name: t(`set.${id}`) }))} value={page.value} onPick={(v) => (page.value = v)}>
        <Panel />
      </Tabs>
    </Screen>
  );
}

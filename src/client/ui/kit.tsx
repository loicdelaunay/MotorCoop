import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { t } from '../i18n';
import { back } from './nav';
import { focusFirst, lastInput } from './focus';
import { IconBack } from './icons';

type Paint = 'steel' | 'steel2' | 'mist' | 'night' | 'p1' | 'p2' | 'duo' | 'danger';

export interface BtnProps extends ButtonHTMLAttributes {
  paint?: Paint;
  big?: boolean;
  wide?: boolean;
  autofocus?: boolean;
}
/** Bouton peint. Une couleur de joueur ne se passe que pour une action de ce joueur, `duo` pour ce qui se fait à deux. */
export function Btn({ paint = 'steel', big, wide, autofocus, class: cls = '', children, ...p }: BtnProps) {
  return (
    <button
      type="button"
      class={`btn plate is-${paint}${big ? ' big' : ''}${wide ? ' wide' : ''} ${cls}`}
      data-autofocus={autofocus ? '' : undefined}
      {...p}
    >
      {children}
    </button>
  );
}

/** Bandeau du haut : retour, titre, et ce que l'écran veut y ajouter. */
export function Bar({ title, children, onBack = back }: { title: ComponentChildren; children?: ComponentChildren; onBack?: () => void }) {
  return (
    <header class="bar">
      <button type="button" class="btn plate icon-only" data-back="" aria-label={t('ui.back')} title={t('ui.back')} onClick={onBack}>
        <IconBack />
      </button>
      <h1>{title}</h1>
      <span class="grow" />
      {children}
    </header>
  );
}

/** Racine d'un écran : prend le focus à l'arrivée pour que clavier, manette et lecteur d'écran partent du bon endroit. */
export function Screen({ name, children, label }: { name: string; children: ComponentChildren; label?: string }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (lastInput.value === 'pointer') ref.current?.focus({ preventScroll: true });
    else focusFirst();
  }, []);
  return (
    <main ref={ref} class={`screen s-${name}`} tabIndex={-1} aria-label={label}>
      {children}
    </main>
  );
}

/** Zone défilante qui signale qu'il reste du contenu plus bas. */
export function Scroll({ class: cls = '', children }: { class?: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const e = ref.current!;
    const check = () => setMore(e.scrollHeight - e.scrollTop - e.clientHeight > 8);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(e);
    for (const c of e.children) ro.observe(c);
    e.addEventListener('scroll', check, { passive: true });
    return () => {
      ro.disconnect();
      e.removeEventListener('scroll', check);
    };
  }, [children]);
  return (
    <div ref={ref} class={`scroll ${cls}`} data-more={more ? '' : undefined}>
      {children}
    </div>
  );
}

export interface Choice<T> {
  value: T;
  label: ComponentChildren;
}
/** Choix exclusif compact (langue, qualité, onglets de filtre). */
export function Seg<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: Choice<T>[]; onPick(v: T): void }) {
  return (
    <div class="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          class="plate"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => onPick(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange(v: boolean): void }) {
  return <button type="button" class="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

export function Slider({ label, value, min = 0, max = 100, step = 5, text, onInput }: { label: string; value: number; min?: number; max?: number; step?: number; text: string; onInput(v: number): void }) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return (
    <input
      type="range"
      aria-label={label}
      aria-valuetext={text}
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ '--fill': fill }}
      onInput={(e) => onInput(Number(e.currentTarget.value))}
    />
  );
}

/** Boîte de confirmation. Échap et B ferment, le focus reste dedans puis revient d'où il vient. */
export function Dialog({ title, children, onClose }: { title: string; children: ComponentChildren; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    focusFirst();
    closers.push(onClose);
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = [...ref.current!.querySelectorAll<HTMLElement>('button, a[href], input')];
      const i = list.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus();
    };
    window.addEventListener('keydown', trap);
    return () => {
      closers.splice(closers.indexOf(onClose), 1);
      window.removeEventListener('keydown', trap);
      if (from?.isConnected) from.focus();
    };
  }, []);
  return (
    <div class="veil" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} class="dialog plate" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
/** Couches à fermer avant de quitter l'écran (dialogues, saisies en cours). La dernière ouverte se ferme d'abord. */
export const closers: (() => void)[] = [];

export const toastText = signal<{ text: string; bad?: boolean } | null>(null);
let toastTimer = 0;
export function toast(text: string, bad = false): void {
  toastText.value = { text, bad };
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastText.value = null), bad ? 5200 : 2600);
}
export function Toast() {
  const v = toastText.value;
  return (
    <div role="status" aria-live="polite">
      {v && <p class={`toast plate is-${v.bad ? 'danger' : 'mist'}`}>{v.text}</p>}
    </div>
  );
}

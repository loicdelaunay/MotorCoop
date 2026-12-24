import { signal } from '@preact/signals';
import { KeyGate } from './keygate';

/**
 * Déplacement du focus au clavier et à la manette : on va vers l'élément le plus proche dans la direction
 * demandée, comme sur une console. La touche Tab garde son comportement normal.
 */
export type Dir = 'up' | 'down' | 'left' | 'right';

/** Dernier moyen utilisé : sert à montrer les bonnes consignes et l'anneau de focus. */
export const lastInput = signal<'pointer' | 'keys' | 'pad'>('pointer');
/** Une manette est branchée (les navigateurs ne la révèlent qu'au premier appui). */
export const padPresent = signal(false);

export interface MenuHooks {
  /** faux pendant une partie : le jeu lit lui-même clavier et manettes */
  active(): boolean;
  back(): void;
  /** onglet précédent / suivant (gâchettes hautes de la manette) */
  tab(step: -1 | 1): void;
  sound(name: 'move' | 'select' | 'back'): void;
}

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled):not([type=hidden]), select:not(:disabled)';

function scope(): ParentNode {
  const dialogs = document.querySelectorAll('[role=dialog][aria-modal=true]');
  return dialogs.length ? dialogs[dialogs.length - 1] : document;
}
function candidates(): HTMLElement[] {
  return [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => {
    if (e.closest('[inert]')) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
  });
}

export function focusEl(e: HTMLElement | null | undefined): void {
  if (!e) return;
  // focusVisible : sans lui, un focus posé par script après un clic ne montre pas l'anneau
  e.focus({ preventScroll: false, focusVisible: lastInput.value !== 'pointer' } as FocusOptions);
  e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
/** Premier élément utile de l'écran : celui marqué data-autofocus, sinon le premier. */
export function focusFirst(): void {
  const list = candidates();
  focusEl(list.find((e) => e.hasAttribute('data-autofocus')) ?? list.find((e) => !e.hasAttribute('data-back')) ?? list[0]);
}

export function move(dir: Dir): boolean {
  const cur = document.activeElement as HTMLElement | null;
  const list = candidates();
  if (!cur || !list.includes(cur)) {
    focusFirst();
    return true;
  }
  const a = cur.getBoundingClientRect();
  const horizontal = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  let best: HTMLElement | null = null;
  let score = Infinity;
  for (const e of list) {
    if (e === cur) continue;
    const b = e.getBoundingClientRect();
    const [a0, a1, b0, b1] = horizontal ? [a.left, a.right, b.left, b.right] : [a.top, a.bottom, b.top, b.bottom];
    const [p0, p1, q0, q1] = horizontal ? [a.top, a.bottom, b.top, b.bottom] : [a.left, a.right, b.left, b.right];
    // il faut vraiment avancer dans la direction : on compare les centres, puis l'espace entre les bords
    const forward = ((b0 + b1) / 2 - (a0 + a1) / 2) * sign;
    if (forward < 4) continue;
    const gap = Math.max(0, sign > 0 ? b0 - a1 : a0 - b1);
    const overlap = Math.min(p1, q1) - Math.max(p0, q0);
    const side = overlap > 0 ? 0 : -overlap;
    const off = Math.abs((q0 + q1) / 2 - (p0 + p1) / 2);
    const s = gap + side * 3 + off * 0.25 + forward * 0.1;
    if (s < score) {
      score = s;
      best = e;
    }
  }
  if (!best) return false;
  focusEl(best);
  return true;
}

const gate = new KeyGate();
/** Rend les menus sourds pendant `ms` : clavier, manette, souris et doigt. */
export const hush = (ms: number): void => gate.hush(performance.now(), ms);

const isText = (e: Element | null): e is HTMLInputElement =>
  e instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(e.type);
const isRange = (e: Element | null): e is HTMLInputElement => e instanceof HTMLInputElement && e.type === 'range';

function nudge(e: HTMLInputElement, step: 1 | -1): void {
  if (step > 0) e.stepUp();
  else e.stepDown();
  e.dispatchEvent(new Event('input', { bubbles: true }));
}

export function startMenuInput(h: MenuHooks): void {
  const mark = (v: 'pointer' | 'keys' | 'pad') => {
    if (lastInput.value !== v) lastInput.value = v;
    document.documentElement.dataset.input = v;
  };
  const step = (dir: Dir) => {
    const before = document.activeElement;
    move(dir);
    if (document.activeElement !== before) h.sound('move');
  };

  // en capture et avant tous les autres : ce qui est retenu ici n'existe pour personne
  for (const type of ['keydown', 'keyup'] as const)
    window.addEventListener(
      type,
      (e) => {
        if (!h.active() || e.ctrlKey || e.metaKey || e.altKey || !gate.drops(e, performance.now())) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  window.addEventListener(
    'click',
    (e) => {
      if (!h.active() || !gate.quiet(performance.now())) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  window.addEventListener('pointerdown', () => mark('pointer'), { capture: true, passive: true });
  window.addEventListener('keydown', (e) => {
    if (!h.active() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    const dir = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as Record<string, Dir>)[e.key];
    if (dir) {
      mark('keys');
      const sideways = dir === 'left' || dir === 'right';
      // dans un champ ou un curseur, gauche et droite restent à l'élément
      if (sideways && (isText(el) || isRange(el))) return;
      e.preventDefault();
      step(dir);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      mark('keys');
      h.sound('back');
      h.back();
    } else if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') mark('keys');
  });
  // un seul endroit pour le son de validation : tout bouton activé, quel que soit le moyen
  window.addEventListener(
    'click',
    (e) => {
      if (!h.active()) return;
      const b = (e.target as Element | null)?.closest?.('button, a[href]');
      if (b && !b.hasAttribute('data-back') && b.getAttribute('aria-disabled') !== 'true') h.sound('select');
    },
    { capture: true },
  );

  // ── manettes ──
  const held = new Map<string, number>();
  /** vrai au premier appui, puis en répétition après un délai (pour les directions) */
  const fire = (key: string, down: boolean, now: number, repeat: boolean): boolean => {
    if (!down) {
      held.delete(key);
      return false;
    }
    const t = held.get(key);
    if (t === undefined) {
      held.set(key, now + 380);
      return true;
    }
    if (repeat && now >= t) {
      held.set(key, now + 110);
      return true;
    }
    return false;
  };
  let raf = 0;
  const poll = (now: number) => {
    raf = 0;
    const pads = navigator.getGamepads().filter((p): p is Gamepad => !!p && p.connected);
    padPresent.value = pads.length > 0;
    if (!pads.length) return;
    raf = requestAnimationFrame(poll);
    const on = h.active() && !gate.quiet(performance.now());
    for (const p of pads) {
      const k = (n: string) => `${p.index}:${n}`;
      const b = (i: number) => p.buttons[i]?.pressed === true;
      const x = p.axes[0] ?? 0;
      const y = p.axes[1] ?? 0;
      const dirs: [Dir, boolean][] = [
        ['up', b(12) || y < -0.6],
        ['down', b(13) || y > 0.6],
        ['left', b(14) || x < -0.6],
        ['right', b(15) || x > 0.6],
      ];
      for (const [d, down] of dirs) {
        // on suit l'état même hors menu : un bouton tenu en quittant la partie ne doit rien déclencher
        if (!fire(k(d), down, now, true) || !on) continue;
        mark('pad');
        const el = document.activeElement;
        if ((d === 'left' || d === 'right') && isRange(el)) nudge(el, d === 'right' ? 1 : -1);
        else if (el instanceof HTMLElement && el.dataset.pad !== undefined) el.dispatchEvent(new CustomEvent<Dir>('mc-pad', { detail: d }));
        else step(d);
      }
      if (fire(k('a'), b(0), now, false) && on) {
        mark('pad');
        const el = document.activeElement;
        if (el instanceof HTMLElement && candidates().includes(el)) {
          if (isText(el)) el.form?.requestSubmit();
          else el.click();
        } else focusFirst();
      }
      if (fire(k('b'), b(1), now, false) && on) {
        mark('pad');
        h.sound('back');
        h.back();
      }
      if (fire(k('l'), b(4), now, false) && on) h.tab(-1);
      if (fire(k('r'), b(5), now, false) && on) h.tab(1);
    }
  };
  const wake = () => {
    if (!raf) raf = requestAnimationFrame(poll);
  };
  window.addEventListener('gamepadconnected', wake);
  wake();
}

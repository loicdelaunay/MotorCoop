import { effect } from '@preact/signals';
import { EMOTES } from '../../../shared/input';
import { t } from '../../i18n';
import '../texts';

export type TouchControl = 'back' | 'forward' | 'brake' | 'gas' | 'horn' | 'respawn';
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Group = 'lean' | 'drive' | 'horn' | 'respawn';
const GROUP: Record<TouchControl, Group> = { back: 'lean', forward: 'lean', brake: 'drive', gas: 'drive', horn: 'horn', respawn: 'respawn' };
const PAIRS: Record<'lean' | 'drive', [TouchControl, TouchControl]> = { lean: ['back', 'forward'], drive: ['brake', 'gas'] };

const inside = (x: number, y: number, b: Box, m: number) => x >= b.x - m && x <= b.x + b.w + m && y >= b.y - m && y <= b.y + b.h + m;

/**
 * Commande visée par un doigt qui se pose. Les pouces ne regardent pas l'écran : autour des grands
 * boutons, toute la zone jusqu'au bord compte.
 */
export function pickControl(x: number, y: number, boxes: Record<TouchControl, Box>, width: number): TouchControl | null {
  for (const c of ['horn', 'respawn'] as const) if (inside(x, y, boxes[c], 9)) return c;
  for (const [a, b] of [PAIRS.lean, PAIRS.drive]) {
    const l = boxes[a];
    const r = boxes[b];
    const left = a === 'back';
    const x0 = left ? 0 : l.x - l.w * 0.5;
    const x1 = left ? r.x + r.w * 1.5 : width;
    if (x >= x0 && x <= x1 && y >= Math.min(l.y, r.y) - l.h * 0.3) return slideControl(x, a, boxes, 0);
  }
  return null;
}
/** Un doigt déjà posé glisse d'un bouton à l'autre du même pouce ; il ne lâche jamais sans se lever. */
export function slideControl(x: number, current: TouchControl, boxes: Record<TouchControl, Box>, hysteresis = 7): TouchControl {
  const g = GROUP[current];
  if (g !== 'lean' && g !== 'drive') return current;
  const [a, b] = PAIRS[g];
  const mid = (boxes[a].x + boxes[a].w + boxes[b].x) / 2;
  return x < mid + (current === a ? hysteresis : -hysteresis) ? a : b;
}

/** Émotes de la roue, dans le sens horaire à partir du haut (indices de EMOTES). */
export const WHEEL = [3, 5, 7, 2, 6, 4] as const;
const WHEEL_DEAD = 26;
/** Le choix se fait par la DIRECTION du doigt : la roue peut donc s'afficher loin du bord sans gêner le geste. */
export function wheelPick(dx: number, dy: number): number {
  if (dx * dx + dy * dy < WHEEL_DEAD * WHEEL_DEAD) return -1;
  const turn = Math.atan2(dx, -dy) / (Math.PI * 2); // 0 = haut, sens horaire
  return Math.round(((turn + 1) % 1) * WHEEL.length) % WHEEL.length;
}

const HOLD_MS = 300;
const ICONS: Record<TouchControl, string> = {
  // flèches de rotation : c'est la moto qui bascule, pas une direction de déplacement
  back: '<path d="M33 35a14 14 0 1 0-20-14"/><path class="f" d="M5 18h17l-9 11z"/>',
  forward: '<path d="M15 35a14 14 0 1 1 20-14"/><path class="f" d="M43 18H26l9 11z"/>',
  brake: '<circle cx="24" cy="24" r="13"/><circle class="f" cx="24" cy="24" r="4"/><path d="M8 13a19 19 0 0 0 0 22M40 13a19 19 0 0 1 0 22"/>',
  gas: '<path class="f" d="M12 14h9l11 10-11 10h-9l10-10z"/><path class="f" d="M25 14h7l11 10-11 10h-7l10-10z"/>',
  horn: '<path class="f" d="M8 19h8l14-9v28l-14-9H8z"/><path d="M36 17a10 10 0 0 1 0 14"/>',
  respawn: '<path d="M14 40V9"/><path class="f" d="M14 9h22l-6 7 6 7H14z"/>',
};

interface Finger {
  control: TouchControl;
  x0: number;
  y0: number;
  timer: number;
  wheel: boolean;
}

export interface TouchHooks {
  onEmote(code: number): void;
  /** retour tactile bref (déjà filtré par les réglages) */
  buzz(ms: number): void;
}

/** Commandes à deux pouces, dessinées par-dessus le jeu. */
export class TouchControls {
  private readonly root = document.createElement('div');
  private readonly wheel = document.createElement('div');
  private readonly els = {} as Record<TouchControl, HTMLElement>;
  private readonly petals: HTMLElement[] = [];
  private readonly fingers = new Map<number, Finger>();
  private readonly latched = new Set<TouchControl>();
  private boxes: Record<TouchControl, Box> | null = null;
  private readonly stopLabels: () => void;
  private readonly watcher: ResizeObserver;
  private shown = false;

  constructor(
    host: HTMLElement,
    private readonly hooks: TouchHooks,
  ) {
    this.root.className = 'mg-touch';
    this.root.hidden = true;
    // Doublon des touches du clavier pour les pouces : sans intérêt pour un lecteur d'écran
    this.root.setAttribute('aria-hidden', 'true');
    for (const side of ['l', 'r'] as const) {
      const pair = document.createElement('div');
      pair.className = `mg-thumb mg-thumb-${side}`;
      const list: TouchControl[] = side === 'l' ? ['horn', 'back', 'forward'] : ['respawn', 'brake', 'gas'];
      for (const c of list) {
        const b = document.createElement('div');
        b.className = `mg-tb mg-tb-${c}`;
        b.innerHTML = `<svg viewBox="0 0 48 48">${ICONS[c]}</svg><span></span>`;
        pair.append(b);
        this.els[c] = b;
      }
      this.root.append(pair);
    }
    this.wheel.className = 'mg-wheel';
    this.wheel.hidden = true;
    WHEEL.forEach((_, i) => {
      const p = document.createElement('div');
      p.className = 'mg-petal';
      const a = (i / WHEEL.length) * Math.PI * 2;
      p.style.setProperty('--dx', Math.sin(a).toFixed(4));
      p.style.setProperty('--dy', (-Math.cos(a)).toFixed(4));
      this.petals.push(p);
      this.wheel.append(p);
    });
    this.root.append(this.wheel);
    host.append(this.root);

    this.stopLabels = effect(() => {
      const label = (c: TouchControl, key: string) => (this.els[c].lastElementChild!.textContent = t(key));
      label('back', 'hud.back');
      label('forward', 'hud.forward');
      label('brake', 'hud.brake');
      label('gas', 'hud.throttle');
      label('horn', 'hud.horn');
      label('respawn', 'hud.respawn');
      this.petals.forEach((p, i) => (p.textContent = t(`emote.${EMOTES[WHEEL[i]]}`)));
    });
    this.watcher = new ResizeObserver(() => (this.boxes = null));
    this.watcher.observe(host);

    const r = this.root;
    r.addEventListener('pointerdown', this.onDown);
    r.addEventListener('pointermove', this.onMove);
    r.addEventListener('pointerup', this.onUp);
    r.addEventListener('pointercancel', this.onUp);
    r.addEventListener('lostpointercapture', this.onUp);
    r.addEventListener('touchstart', this.onTouchStart, { passive: false });
    r.addEventListener('touchend', this.onTouchEnd);
    r.addEventListener('touchcancel', this.onTouchEnd);
  }

  show(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.root.hidden = !on;
    this.boxes = null;
    if (!on) this.release();
  }
  setSize(k: number): void {
    this.root.style.setProperty('--touch', String(k));
    this.boxes = null;
  }

  /** -1 arrière, 1 avant : le dernier doigt posé l'emporte */
  lean(): number {
    const latched = this.latched.has('forward') ? 1 : this.latched.has('back') ? -1 : 0;
    this.latched.delete('back');
    this.latched.delete('forward');
    let held = 0;
    for (const f of this.fingers.values()) if (GROUP[f.control] === 'lean') held = f.control === 'forward' ? 1 : -1;
    return held || latched;
  }
  take(c: TouchControl): boolean {
    const tapped = this.latched.delete(c);
    for (const f of this.fingers.values()) if (f.control === c && !f.wheel) return true;
    return tapped;
  }
  release(): void {
    for (const f of this.fingers.values()) window.clearTimeout(f.timer);
    this.fingers.clear();
    this.latched.clear();
    this.wheel.hidden = true;
    this.paint();
  }
  dispose(): void {
    this.release();
    this.stopLabels();
    this.watcher.disconnect();
    // les écouteurs vivent sur la racine : la retirer suffit à les libérer
    this.root.remove();
  }

  private measure(): Record<TouchControl, Box> {
    if (this.boxes) return this.boxes;
    const o = this.root.getBoundingClientRect();
    const out = {} as Record<TouchControl, Box>;
    for (const c of Object.keys(this.els) as TouchControl[]) {
      const b = this.els[c].getBoundingClientRect();
      out[c] = { x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height };
    }
    return (this.boxes = out);
  }
  private at(e: PointerEvent): [number, number] {
    const o = this.root.getBoundingClientRect();
    return [e.clientX - o.left, e.clientY - o.top];
  }
  private press(c: TouchControl): void {
    this.latched.add(c);
    this.hooks.buzz(c === 'horn' || c === 'respawn' ? 14 : 8);
  }
  private paint(): void {
    const on = new Set<TouchControl>();
    for (const f of this.fingers.values()) on.add(f.control);
    for (const c of Object.keys(this.els) as TouchControl[]) this.els[c].classList.toggle('on', on.has(c));
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    const [x, y] = this.at(e);
    const c = pickControl(x, y, this.measure(), this.root.clientWidth);
    if (!c) return;
    try {
      this.root.setPointerCapture(e.pointerId);
    } catch {
      /* le doigt s'est déjà levé : pointerup suivra */
    }
    const f: Finger = { control: c, x0: x, y0: y, timer: 0, wheel: false };
    if (c === 'horn') f.timer = window.setTimeout(() => this.openWheel(f), HOLD_MS);
    this.fingers.set(e.pointerId, f);
    this.press(c);
    this.paint();
  };
  private readonly onMove = (e: PointerEvent): void => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const [x, y] = this.at(e);
    if (f.wheel) {
      const k = wheelPick(x - f.x0, y - f.y0);
      this.petals.forEach((p, i) => p.classList.toggle('on', i === k));
      return;
    }
    const c = slideControl(x, f.control, this.measure());
    if (c === f.control) return;
    f.control = c;
    this.press(c);
    this.paint();
  };
  private readonly onUp = (e: PointerEvent): void => {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    window.clearTimeout(f.timer);
    if (f.wheel) {
      this.wheel.hidden = true;
      const [x, y] = this.at(e);
      const k = e.type === 'pointerup' ? wheelPick(x - f.x0, y - f.y0) : -1;
      if (k >= 0) this.hooks.onEmote(WHEEL[k]);
    }
    this.paint();
  };
  private openWheel(f: Finger): void {
    f.wheel = true;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    const r = Math.min(150, h * 0.42);
    // au plus près du pouce, mais toujours entière à l'écran
    this.wheel.style.left = `${Math.min(w - r, Math.max(r + 24, f.x0 + r * 0.7))}px`;
    this.wheel.style.top = `${Math.min(h - r, Math.max(r, f.y0))}px`;
    for (const p of this.petals) p.classList.remove('on');
    this.wheel.hidden = false;
    this.hooks.buzz(20);
  }
  /** Coupe le zoom au double appui, la loupe et la sélection d'iOS, sans gêner les pointer events. */
  private readonly onTouchStart = (e: TouchEvent): void => e.preventDefault();
  /** iOS oublie parfois un pointerup après un geste système : plus aucun doigt = tout relâcher. */
  private readonly onTouchEnd = (e: TouchEvent): void => {
    if (e.touches.length === 0 && this.fingers.size > 0) queueMicrotask(() => this.forgetFingers());
  };
  private forgetFingers(): void {
    for (const f of this.fingers.values()) window.clearTimeout(f.timer);
    this.fingers.clear();
    this.wheel.hidden = true;
    this.paint();
  }
}

import { deadzone } from './assign';

export type PadFamily = 'xbox' | 'playstation' | 'generic';

/** Sous-ensemble de Gamepad réellement lu : facilite les tests. */
export interface PadLike {
  index: number;
  id: string;
  connected: boolean;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

/** Numéros de la disposition « standard » de la Gamepad API. */
export const BTN = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;

export interface PadSample {
  throttle: number;
  brake: number;
  /** stick, -1..1 */
  lean: number;
  /** croix directionnelle, passe par la rampe comme une touche */
  dpad: number;
  respawn: boolean;
  horn: boolean;
  start: boolean;
  /** émote demandée par la croix (0 = aucune) */
  emote: number;
  /** la manette sert vraiment (bouton, gâchette ou stick franchement poussé) */
  active: boolean;
}

export const IDLE_PAD: PadSample = { throttle: 0, brake: 0, lean: 0, dpad: 0, respawn: false, horn: false, start: false, emote: 0, active: false };

/** Croix haut/bas, puis avec LB, puis avec RB : les six émotes restent à portée de pouce. */
const DPAD_EMOTES = { up: [3, 5, 7], down: [2, 6, 4] } as const;

export function readPad(p: PadLike): PadSample {
  const val = (i: number) => p.buttons[i]?.value ?? 0;
  const on = (i: number) => p.buttons[i]?.pressed === true;
  const trigger = (i: number) => Math.max(0, deadzone(val(i), 0.06, 0.96));
  const lean = deadzone(p.axes[0] ?? 0);
  const dpad = (on(BTN.right) ? 1 : 0) - (on(BTN.left) ? 1 : 0);
  const throttle = Math.max(trigger(BTN.rt), on(BTN.a) ? 1 : 0);
  const brake = trigger(BTN.lt);
  const bank = on(BTN.lb) ? 1 : on(BTN.rb) ? 2 : 0;
  const emote = on(BTN.up) ? DPAD_EMOTES.up[bank] : on(BTN.down) ? DPAD_EMOTES.down[bank] : 0;
  return {
    throttle,
    brake,
    lean,
    dpad,
    respawn: on(BTN.b) || on(BTN.x),
    horn: on(BTN.y),
    start: on(BTN.start),
    emote,
    active: throttle > 0.2 || brake > 0.2 || Math.abs(lean) > 0.3 || p.buttons.some((b) => b.pressed),
  };
}

export function padFamily(id: string): PadFamily {
  if (/dualsense|dualshock|playstation|054c|wireless controller/i.test(id)) return 'playstation';
  if (/xbox|xinput|045e|360|stadia|8bitdo/i.test(id)) return 'xbox';
  return 'generic';
}

/** Périphériques exposés comme manettes alors qu'ils n'en sont pas (volants de volume, tablettes…). */
const usable = (p: Gamepad | null): p is Gamepad => p !== null && p.connected && p.axes.length >= 1 && p.buttons.length >= 8;

export function listPads(): Gamepad[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  try {
    return navigator.getGamepads().filter(usable);
  } catch {
    // Permissions-Policy peut interdire l'accès dans une page intégrée
    return [];
  }
}

export function rumble(pad: Gamepad | undefined, strong: number, weak: number, ms: number): void {
  // Firefox et Safari anciens n'ont pas playEffect ; un refus n'a aucune conséquence sur le jeu
  pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => undefined);
}

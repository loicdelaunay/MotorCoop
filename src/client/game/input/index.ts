import { effect, signal, type Signal } from '@preact/signals';
import { encodeInput, NEUTRAL, type InputBits } from '../../../shared/input';
import { settings, type KeyMap } from '../../store';
import type { InputSource } from '../session';
import { assignKeys, assignPads, EmotePulse, LeanRamp, type KeySchemes } from './assign';
import { IDLE_PAD, listPads, padFamily, readPad, rumble, type PadFamily, type PadSample } from './gamepad';
import { Keyboard, loadKeyLayout } from './keyboard';
import { TouchControls } from './touch';

export type DeviceKind = 'keyboard' | 'gamepad' | 'touch';
export interface PlayerDevice {
  player: number;
  /** dernier appareil utilisé par ce joueur, ou celui qui lui est attribué au départ */
  kind: DeviceKind;
  /** schémas de touches (0 = flèches, 1 = WASD par défaut) qui pilotent ce joueur */
  schemes: number[];
  /** famille de sa manette, pour nommer les boutons */
  pad: PadFamily | null;
}
export interface InputDevices {
  players: PlayerDevice[];
  /** les commandes tactiles sont affichées */
  touch: boolean;
}

export interface GameInput {
  source: InputSource;
  dispose(): void;
  devices: Signal<InputDevices>;
  /** à appeler à chaque image : lit les manettes même quand la simulation n'avance pas */
  poll(): void;
  /** menu ouvert : tout est relâché et l'entrée reste neutre */
  suspend(on: boolean): void;
  /** Échap, Start, ou manette débranchée en pleine course */
  onMenu: (() => void) | null;
  /** ticks consécutifs d'appui sur « réapparaître » du joueur */
  respawnHeld(player: number): number;
  /** à deux sur le même écran : échange les appareils des deux joueurs */
  swap(): void;
  /** secousse légère dans les mains du joueur : 0..1 */
  shake(player: number, power: number): void;
}

/** Touches 1 à 6 : EMOTES[2..7], dans l'ordre (attends, fonce, à l'aide, merci, oups, ha ha). */
const digitEmote = (code: string): { emote: number; numpad: boolean } | null => {
  const m = /^(Digit|Numpad)([1-6])$/.exec(code);
  return m ? { emote: Number(m[2]) + 1, numpad: m[1] === 'Numpad' } : null;
};

interface Slot {
  ramp: LeanRamp;
  pulse: EmotePulse;
  held: number;
  kind: DeviceKind;
}
interface Pad {
  now: PadSample;
  /** des boutons étaient tenus quand le menu s'est fermé : ignorés jusqu'à ce qu'on les relâche */
  stale: boolean;
}

/** L'échange de commandes vaut pour toute la soirée, pas seulement pour un niveau. */
let swapped = false;

/** Clavier, manettes et tactile, répartis automatiquement entre les joueurs locaux (1 ou 2). */
export function createInput(o: { players: number[]; host: HTMLElement }): GameInput {
  const { players, host } = o;
  const slots: Slot[] = players.map(() => ({ ramp: new LeanRamp(), pulse: new EmotePulse(), held: 0, kind: 'keyboard' }));
  const pads = new Map<number, Pad>();
  const usedPads = new Set<number>();
  let padSlots = new Map<number, number>();
  let keySlots: KeySchemes = assignKeys(slots.length, padSlots, usedPads);
  let suspended = false;
  let polledAt = -1;
  let touchOn = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const lead = () => (swapped && slots.length > 1 ? 1 : 0);
  const seat = (s: number) => (swapped && slots.length > 1 ? 1 - s : s);

  const devices = signal<InputDevices>({ players: [], touch: touchOn });
  const keymaps = (): [KeyMap, KeyMap] => settings.peek().keys;

  // Les touches réglables peuvent recouvrir les chiffres : elles passent avant les émotes.
  const isGameKey = (code: string) => keymaps().some((m) => Object.values(m).includes(code));
  const keyboard = new Keyboard({
    wants: (code) => isGameKey(code) || digitEmote(code) !== null,
    onPress(code) {
      const s = slotOfKey(code);
      use(s, 'keyboard');
      if (isGameKey(code)) return;
      const d = digitEmote(code);
      if (d) slots[s].pulse.push(d.emote);
    },
    onEscape: () => api.onMenu?.(),
  });
  function slotOfKey(code: string): number {
    const maps = keymaps();
    for (const k of [0, 1] as const) if (Object.values(maps[k]).includes(code)) return seat(keySlots[k]);
    // Pavé numérique près des flèches, rangée du haut près de WASD.
    return seat(keySlots[digitEmote(code)?.numpad === false ? 1 : 0]);
  }

  const thumbs = new TouchControls(host, {
    onEmote: (code) => slots[lead()].pulse.push(code),
    buzz: (ms) => {
      if (settings.peek().vibration) navigator.vibrate?.(ms);
    },
  });

  /** Ce joueur vient de se servir de cet appareil : l'aide et les commandes tactiles suivent. */
  function use(slot: number, kind: DeviceKind): void {
    const showThumbs = kind === 'touch' || (touchOn && slot !== lead());
    if (slots[slot].kind === kind && showThumbs === touchOn) return;
    slots[slot].kind = kind;
    touchOn = showThumbs;
    publish();
  }
  function publish(): void {
    const next: InputDevices = {
      touch: touchOn,
      players: players.map((player, slot) => {
        const mine = [...padSlots].filter(([, s]) => seat(s) === slot).map(([i]) => i);
        const pad = listPads().find((p) => mine.includes(p.index));
        return {
          player,
          kind: slots[slot].kind,
          schemes: ([0, 1] as const).filter((k) => seat(keySlots[k]) === slot),
          pad: pad ? padFamily(pad.id) : null,
        };
      }),
    };
    if (JSON.stringify(next) !== JSON.stringify(devices.peek())) devices.value = next;
    thumbs.show(touchOn && !suspended);
  }

  /** Recalcule qui tient quoi quand une manette arrive, part, ou sert pour la première fois. */
  function reassign(): void {
    const before = padSlots;
    padSlots = assignPads(padSlots, [...pads.keys()], slots.length);
    keySlots = assignKeys(slots.length, padSlots, usedPads);
    slots.forEach((s, slot) => {
      const has = [...padSlots.values()].some((p) => seat(p) === slot);
      const had = [...before.values()].some((p) => seat(p) === slot);
      if (has && !had && slots.length > 1) s.kind = 'gamepad';
      if (!has && s.kind === 'gamepad') s.kind = touchOn && slot === lead() ? 'touch' : 'keyboard';
    });
    publish();
  }

  function poll(): void {
    polledAt = performance.now();
    const list = listPads();
    let changed = false;
    let lost = false;
    for (const i of [...pads.keys()])
      if (!list.some((p) => p.index === i)) {
        pads.delete(i);
        lost ||= usedPads.delete(i);
        changed = true;
      }
    for (const p of list) {
      let pad = pads.get(p.index);
      if (!pad) {
        // une manette qui apparaît le fait en général parce qu'on vient d'appuyer : ce geste ne compte pas
        pad = { now: IDLE_PAD, stale: true };
        pads.set(p.index, pad);
        changed = true;
      }
      const s = readPad(p);
      if (s.active && !usedPads.has(p.index)) {
        usedPads.add(p.index);
        changed = true;
      }
      if (suspended) {
        pad.stale = true;
        pad.now = IDLE_PAD;
        continue;
      }
      // Seuls les boutons sont mis en attente : gâchettes et stick répondent tout de suite au retour.
      if (pad.stale) {
        if (s.respawn || s.horn || s.start || s.emote > 0) Object.assign(s, { respawn: false, horn: false, start: false, emote: 0 });
        else pad.stale = false;
      }
      const slot = seat(padSlots.get(p.index) ?? 0);
      if (s.active) use(slot, 'gamepad');
      if (s.emote > 0 && s.emote !== pad.now.emote) slots[slot].pulse.push(s.emote);
      const start = s.start && !pad.now.start;
      pad.now = s;
      if (start) api.onMenu?.();
    }
    if (changed) reassign();
    // batterie vide ou câble arraché : on ne laisse pas le joueur rouler sans commande
    if (lost && !suspended) api.onMenu?.();
  }

  function read(slot: number): InputBits {
    const me = slots[slot];
    let throttle = 0;
    let brake = 0;
    let digital = 0;
    let analog = 0;
    let respawn = false;
    let horn = false;
    const maps = keymaps();
    for (const k of [0, 1] as const) {
      if (seat(keySlots[k]) !== slot) continue;
      const m = maps[k];
      if (keyboard.take(m.throttle)) throttle = 1;
      if (keyboard.take(m.brake)) brake = 1;
      digital += (keyboard.take(m.forward) ? 1 : 0) - (keyboard.take(m.back) ? 1 : 0);
      if (keyboard.take(m.respawn)) respawn = true;
      if (keyboard.take(m.horn)) horn = true;
    }
    for (const [i, p] of pads) {
      if (seat(padSlots.get(i) ?? 0) !== slot) continue;
      throttle = Math.max(throttle, p.now.throttle);
      brake = Math.max(brake, p.now.brake);
      digital += p.now.dpad;
      if (Math.abs(p.now.lean) > Math.abs(analog)) analog = p.now.lean;
      respawn ||= p.now.respawn;
      horn ||= p.now.horn;
    }
    if (touchOn && slot === lead()) {
      if (thumbs.take('gas')) throttle = 1;
      if (thumbs.take('brake')) brake = 1;
      digital += thumbs.lean();
      if (thumbs.take('respawn')) respawn = true;
      if (thumbs.take('horn')) horn = true;
    }
    const ramp = me.ramp.step(Math.max(-1, Math.min(1, digital)));
    const lean = Math.abs(analog) > Math.abs(ramp) ? analog : ramp;
    me.held = respawn ? me.held + 1 : 0;
    return encodeInput({ throttle, brake, lean, respawn, emote: me.pulse.next(horn) });
  }

  function releaseAll(): void {
    keyboard.release();
    thumbs.release();
    for (const p of pads.values()) {
      p.now = IDLE_PAD;
      p.stale = true;
    }
    for (const s of slots) {
      s.ramp.reset();
      s.pulse.reset();
      s.held = 0;
    }
  }

  const api: GameInput = {
    devices,
    onMenu: null,
    poll,
    source(player) {
      const slot = players.indexOf(player);
      if (slot < 0 || suspended) return NEUTRAL;
      // Sans boucle d'affichage (onglet caché en réseau), personne d'autre n'appelle poll().
      if (performance.now() - polledAt > 25) poll();
      return read(slot);
    },
    suspend(on) {
      if (on === suspended) return;
      suspended = on;
      releaseAll();
      keyboard.mute(on);
      publish();
    },
    respawnHeld: (player) => slots[players.indexOf(player)]?.held ?? 0,
    swap() {
      if (slots.length < 2) return;
      swapped = !swapped;
      releaseAll();
      [slots[0].kind, slots[1].kind] = [slots[1].kind, slots[0].kind];
      publish();
    },
    shake(player, power) {
      if (!settings.peek().vibration) return;
      const slot = players.indexOf(player);
      if (slot < 0) return;
      const kind = slots[slot].kind;
      if (kind === 'gamepad') {
        const pad = listPads().find((p) => padSlots.has(p.index) && seat(padSlots.get(p.index)!) === slot);
        rumble(pad, power * 0.7, power, 60 + 140 * power);
      } else if (kind === 'touch' && power > 0.3) navigator.vibrate?.(Math.round(12 + 38 * power));
    },
    dispose() {
      stopSize();
      keyboard.dispose();
      thumbs.dispose();
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onPointer, true);
      host.removeEventListener('contextmenu', prevent);
      document.removeEventListener('gesturestart', prevent);
      host.classList.remove('mg-host');
    },
  };

  const prevent = (e: Event) => e.preventDefault();
  const onVisibility = () => {
    if (document.hidden) releaseAll();
  };
  /** Le premier doigt fait apparaître les commandes, même sur un portable à écran tactile. */
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && !suspended) use(lead(), 'touch');
  };
  const stopSize = effect(() => thumbs.setSize(settings.value.touchSize));
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pointerdown', onPointer, true);
  host.addEventListener('contextmenu', prevent);
  // Safari iOS : le pincement ignore touch-action sur certaines versions
  document.addEventListener('gesturestart', prevent);
  host.classList.add('mg-host');

  if (touchOn) slots[lead()].kind = 'touch';
  void loadKeyLayout();
  poll();
  publish();
  return api;
}

let live: InputSource | null = null;
/**
 * Source d'entrée à donner aux sessions (locales ou réseau) avant que l'écran de jeu existe :
 * elle suit l'entrée de l'écran monté, et reste neutre s'il n'y en a pas.
 */
export const liveInput: InputSource = (player) => (live ? live(player) : NEUTRAL);
export function bindLiveInput(source: InputSource): () => void {
  live = source;
  return () => {
    if (live === source) live = null;
  };
}

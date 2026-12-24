/** Entrée d'un joueur pour un tick, compressée dans un entier (17 bits) : réseau, replays et sim. */
export interface PlayerInput {
  /** 0..1 */ throttle: number;
  /** 0..1 */ brake: number;
  /** -1 (arrière) .. 1 (avant) */ lean: number;
  respawn: boolean;
  /** 0 = rien, 1..7 = klaxon / émotes (voir EMOTES) */
  emote: number;
}
export type InputBits = number;

export const NEUTRAL: InputBits = 16 << 8;
/** Émotes de coop : la clé i18n est `emote.<nom>`. */
export const EMOTES = ['none', 'horn', 'wait', 'go', 'help', 'thanks', 'oops', 'laugh'] as const;

const q = (v: number, n: number) => Math.max(0, Math.min(n, Math.round(v * n)));

export function encodeInput(i: PlayerInput): InputBits {
  const lean = Math.max(-15, Math.min(15, Math.round(i.lean * 15))) + 16;
  return q(i.throttle, 15) | (q(i.brake, 15) << 4) | (lean << 8) | (i.respawn ? 1 << 13 : 0) | ((i.emote & 7) << 14);
}

export function decodeInput(b: InputBits): PlayerInput {
  return {
    throttle: (b & 15) / 15,
    brake: ((b >> 4) & 15) / 15,
    lean: (((b >> 8) & 31) - 16) / 15,
    respawn: (b & (1 << 13)) !== 0,
    emote: (b >> 14) & 7,
  };
}

/** Raccourci pour les tests et le bot. */
export const mk = (throttle: number, lean = 0, brake = 0, respawn = false, emote = 0): InputBits =>
  encodeInput({ throttle, brake, lean, respawn, emote });

/** RLE + varint + base64url : ~1 à 4 Ko pour une minute de jeu. */
export function encodeTrack(track: ArrayLike<InputBits>): string {
  const out: number[] = [];
  const varint = (n: number) => {
    while (n > 127) {
      out.push((n & 127) | 128);
      n >>>= 7;
    }
    out.push(n);
  };
  for (let i = 0; i < track.length; ) {
    let j = i + 1;
    while (j < track.length && track[j] === track[i]) j++;
    varint(j - i);
    varint(track[i]);
    i = j;
  }
  let s = '';
  for (const b of out) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Lève une erreur si la donnée est invalide ou dépasse maxTicks (le serveur lit des données hostiles). */
export function decodeTrack(text: string, maxTicks = 60 * 60 * 20): Uint32Array {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  let p = 0;
  const varint = () => {
    let n = 0;
    let sh = 0;
    for (;;) {
      if (p >= s.length || sh > 21) throw new Error('replay invalide');
      const b = s.charCodeAt(p++);
      n |= (b & 127) << sh;
      if (b < 128) return n;
      sh += 7;
    }
  };
  const runs: [number, number][] = [];
  let total = 0;
  while (p < s.length) {
    const n = varint();
    const v = varint();
    total += n;
    if (n === 0 || total > maxTicks || v >= 1 << 17) throw new Error('replay invalide');
    runs.push([n, v]);
  }
  const out = new Uint32Array(total);
  let o = 0;
  for (const [n, v] of runs) {
    out.fill(v, o, o + n);
    o += n;
  }
  return out;
}

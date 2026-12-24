/**
 * Données de jeu : entrées des joueurs (à chaque tick) et état complet (resynchronisation).
 * Chaque paquet porte une somme de contrôle : une entrée abîmée mais acceptée ferait diverger les deux
 * simulations, alors qu'un paquet perdu est simplement répété par le suivant.
 */
import type { InputBits } from '../input';
import type { SimState } from '../sim/sim';
import { fnv, Reader, Writer } from './bytes';

/** Borne l'effort de lecture ; en jeu, l'attente de prédiction limite les entrées en vol à une trentaine. */
export const MAX_PACKET_INPUTS = 128;
const MAX_TICK = 60 * 60 * 60 * 4;
const LEAD_UNIT = 1 / 8;

export interface InputPacket {
  /** numéro de la partie, modulo 256 : un paquet attardé de la partie précédente est ignoré */
  match: number;
  /** nombre de resynchronisations subies : les empreintes ne se comparent qu'à numéro égal */
  resync: number;
  /** tick affiché chez l'expéditeur */
  tick: number;
  /** dernière entrée reçue sans trou */
  ack: number;
  /** avance ressentie par l'expéditeur sur son coéquipier, en ticks (précision 1/8, ±15) */
  lead: number;
  /** empreinte de l'état confirmé au tick hashTick (0 : aucune) */
  hashTick: number;
  hash: number;
  /** tick de inputs[0] ; toutes les entrées non acquittées sont répétées */
  first: number;
  inputs: InputBits[];
}

export function encodeInputs(p: InputPacket): Uint8Array<ArrayBuffer> {
  const w = new Writer(96)
    .u8(p.match & 255)
    .u8(p.resync & 255)
    .varint(p.tick)
    .varint(p.ack)
    .i8(Math.max(-120, Math.min(120, Math.round(p.lead / LEAD_UNIT))))
    .varint(p.hashTick)
    .u32(p.hash)
    .varint(p.first)
    .u8(p.inputs.length);
  // répétitions regroupées : gaz maintenu pendant 20 ticks = 4 octets
  for (let i = 0; i < p.inputs.length; ) {
    let j = i + 1;
    while (j < p.inputs.length && p.inputs[j] === p.inputs[i]) j++;
    w.u8(j - i).varint(p.inputs[i]);
    i = j;
  }
  const body = w.done();
  return new Writer(body.length + 2).bytes(body).u16(fold(fnv(body))).done();
}

/** null si le paquet est tronqué, abîmé ou incohérent. */
export function decodeInputs(b: Uint8Array): InputPacket | null {
  if (b.length < 14 || b.length > 1200) return null;
  const n = b.length - 2;
  if ((b[n] | (b[n + 1] << 8)) !== fold(fnv(b, 0, n))) return null;
  const r = new Reader(b.subarray(0, n));
  const p: InputPacket = {
    match: r.u8(),
    resync: r.u8(),
    tick: r.varint(),
    ack: r.varint(),
    lead: r.i8() * LEAD_UNIT,
    hashTick: r.varint(),
    hash: r.u32(),
    first: r.varint(),
    inputs: [],
  };
  const count = r.u8();
  if (!r.ok || count > MAX_PACKET_INPUTS || p.first < 1) return null;
  if (p.tick > MAX_TICK || p.ack > MAX_TICK || p.first > MAX_TICK || p.hashTick > MAX_TICK) return null;
  while (p.inputs.length < count) {
    const run = r.u8();
    const v = r.varint();
    if (!r.ok || run === 0 || p.inputs.length + run > count || v >= 1 << 17) return null;
    for (let k = 0; k < run; k++) p.inputs.push(v);
  }
  return r.left === 0 ? p : null;
}
const fold = (h: number) => (h ^ (h >>> 16)) & 0xffff;

export interface StatePacket {
  match: number;
  /** numéro de cette resynchronisation */
  resync: number;
  tick: number;
  hash: number;
  state: SimState;
}
/** ~75 Ko pour un niveau courant ; un niveau très chargé reste loin de cette borne. */
export const MAX_STATE_BYTES = 900 * 1024;

export function encodeState(p: StatePacket): Uint8Array<ArrayBuffer> {
  const { vars, phys } = p.state;
  const w = new Writer(32 + vars.length * 8 + phys.length)
    .u8(p.match & 255)
    .u8(p.resync & 255)
    .u32(p.tick)
    .u32(p.hash)
    .u16(vars.length);
  for (const v of vars) w.f64(v);
  const body = w.bytes(phys).done();
  return new Writer(body.length + 4).bytes(body).u32(fnv(body)).done();
}

export function decodeState(b: Uint8Array): StatePacket | null {
  if (b.length < 20 || b.length > MAX_STATE_BYTES) return null;
  const n = b.length - 4;
  if (new DataView(b.buffer, b.byteOffset + n, 4).getUint32(0, true) !== fnv(b, 0, n)) return null;
  const r = new Reader(b.subarray(0, n));
  const match = r.u8();
  const resync = r.u8();
  const tick = r.u32();
  const hash = r.u32();
  const vars = new Float64Array(Math.min(r.u16(), r.left >> 3));
  for (let i = 0; i < vars.length; i++) vars[i] = r.f64();
  const phys = r.bytes().slice();
  return r.ok && phys.length > 0 && tick <= MAX_TICK ? { match, resync, tick, hash, state: { phys, vars } } : null;
}

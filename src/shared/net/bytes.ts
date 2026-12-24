/** Lecture et écriture d'octets, petit-boutistes. */

export class Writer {
  private buf: Uint8Array;
  private view: DataView;
  private n = 0;

  constructor(size = 128) {
    this.buf = new Uint8Array(size);
    this.view = new DataView(this.buf.buffer);
  }
  private room(k: number): number {
    const at = this.n;
    this.n += k;
    if (this.n > this.buf.length) {
      const next = new Uint8Array(Math.max(this.n, this.buf.length * 2));
      next.set(this.buf);
      this.buf = next;
      this.view = new DataView(next.buffer);
    }
    return at;
  }
  u8(v: number): this {
    const at = this.room(1);
    this.buf[at] = v;
    return this;
  }
  i8(v: number): this {
    return this.u8(v & 255);
  }
  u16(v: number): this {
    const at = this.room(2);
    this.view.setUint16(at, v, true);
    return this;
  }
  u32(v: number): this {
    const at = this.room(4);
    this.view.setUint32(at, v >>> 0, true);
    return this;
  }
  f64(v: number): this {
    const at = this.room(8);
    this.view.setFloat64(at, v, true);
    return this;
  }
  /** entier positif < 2^31, 7 bits par octet */
  varint(v: number): this {
    while (v > 127) {
      this.u8((v & 127) | 128);
      v >>>= 7;
    }
    return this.u8(v);
  }
  bytes(b: Uint8Array): this {
    const at = this.room(b.length);
    this.buf.set(b, at);
    return this;
  }
  /** Copie des octets écrits. */
  done(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.buf.subarray(0, this.n));
  }
}

/**
 * Ne lève jamais : une lecture hors limites renvoie 0 et abaisse `ok`. L'appelant lit tout, puis
 * vérifie `ok` une seule fois avant d'utiliser quoi que ce soit.
 */
export class Reader {
  ok = true;
  private at = 0;
  private readonly view: DataView;

  constructor(private readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  get left(): number {
    return this.buf.length - this.at;
  }
  private take(k: number): number {
    if (this.at + k > this.buf.length) {
      this.ok = false;
      return -1;
    }
    this.at += k;
    return this.at - k;
  }
  u8(): number {
    const p = this.take(1);
    return p < 0 ? 0 : this.buf[p];
  }
  i8(): number {
    return (this.u8() << 24) >> 24;
  }
  u16(): number {
    const p = this.take(2);
    return p < 0 ? 0 : this.view.getUint16(p, true);
  }
  u32(): number {
    const p = this.take(4);
    return p < 0 ? 0 : this.view.getUint32(p, true);
  }
  f64(): number {
    const p = this.take(8);
    return p < 0 ? 0 : this.view.getFloat64(p, true);
  }
  varint(): number {
    let v = 0;
    for (let sh = 0; sh <= 28; sh += 7) {
      const b = this.u8();
      v += (b & 127) * 2 ** sh;
      if (b < 128) {
        if (v >= 2 ** 31) this.ok = false;
        return this.ok ? v : 0;
      }
    }
    this.ok = false;
    return 0;
  }
  /** Vue sur les octets restants ou sur k octets (sans copie). */
  bytes(k = this.left): Uint8Array {
    const p = this.take(k);
    return p < 0 ? new Uint8Array(0) : this.buf.subarray(p, p + k);
  }
}

export function fnv(b: Uint8Array, from = 0, to = b.length): number {
  let h = 2166136261;
  for (let i = from; i < to; i++) h = Math.imul(h ^ b[i], 16777619);
  return h >>> 0;
}

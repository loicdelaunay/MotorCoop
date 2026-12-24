import { manifest, musicUrl } from '../assets';
import { glide, type Mixer } from './mixer';
import { SONG_IDS, type SongId } from './songs';

export type TrackId = SongId;
export type JingleId = 'victory' | 'defeat';

/** Niveau moyen visé (RMS) : une piste masterisée fort et une boucle calculée s'enchaînent sans saut. */
const TARGET = 0.2;
const OVERLAP = 2;

export interface LoopPoints {
  /** début utile, fin du recouvrement, en secondes */
  start: number;
  end: number;
  overlap: number;
  rms: number;
}

/**
 * Cherche où recoller la fin d'une piste sur son début.
 * 1. On écarte les silences et le fondu final. 2. On glisse la fin par pas de 10 ms jusqu'à ce que
 * ses attaques tombent en face de celles du début : le recouvrement reste en rythme.
 * Chaque `yield` est un endroit où l'on peut rendre la main à l'affichage.
 */
function* scan(b: AudioBuffer): Generator<void, LoopPoints, void> {
  const sr = b.sampleRate;
  const hop = Math.round(sr / 100);
  const l = b.getChannelData(0);
  const r = b.getChannelData(b.numberOfChannels > 1 ? 1 : 0);
  const n = Math.floor(b.length / hop);
  const level = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    // un échantillon sur deux suffit pour une enveloppe
    for (let k = i * hop; k < (i + 1) * hop; k += 2) {
      const m = (l[k] + r[k]) * 0.5;
      s += m * m;
    }
    s = (2 * s) / hop;
    sum += s;
    level[i] = Math.sqrt(s);
    if (i % 64 === 63) yield;
  }
  const whole: LoopPoints = { start: 0, end: b.duration, overlap: 0, rms: Math.sqrt(sum / Math.max(1, n)) };
  // moyenne sur une demi-seconde : ignore les respirations entre deux notes
  const W = 50;
  const smooth = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += level[i];
    if (i >= W) acc -= level[i - W];
    smooth[i] = acc / Math.min(W, i + 1);
  }
  const median = smooth.slice().sort()[n >> 1];
  yield;
  let a = 0;
  while (a < n - 1 && level[a] < median * 0.12) a++;
  let z = n - 1;
  while (z > a && smooth[z] < median * 0.55) z--;
  if ((z - a) / 100 < 20) return whole;

  // attaques = montées de l'enveloppe
  const onset = (i: number) => (i > 0 && i < n ? Math.max(0, level[i] - level[i - 1]) : 0);
  const span = 500;
  const head = Float32Array.from({ length: span }, (_, i) => onset(a + i));
  let best = -1;
  let at = z - span;
  for (let p = z - span - 700; p <= z - 200; p++) {
    if (p < a + 1000) continue;
    let dot = 0;
    let e = 1e-9;
    const m = Math.min(span, z - p);
    for (let i = 0; i < m; i++) {
      const o = onset(p + i);
      dot += o * head[i];
      e += o * o;
    }
    const score = dot / Math.sqrt(e);
    if (score > best) {
      best = score;
      at = p;
    }
    if (p % 16 === 0) yield;
  }
  return { start: a / 100, end: at / 100 + OVERLAP, overlap: OVERLAP, rms: whole.rms };
}

/** Tout le calcul d'une traite. */
export function findLoop(b: AudioBuffer): LoopPoints {
  const g = scan(b);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
/** temps pris d'affilée sur le fil principal (ms) : un quart d'image, même quand le niveau tourne déjà */
const SLICE = 4;
/**
 * Le même calcul par petites tranches : d'un bloc, il figerait l'image plus de 100 ms sur un téléphone, en plein
 * compte à rebours. Onglet caché, il n'y a plus d'image à ménager et les minuteries sont ralenties : on finit d'un coup.
 */
export async function findLoopGently(b: AudioBuffer): Promise<LoopPoints> {
  const g = scan(b);
  for (let t = performance.now(); ; ) {
    const r = g.next();
    if (r.done) return r.value;
    if (performance.now() - t < SLICE || document.hidden) continue;
    await new Promise((go) => setTimeout(go, 0));
    t = performance.now();
  }
}

/** Courbe de fondu à puissance constante. */
const ramp = (up: boolean): Float32Array<ArrayBuffer> => {
  const c = new Float32Array(33);
  for (let i = 0; i < 33; i++) {
    const x = (i / 32) * (Math.PI / 2);
    c[i] = up ? Math.sin(x) : Math.cos(x);
  }
  return c;
};

/** Une piste qui tourne sans fin : chaque passage commence pendant que le précédent s'éteint. */
class LoopingTrack {
  private readonly out: GainNode;
  private readonly live = new Set<AudioBufferSourceNode>();
  private dead = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    dest: AudioNode,
    private readonly buffer: AudioBuffer,
    private readonly points: LoopPoints,
    /** boucle déjà parfaite : lecture en boucle ordinaire */
    seamless: boolean,
    fadeIn: number,
  ) {
    this.out = ctx.createGain();
    const level = Math.min(2.5, TARGET / Math.max(0.01, points.rms));
    this.out.gain.setValueAtTime(0, ctx.currentTime);
    this.out.gain.linearRampToValueAtTime(level, ctx.currentTime + fadeIn);
    this.out.connect(dest);
    const t = ctx.currentTime + 0.02;
    if (seamless) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(this.out);
      src.start(t);
      this.live.add(src);
    } else {
      // deux passages d'avance : l'horloge audio fait l'enchaînement, même si l'onglet est ralenti
      const second = this.pass(t, true);
      this.pass(second, false);
    }
  }

  /** Programme un passage et rend l'instant où le suivant doit commencer. */
  private pass(t: number, first: boolean): number {
    const { ctx, points } = this;
    const length = points.end - points.start;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    const g = ctx.createGain();
    if (!first) {
      g.gain.setValueAtTime(0, ctx.currentTime);
      g.gain.setValueCurveAtTime(ramp(true), t, points.overlap);
    }
    const tail = t + length - points.overlap;
    g.gain.setValueCurveAtTime(ramp(false), tail + 0.001, points.overlap - 0.001);
    src.connect(g).connect(this.out);
    src.start(t, points.start, length);
    this.live.add(src);
    src.onended = () => {
      this.live.delete(src);
      g.disconnect();
      if (!this.dead) this.next = this.pass(this.next, false);
    };
    return (this.next = tail);
  }
  private next = 0;

  stop(fade: number): void {
    if (this.dead) return;
    this.dead = true;
    const now = this.ctx.currentTime;
    glide(this.out.gain, 0, now, fade / 4);
    for (const s of this.live) s.stop(now + fade);
    setTimeout(() => this.out.disconnect(), fade * 1000 + 200);
  }
}

/** Chef d'orchestre : une seule piste à la fois, fondu entre les ambiances, baisse pendant les jingles. */
export class Music {
  private readonly duckNode: GainNode;
  private want: TrackId | null = null;
  /** chargement en cours, abandonné dès qu'une autre piste est demandée */
  private loading: AbortController | null = null;
  private now: LoopingTrack | null = null;
  private readonly cache = new Map<string, AudioBuffer>();
  private readonly points = new Map<string, LoopPoints>();
  private rest = 1;
  private jingleSrc: AudioBufferSourceNode | null = null;
  private jingleUntil = 0;

  constructor(private readonly mix: Mixer) {
    this.duckNode = mix.ctx.createGain();
    this.duckNode.connect(mix.music);
  }

  /** null si la piste n'existe pas ou ne se charge pas : l'appelant prend alors la boucle de secours. */
  private async fetchTrack(key: string, signal?: AbortSignal): Promise<AudioBuffer | null> {
    const old = this.cache.get(key);
    if (old) return old;
    const m = await manifest();
    if (!m.music?.[key]) return null;
    try {
      const r = await fetch(musicUrl(key), { signal });
      if (!r.ok) return null;
      const data = await r.arrayBuffer();
      // sur téléphone, décoder à 32 kHz économise 15 Mo par piste sans différence audible
      const small = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      const decoder = small ? new OfflineAudioContext(2, 1, 32000) : this.mix.ctx;
      const b = await decoder.decodeAudioData(data);
      // le décodage, lui, ne s'interrompt pas : son résultat ne doit pas rester en mémoire à côté de la bonne piste
      if (signal?.aborted) return null;
      this.cache.set(key, b);
      return b;
    } catch {
      return null;
    }
  }

  async play(track: TrackId | null): Promise<void> {
    if (track === this.want) return;
    this.want = track;
    this.loading?.abort();
    this.loading = null;
    if (track === null) {
      this.now?.stop(1.2);
      this.now = null;
      return;
    }
    const { signal } = (this.loading = new AbortController());
    let buffer = await this.fetchTrack(track, signal);
    // l'utilisateur a pu changer d'écran pendant le chargement
    if (signal.aborted) return;
    let seamless = false;
    if (!buffer) {
      buffer = await this.mix.bank.load(`song/${track}`);
      seamless = true;
    }
    let points = this.points.get(track);
    if (!points) this.points.set(track, (points = await findLoopGently(buffer)));
    if (signal.aborted) {
      if (this.want !== track) {
        this.cache.delete(track);
        this.mix.bank.forget(`song/${track}`);
      }
      return;
    }
    this.now?.stop(1.6);
    this.now = new LoopingTrack(this.mix.ctx, this.duckNode, buffer, points, seamless || points.overlap === 0, 1.4);
    // une piste décodée pèse 50 Mo : on ne garde que celle qui joue
    for (const k of this.cache.keys()) if (k !== track && SONG_IDS.includes(k as SongId)) this.cache.delete(k);
    for (const id of SONG_IDS) if (id !== track) this.mix.bank.forget(`song/${id}`);
  }

  /** Niveau de repos : 1 en jeu, plus bas en pause. */
  setRest(v: number): void {
    this.rest = v;
    if (this.mix.ctx.currentTime >= this.jingleUntil) this.level(v, 0.12);
  }
  private level(v: number, tau: number, at = this.mix.ctx.currentTime): void {
    this.duckNode.gain.setTargetAtTime(v, at, tau);
  }
  /** Baisse passagère, le temps d'une chute. */
  dip(depth: number, seconds: number): void {
    const now = this.mix.ctx.currentTime;
    if (now < this.jingleUntil) return;
    this.duckNode.gain.cancelScheduledValues(now);
    this.level(this.rest * depth, 0.05);
    this.level(this.rest, 0.35, now + seconds);
  }

  async jingle(name: JingleId): Promise<void> {
    const found = await this.fetchTrack(name);
    const buffer = found ?? (await this.mix.bank.load(`shot/${name}/0`));
    this.stopJingle();
    const { ctx } = this.mix;
    const now = ctx.currentTime;
    let seconds = buffer.duration;
    let gain = 0.55;
    if (found) {
      // ces pistes finissent par un long silence : la musique doit revenir avant
      const d = found.getChannelData(0);
      let i = d.length - 1;
      while (i > 0 && Math.abs(d[i]) < 0.012) i -= 32;
      seconds = Math.min(12, i / found.sampleRate + 0.2);
      gain = 0.7;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const g = ctx.createGain();
    g.gain.value = gain;
    g.gain.setTargetAtTime(0, now + seconds - 0.35, 0.09);
    src.connect(g).connect(this.mix.music);
    src.onended = () => g.disconnect();
    src.start(now);
    src.stop(now + seconds);
    this.jingleSrc = src;
    this.jingleUntil = now + seconds;
    this.duckNode.gain.cancelScheduledValues(now);
    this.level(0.1, 0.06);
    this.level(this.rest, 0.5, now + seconds - 0.3);
  }
  private stopJingle(): void {
    this.jingleSrc?.stop();
    this.jingleSrc = null;
  }

  dispose(): void {
    this.want = null;
    this.loading?.abort();
    this.stopJingle();
    this.now?.stop(0.1);
    this.now = null;
    this.duckNode.disconnect();
    this.cache.clear();
  }
}

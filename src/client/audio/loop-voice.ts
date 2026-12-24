import { glide, type Mixer } from './mixer';
import { LOOPS, type LoopId } from './textures';

export interface Peak {
  type: BiquadFilterType;
  f: number;
  q?: number;
  gain?: number;
}

const SILENT = 0.0015;

/**
 * Un son continu qu'on règle à chaque image. La source n'existe que tant qu'on l'entend :
 * un niveau peut avoir trente mécanismes, seuls les proches coûtent quelque chose.
 */
export class LoopVoice {
  private src: AudioBufferSourceNode | null = null;
  private chain: AudioNode[] = [];
  private level: GainNode | null = null;
  private pan: StereoPannerNode | null = null;
  private tone: BiquadFilterNode | null = null;
  private quiet = 0;
  private last = { g: -1, r: -1, p: 9, c: -1 };

  constructor(
    private readonly mix: Mixer,
    private readonly id: LoopId,
    private readonly dest: AudioNode,
    /** résonances fixes de la matière : elles ne bougent pas quand la vitesse change */
    private readonly peaks: readonly Peak[] = [],
  ) {}

  /** gain 0..1 (le niveau propre du son est appliqué ici), rate = vitesse de lecture */
  set(gain: number, rate = 1, pan = 0, cutoff = 18000): void {
    const g = gain * LOOPS[this.id].gain;
    const now = this.mix.ctx.currentTime;
    if (g < SILENT) {
      if (!this.src) return;
      if (this.last.g !== 0) {
        this.last.g = 0;
        this.quiet = now;
        glide(this.level!.gain, 0, now, 0.05);
      } else if (now - this.quiet > 0.5) this.stop();
      return;
    }
    if (!this.src && !this.start(rate, pan, cutoff)) return;
    const l = this.last;
    // on n'écrit un paramètre que s'il a bougé de façon audible
    if (Math.abs(g - l.g) > 0.012 * (g + 0.01)) glide(this.level!.gain, (l.g = g), now, 0.035);
    if (Math.abs(rate - l.r) > 0.004 * rate) glide(this.src!.playbackRate, (l.r = rate), now, 0.03);
    if (Math.abs(pan - l.p) > 0.01) glide(this.pan!.pan, (l.p = pan), now, 0.04);
    if (Math.abs(cutoff - l.c) > 0.03 * cutoff) glide(this.tone!.frequency, (l.c = cutoff), now, 0.05);
  }

  private start(rate: number, pan: number, cutoff: number): boolean {
    const { ctx, bank } = this.mix;
    const buffer = bank.get(`loop/${this.id}`);
    if (!buffer) return false;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.pan.pan.value = pan;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.4;
    this.tone.frequency.value = cutoff;
    this.last = { g: -1, r: rate, p: pan, c: cutoff };
    const filters = this.peaks.map((p) => {
      const f = ctx.createBiquadFilter();
      f.type = p.type;
      f.frequency.value = p.f;
      f.Q.value = p.q ?? 1;
      f.gain.value = p.gain ?? 0;
      return f;
    });
    this.chain = [src, ...filters, this.tone, this.level, this.pan];
    for (let i = 1; i < this.chain.length; i++) this.chain[i - 1].connect(this.chain[i]);
    this.pan.connect(this.dest);
    // départ à un endroit quelconque : deux boucles identiques ne se superposent pas
    src.start(ctx.currentTime, Math.random() * buffer.duration);
    this.src = src;
    return true;
  }

  private stop(): void {
    this.src?.stop();
    for (const n of this.chain) n.disconnect();
    this.chain = [];
    this.src = this.level = this.pan = this.tone = null;
  }

  dispose(): void {
    if (!this.src) return;
    const { ctx } = this.mix;
    // extinction en 60 ms avant de débrancher : couper net claquerait
    const { src, chain, level } = this;
    glide(level!.gain, 0, ctx.currentTime, 0.02);
    src.onended = () => chain.forEach((n) => n.disconnect());
    src.stop(ctx.currentTime + 0.15);
    this.chain = [];
    this.src = this.level = this.pan = this.tone = null;
  }
}

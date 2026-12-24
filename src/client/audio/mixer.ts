import type { WorldId } from '@shared/types';
import type { Bank } from './bank';
import { Rng } from './dsp';
import { SHOTS, type ShotId } from './shots';

export interface PlayOpts {
  gain?: number;
  /** -1 gauche … 1 droite */
  pan?: number;
  /** vitesse de lecture */
  rate?: number;
  /** part envoyée à la réverbération */
  send?: number;
  variant?: number;
  /** retard en secondes */
  delay?: number;
  /** étouffement par la distance (Hz) */
  cutoff?: number;
  /** interface : passe à côté des réglages de pause */
  ui?: boolean;
}

/** Réverbération de chaque lieu : durée, étouffement des aigus, densité, niveau de retour. */
const ROOMS: Record<WorldId | 'menu', { seconds: number; damp: number; density: number; level: number }> = {
  menu: { seconds: 0.7, damp: 0.5, density: 1, level: 0.35 },
  // quai ouvert : quelques échos nets renvoyés par les conteneurs
  docks: { seconds: 1.1, damp: 0.55, density: 0.12, level: 0.5 },
  // grande halle métallique
  foundry: { seconds: 1.7, damp: 0.35, density: 1, level: 0.75 },
  // plein ciel : presque rien
  skyline: { seconds: 0.6, damp: 0.7, density: 0.3, level: 0.3 },
};

/** Coude doux au-dessus de 0,75 : la sortie ne peut pas dépasser 0,98, quoi qu'il arrive en amont. */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const n = 2049;
  const c = new Float32Array(n);
  const knee = 0.75;
  const top = 0.98;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

/** Règle un paramètre sans clic et sans empiler d'automatisations inutiles. */
export function glide(p: AudioParam, v: number, now: number, tau = 0.03): void {
  p.setTargetAtTime(v, now, tau);
}

const MAX_SHOTS = 30;

/**
 * Table de mixage :
 *   moteurs, bruitages, ambiance → jeu (pause) → compresseur ┐
 *   interface ───────────────────────────────────────────────┼→ général → limiteur → plafond → sortie
 *   musique (baisse automatique) ────────────────────────────┘
 */
export class Mixer {
  readonly engines: GainNode;
  readonly sfx: GainNode;
  readonly ambience: GainNode;
  readonly music: GainNode;
  readonly reverb: GainNode;
  private readonly ui: GainNode;
  private readonly game: GainNode;
  private readonly sfxVolume: GainNode;
  private readonly uiVolume: GainNode;
  private readonly musicVolume: GainNode;
  private readonly master: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly wet: GainNode;
  private readonly nodes: AudioNode[] = [];
  private readonly rng = new Rng(9);
  private live = 0;
  private room: string | null = null;

  constructor(
    readonly ctx: BaseAudioContext,
    readonly bank: Bank,
  ) {
    const g = (v = 1) => {
      const n = ctx.createGain();
      n.gain.value = v;
      this.nodes.push(n);
      return n;
    };
    this.engines = g(0.85);
    this.sfx = g();
    this.ambience = g();
    this.music = g();
    this.reverb = g();
    this.ui = g(1.25);
    this.game = g();
    this.sfxVolume = g(0.8);
    this.uiVolume = g(0.8);
    this.musicVolume = g(0.36);
    this.master = g(0.64);
    this.wet = g(0.4);

    this.convolver = ctx.createConvolver();
    const squash = ctx.createDynamicsCompressor();
    squash.threshold.value = -10;
    squash.knee.value = 10;
    squash.ratio.value = 3.5;
    squash.attack.value = 0.004;
    squash.release.value = 0.16;
    const squashOut = g(1.25);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -5;
    limiter.knee.value = 3;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.09;
    // le compresseur du navigateur remonte tout seul le niveau : on rend ce qu'il a ajouté
    const limiterOut = g(0.76);
    const rumble = ctx.createBiquadFilter();
    rumble.type = 'highpass';
    rumble.frequency.value = 32;
    // certaines pistes livrées ont une composante continue, qui mangerait de la marge au limiteur
    const still = ctx.createBiquadFilter();
    still.type = 'highpass';
    still.frequency.value = 22;
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.nodes.push(this.convolver, squash, limiter, rumble, still, ceiling);

    for (const b of [this.engines, this.sfx, this.ambience]) b.connect(this.game);
    this.reverb.connect(this.convolver).connect(this.wet).connect(this.game);
    this.game.connect(rumble).connect(squash).connect(squashOut).connect(this.sfxVolume).connect(this.master);
    this.ui.connect(this.uiVolume).connect(this.master);
    this.music.connect(still).connect(this.musicVolume).connect(this.master);
    this.master.connect(limiter).connect(limiterOut).connect(ceiling).connect(ctx.destination);
    this.setRoom('menu');
  }

  setVolumes(v: { master: number; music: number; sfx: number }): void {
    const t = this.ctx.currentTime;
    // l'oreille est logarithmique : au carré, un curseur à mi-course donne bien « moitié moins fort »
    const law = (x: number) => Math.min(1, Math.max(0, x)) ** 2;
    glide(this.master.gain, law(v.master), t);
    glide(this.musicVolume.gain, law(v.music), t);
    glide(this.sfxVolume.gain, law(v.sfx), t);
    glide(this.uiVolume.gain, law(v.sfx), t);
  }

  /** Fait taire le monde du jeu (pause, écran des résultats) sans toucher à l'interface ni à la musique. */
  setGameLevel(v: number): void {
    glide(this.game.gain, v, this.ctx.currentTime, v > 0 ? 0.06 : 0.09);
  }

  setRoom(id: WorldId | 'menu'): void {
    if (this.room === id) return;
    this.room = id;
    const { damp, density, level } = ROOMS[id];
    // la réverbération est le poste le plus lourd du graphe : on la raccourcit sur téléphone
    const small = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const seconds = ROOMS[id].seconds * (small ? 0.5 : 1);
    const sr = this.ctx.sampleRate;
    const n = Math.ceil(seconds * sr);
    const ir = this.ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const rng = new Rng(ch * 77 + 5);
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // peu dense au début (échos séparés), puis de plus en plus serré
        const hit = rng.next() < density + t * 0.6 ? rng.bi() / Math.sqrt(density + t * 0.6) : 0;
        lp += (hit - lp) * (1 - damp * (0.35 + 0.65 * t));
        d[i] = lp * Math.exp(-6.9 * t) * Math.min(1, i / (0.006 * sr));
      }
    }
    this.convolver.buffer = ir;
    glide(this.wet.gain, level, this.ctx.currentTime, 0.1);
  }

  /** Joue un bruitage. S'il n'est pas encore calculé, il est joué dès qu'il l'est, sauf s'il arrive trop tard. */
  play(id: ShotId, o: PlayOpts = {}): void {
    const r = SHOTS[id];
    const gain = r.gain * (o.gain ?? 1);
    if (gain < 0.004 || (this.live >= MAX_SHOTS && gain < 0.35)) return;
    const v = o.variant ?? Math.floor(this.rng.next() * r.variants);
    const key = `shot/${id}/${v}` as const;
    const buffer = this.bank.get(key);
    if (buffer) this.fire(buffer, gain, o);
    else {
      const asked = this.ctx.currentTime;
      void this.bank.load(key).then((b) => {
        if (this.ctx.currentTime - asked < 0.3) this.fire(b, gain, o);
      });
    }
  }

  /** Joue un son déjà prêt (essai de moteur au garage, jingles). Rend la source, pour pouvoir la couper. */
  fire(buffer: AudioBuffer, gain: number, o: PlayOpts = {}): AudioBufferSourceNode {
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = o.rate ?? 1;
    const g = ctx.createGain();
    g.gain.value = gain;
    const chain: AudioNode[] = [src, g];
    if (o.cutoff !== undefined && o.cutoff < 14000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.cutoff;
      chain.push(f);
    }
    if (o.pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      chain.push(p);
    }
    for (let i = 1; i < chain.length; i++) chain[i - 1].connect(chain[i]);
    const last = chain[chain.length - 1];
    last.connect(o.ui ? this.ui : this.sfx);
    if (!o.ui && o.send !== 0) {
      const s = ctx.createGain();
      s.gain.value = o.send ?? 0.18;
      last.connect(s).connect(this.reverb);
      chain.push(s);
    }
    this.live++;
    src.onended = () => {
      this.live--;
      for (const n of chain) n.disconnect();
    };
    src.start(ctx.currentTime + (o.delay ?? 0));
    return src;
  }

  dispose(): void {
    for (const n of this.nodes) n.disconnect();
  }
}

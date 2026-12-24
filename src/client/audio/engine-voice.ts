import type { PlayerLook } from '@shared/cosmetics';
import type { BikeView } from '@shared/types';
import { Drivetrain } from './drivetrain';
import type { Place } from './ear';
import { glide, type Mixer } from './mixer';
import { engineProfile, GEARBOX, type EngineProfile } from './profiles';
import { ZONES } from './render-asset';

/** Ce qui produit le son : le worklet, ou des boucles pré-calculées quand il est indisponible. */
interface Source {
  out: AudioNode;
  set(rpm: number, load: number, run: number): void;
  pop(strength: number): void;
  dispose(): void;
}

function workletSource(ctx: BaseAudioContext, profile: EngineProfile, seed: number): Source {
  const node = new AudioWorkletNode(ctx, 'motorcoop-engine', {
    numberOfInputs: 0,
    outputChannelCount: [1],
    processorOptions: { profile, seed },
  });
  const rpm = node.parameters.get('rpm')!;
  const load = node.parameters.get('load')!;
  const run = node.parameters.get('run')!;
  return {
    out: node,
    // le lissage est fait dans le worklet, à l'échantillon près
    set(r, l, on) {
      rpm.value = r;
      load.value = l;
      run.value = on;
    },
    pop: (strength) => node.port.postMessage({ pop: strength }),
    dispose() {
      // process() rend alors false : sans cela le moteur tournerait dans le vide jusqu'à la fermeture de la page
      node.port.postMessage({ stop: true });
      node.disconnect();
    },
  };
}

/** Moteur échantillonné : cinq régimes × gaz ouverts ou fermés, fondus entre voisins. */
function sampledSource(mix: Mixer, look: PlayerLook, profile: EngineProfile): Source {
  const { ctx } = mix;
  const out = ctx.createGain();
  const voices: { src: AudioBufferSourceNode; gain: GainNode; rpm: number; open: boolean }[] = [];
  let dead = false;
  void mix.bank.loadAll(`engine/${look.bike}/${look.exhaust}`).then((buffers) => {
    if (dead) return;
    buffers.forEach((buffer, i) => {
      const z = ZONES[i % ZONES.length];
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(out);
      src.start(0, (i * 0.17) % buffer.duration);
      voices.push({ src, gain, rpm: Math.max(profile.idle, profile.limit * z * (z === 1 ? 0.97 : 1)), open: i >= ZONES.length });
    });
  });
  return {
    out,
    set(rpm, load, run) {
      const now = ctx.currentTime;
      const x = Math.log(Math.max(200, rpm));
      for (let k = 0; k < voices.length; k++) {
        const v = voices[k];
        const j = k % ZONES.length;
        const c = Math.log(v.rpm);
        const lo = j > 0 ? Math.log(voices[k - 1].rpm) : -Infinity;
        const hi = j < ZONES.length - 1 ? Math.log(voices[k + 1].rpm) : Infinity;
        const w = x <= c ? (lo === -Infinity ? 1 : Math.max(0, (x - lo) / (c - lo))) : hi === Infinity ? 1 : Math.max(0, (hi - x) / (hi - c));
        const fade = Math.sqrt(w) * Math.sqrt(v.open ? load : 1 - load) * (run < 0.5 ? Math.min(1, rpm / profile.idle) * 0.4 : 1);
        glide(v.gain.gain, fade, now, 0.02);
        glide(v.src.playbackRate, Math.min(2.5, Math.max(0.1, rpm / v.rpm)), now, 0.015);
      }
    },
    pop: (strength) => mix.play('zap', { gain: strength * 0.3, rate: 0.35, cutoff: 900, send: 0.1 }),
    dispose() {
      dead = true;
      for (const v of voices) {
        v.src.stop();
        v.src.disconnect();
        v.gain.disconnect();
      }
      out.disconnect();
    },
  };
}

/** Le moteur d'une moto, placé dans l'espace. */
export class EngineVoice {
  readonly drive: Drivetrain;
  private readonly source: Source;
  private readonly tone: BiquadFilterNode;
  private readonly level: GainNode;
  private readonly pan: StereoPannerNode;
  private readonly send: GainNode;

  constructor(
    private readonly mix: Mixer,
    look: PlayerLook,
    seed: number,
    worklet: boolean,
  ) {
    const { ctx } = mix;
    const profile = engineProfile(look.bike, look.exhaust);
    this.drive = new Drivetrain(profile, GEARBOX[look.bike]);
    this.source = worklet ? workletSource(ctx, profile, seed) : sampledSource(mix, look, profile);
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.4;
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.send = ctx.createGain();
    this.send.gain.value = 0.1;
    this.source.out.connect(this.tone).connect(this.level).connect(this.pan).connect(mix.engines);
    this.pan.connect(this.send).connect(mix.reverb);
    this.source.set(profile.idle, 0, 1);
  }

  /** `at` = null pour une moto pilotée ici : elle reste devant, à plein niveau. */
  update(b: BikeView, countdown: boolean, dt: number, at: Place, local: boolean): void {
    const d = this.drive;
    d.update(b, countdown, dt);
    if (d.shifted !== 0) {
      this.source.pop(d.shifted > 0 ? 0.35 : 0.2);
      this.mix.play('shift', { gain: local ? 1 : at.gain * 0.7, pan: at.pan, send: 0.05 });
    }
    if (d.started) this.source.pop(0.6);
    this.source.set(d.rpm, d.load, d.run);
    const now = this.mix.ctx.currentTime;
    glide(this.level.gain, local ? 1 : at.gain * 0.72, now, 0.04);
    glide(this.pan.pan, local ? at.pan * 0.5 : at.pan, now, 0.05);
    glide(this.tone.frequency, local ? 18000 : at.cutoff, now, 0.05);
    glide(this.send.gain, local ? 0.08 : 0.16, now, 0.1);
  }

  pop(strength: number): void {
    this.source.pop(strength);
  }

  dispose(): void {
    const { ctx } = this.mix;
    glide(this.level.gain, 0, ctx.currentTime, 0.02);
    // le temps de s'éteindre, puis on libère le worklet
    setTimeout(() => {
      this.source.dispose();
      for (const n of [this.tone, this.level, this.pan, this.send]) n.disconnect();
    }, 160);
  }
}

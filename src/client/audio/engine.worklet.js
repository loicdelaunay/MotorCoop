/**
 * Synthèse d'un moteur monocylindre, échantillon par échantillon.
 *
 * Écrit en JavaScript pur et sans import : le navigateur charge ce fichier tel quel dans l'AudioWorklet
 * (Vite copie la cible d'un `new URL(…, import.meta.url)` sans la compiler). Le même fichier est aussi
 * importé par le fil principal, pour pré-calculer des boucles quand AudioWorklet n'existe pas
 * (page servie en http:// sur un réseau local).
 *
 * Chaîne du son, dans l'ordre où le gaz la traverse :
 *   combustion irrégulière → bouffée de pression → turbulence → tube d'échappement (guide d'onde)
 *   → résonances du silencieux → saturation → étouffement gaz fermés
 * et à côté : aspiration du carburateur, cliquetis mécanique, sifflement des pignons.
 */

const TAU = Math.PI * 2;

/** Filtre passe-bande à variables d'état (stable même quand la fréquence bouge). Gain 1 au sommet. */
class Band {
  constructor(sr, f, q) {
    this.a = 0;
    this.b = 0;
    const g = Math.tan((Math.PI * Math.min(f, sr * 0.45)) / sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.g = g;
  }
  run(x) {
    const v1 = this.a1 * this.a + this.a2 * (x - this.b);
    const v2 = this.b + this.g * v1;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    return v1 * this.k;
  }
}

/**
 * Tube d'échappement : l'onde de pression fait l'aller-retour et revient inversée par le bout ouvert.
 * C'est ce qui donne les harmoniques impaires et le « creux » d'un vrai pot.
 */
class Pipe {
  constructor(sr, hz, refl, damp) {
    this.delay = Math.max(2, sr / (2 * hz));
    this.n = Math.ceil(this.delay) + 2;
    this.buf = new Float32Array(this.n);
    this.w = 0;
    this.refl = refl;
    this.damp = damp;
    this.lp = 0;
  }
  run(x) {
    let r = this.w - this.delay;
    if (r < 0) r += this.n;
    const i = Math.floor(r);
    const f = r - i;
    const j = i + 1 === this.n ? 0 : i + 1;
    const back = this.buf[i] * (1 - f) + this.buf[j] * f;
    this.lp += (back - this.lp) * this.damp;
    const y = x - this.refl * this.lp;
    this.buf[this.w] = y;
    this.w = this.w + 1 === this.n ? 0 : this.w + 1;
    return y;
  }
}

/** Approximation rationnelle de tanh : même galbe, dix fois moins chère. */
const soft = (x) => {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
};

export class EngineCore {
  /**
   * @param {number} sr fréquence d'échantillonnage
   * @param {object} profile voir EngineProfile dans profiles.ts
   * @param {number} seed graine : deux motos identiques ne doivent pas être en phase
   */
  constructor(sr, profile, seed = 1) {
    this.sr = sr;
    this.seed = (seed * 2654435761) >>> 0 || 1;
    this.tRpm = profile.idle;
    this.tLoad = 0;
    this.run = 1;
    this.rpm = profile.idle;
    this.load = 0;
    this.phase = this.rand();
    this.stretch = 1;
    this.fire = 0;
    this.blow = [0, 0];
    this.push = [0, 0];
    this.suck = [0, 0];
    this.intakeDone = false;
    this.ticksDone = 0;
    this.popT = -1;
    this.popGain = 0;
    this.pop = [0, 0];
    this.cut = 0;
    this.sinceLift = 9;
    this.whine = 0;
    this.lpA = 0;
    this.lpB = 0;
    this.hpX = 0;
    this.hpY = 0;
    this.hqX = 0;
    this.hqY = 0;
    this.edge = 0;
    this.grit = 0;
    this.setProfile(profile);
  }

  setProfile(p) {
    const sr = this.sr;
    this.p = p;
    this.pipes = p.pipes.map((t) => new Pipe(sr, t.hz, t.refl, t.damp));
    this.forms = p.formants.map((f) => new Band(sr, f.f, f.q));
    this.intake = new Band(sr, p.intake.f, p.intake.q);
    this.mech = p.mech.map((f) => new Band(sr, f, 14));
    this.kSmooth = 1 - Math.exp(-1 / (0.011 * sr));
    this.kLoad = 1 - Math.exp(-1 / (0.02 * sr));
    // passe-haut à 24 Hz, deux fois : la bouffée de pression est toujours positive, il faut ôter le continu
    this.hp = 1 - (TAU * 24) / sr;
  }

  rand() {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0;
    return this.seed / 4294967296;
  }

  /** régime en tr/min, charge 0..1 (gaz), run 0 = allumage coupé */
  set(rpm, load, run = 1) {
    if (this.tLoad > 0.25 && load < 0.1) this.sinceLift = 0;
    this.tRpm = rpm;
    this.tLoad = load;
    this.run = run;
  }

  /** Pétarade à déclencher tout de suite (passage de rapport, chute). */
  backfire(strength) {
    this.popT = 0;
    this.popGain = strength;
  }

  /** Une explosion : décide de sa force, de son retard et des ratés. */
  combust() {
    const p = this.p;
    const speed = Math.min(1, this.rpm / p.limit);
    const idling = Math.max(0, 1 - (this.rpm - p.idle * 0.7) / (p.idle * 1.4));
    this.fire++;
    let force;
    if (this.run < 0.5) {
      // allumage coupé : le piston ne fait que pomper
      force = 0.1;
    } else if (this.cut > 0) {
      this.cut--;
      force = 0.05;
      if (this.rand() < 0.3 * p.pops) this.schedulePop(0.5 + this.rand() * 0.5);
    } else {
      force = 0.42 + 0.58 * this.load + 0.2 * idling;
      // au rupteur l'allumeur saute quelques étincelles : c'est le bégaiement caractéristique
      if (this.rpm > p.limit * 0.985) this.cut = p.strokes === 2 ? 5 : 2;
      if (this.load < 0.12 && speed > 0.3) {
        // gaz coupés à haut régime : mélange pauvre, ratés, et l'essence imbrûlée explose dans le pot
        force *= this.rand() < 0.45 ? 0.35 : 0.9;
        const fresh = Math.max(0, 1 - this.sinceLift / 1.3);
        if (this.rand() < p.pops * (0.05 + 0.3 * fresh) * speed) this.schedulePop(0.45 + this.rand() * 0.75);
      }
      // un deux-temps peu chargé n'allume bien qu'un tour sur deux : le « ring-ding »
      if (p.strokes === 2 && this.fire % 2 === 0) force *= 0.3 + 0.7 * Math.min(1, this.load * 1.6);
    }
    const loose = p.rough * (0.35 + 0.65 * Math.max(idling, 1 - this.load));
    force *= 1 + (this.rand() * 2 - 1) * loose;
    this.stretch = 1 + (this.rand() * 2 - 1) * loose * 0.11;
    return force;
  }

  schedulePop(gain) {
    if (this.popT > 0) return;
    // l'explosion dans le pot arrive un peu après la soupape
    this.popT = Math.floor(this.sr * (0.004 + this.rand() * 0.02));
    this.popGain = gain;
  }

  /** Écrit n échantillons dans out. */
  render(out, n) {
    const p = this.p;
    const sr = this.sr;
    const perRev = p.strokes === 2 ? 1 : 0.5;
    // la bouffée raccourcit quand le moteur tourne vite : la soupape reste ouverte moins longtemps
    const squeeze = Math.sqrt(Math.min(1, (p.limit * 0.45) / Math.max(300, this.rpm)));
    const kb = Math.exp(-1 / (p.blow * 0.001 * squeeze * sr));
    const kp = Math.exp(-1 / (p.push * 0.001 * squeeze * sr));
    const ks = Math.exp(-1 / (0.0022 * sr));
    const kq = Math.exp(-1 / (0.0016 * sr));
    const cutHz = p.closed + (p.open - p.closed) * Math.min(1, this.load * 1.15);
    const kl = 1 - Math.exp((-TAU * cutHz) / sr);
    const drive = p.drive * (0.74 + 0.26 * this.load);
    // au ralenti il y a six fois moins d'explosions par seconde : sans rattrapage, on ne l'entendrait plus
    const lift = Math.pow(p.limit / Math.max(p.idle * 0.8, this.rpm), 0.34);
    const gain = p.gain * (0.74 + 0.26 * this.load) * lift;
    const speed = Math.min(1.1, this.rpm / p.limit);
    const mechGain = p.mechGain * (0.25 + 0.75 * speed);
    const whineGain = p.whine.gain * speed * (0.35 + 0.65 * this.load);
    const suckGain = p.intake.gain * (0.12 + 0.88 * this.load);
    this.sinceLift += n / sr;

    for (let i = 0; i < n; i++) {
      this.rpm += (this.tRpm - this.rpm) * this.kSmooth;
      this.load += (this.tLoad - this.load) * this.kLoad;
      const sag = this.cut > 0 ? 0.975 : 1;
      this.phase += (this.rpm * sag * perRev * this.stretch) / (60 * sr);

      if (this.phase >= 1) {
        this.phase -= 1;
        this.intakeDone = false;
        this.ticksDone = 0;
        const f = this.combust();
        this.blow[0] += f * (1 - kb) * 9;
        this.push[0] += f * (1 - kp) * 7;
      }
      if (!this.intakeDone && this.phase > 0.5) {
        this.intakeDone = true;
        this.suck[0] += (1 - ks) * 8;
      }
      if (this.popT >= 0 && this.popT-- === 0) this.pop[0] += this.popGain * (1 - kq) * 26;

      // chaque paire de filtres en série transforme une impulsion en bouffée t·e^(-t)
      const b = this.blow;
      b[0] *= kb;
      b[1] = b[1] * kb + b[0] * (1 - kb) * 2.2;
      const u = this.push;
      u[0] *= kp;
      u[1] = u[1] * kp + u[0] * (1 - kp) * 2.2;
      const s = this.suck;
      s[0] *= ks;
      s[1] = s[1] * ks + s[0] * (1 - ks) * 2.2;
      const q = this.pop;
      q[0] *= kq;
      q[1] = q[1] * kq + q[0] * (1 - kq) * 2.2;

      const white = this.rand() * 2 - 1;
      this.grit += (white - this.grit) * 0.35;
      const flow = b[1] + u[1] * p.body;
      const src = flow + white * (b[1] * 0.6 + u[1] * 0.5) * p.noise + q[1] * (0.7 + this.grit * 1.6);

      let y = 0;
      for (let k = 0; k < this.pipes.length; k++) y += this.pipes[k].run(src) * p.pipes[k].gain;
      // le bout du tube rayonne surtout les variations rapides de pression
      const radiated = y - this.edge * p.radiate;
      this.edge = y;

      let x = radiated * p.direct;
      for (let k = 0; k < this.forms.length; k++) x += this.forms[k].run(radiated) * p.formants[k].gain;
      x *= drive;
      x = soft(x + 0.12 * x * x);

      this.lpA += (x - this.lpA) * kl;
      this.lpB += (this.lpA - this.lpB) * kl;
      let o = this.lpB;

      o -= this.intake.run(s[1] * (0.55 + 0.9 * white)) * suckGain;

      // soupapes et piston : de petits chocs métalliques, calés sur le cycle
      let tick = 0;
      if (this.ticksDone < p.ticks.length && this.phase > p.ticks[this.ticksDone]) {
        this.ticksDone++;
        tick = 0.7 + this.rand() * 0.6;
      }
      const hit = tick * 6 + white * 0.012 * speed;
      let m = 0;
      for (let k = 0; k < this.mech.length; k++) m += this.mech[k].run(hit);
      o += m * mechGain;

      this.whine += (this.rpm * p.whine.teeth) / (60 * sr);
      if (this.whine > 1) this.whine -= Math.floor(this.whine);
      const tri = 4 * Math.abs(this.whine - 0.5) - 1;
      o += tri * whineGain;

      o *= gain;
      const h1 = o - this.hpX + this.hp * this.hpY;
      this.hpX = o;
      this.hpY = h1;
      const h2 = h1 - this.hqX + this.hp * this.hqY;
      this.hqX = h1;
      this.hqY = h2;
      out[i] = h2;
    }
    // évite les nombres dénormalisés, très lents sur certains processeurs, quand le moteur est calé
    if (Math.abs(this.hpY) < 1e-15) this.hpY = 0;
    if (Math.abs(this.hqY) < 1e-15) this.hqY = 0;
  }
}

// Dans l'AudioWorklet seulement : ces globales n'existent pas sur le fil principal.
if (typeof registerProcessor === 'function') {
  registerProcessor(
    'motorcoop-engine',
    class extends AudioWorkletProcessor {
      static get parameterDescriptors() {
        return [
          { name: 'rpm', defaultValue: 1500, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
          { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
          { name: 'run', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        ];
      }
      constructor(options) {
        super();
        const o = options.processorOptions;
        this.core = new EngineCore(sampleRate, o.profile, o.seed);
        this.alive = true;
        this.port.onmessage = (e) => {
          if (e.data.pop) this.core.backfire(e.data.pop);
          if (e.data.stop) this.alive = false;
        };
      }
      process(_inputs, outputs, params) {
        const out = outputs[0][0];
        this.core.set(params.rpm[0], params.load[0], params.run[0]);
        this.core.render(out, out.length);
        return this.alive;
      }
    },
  );
}

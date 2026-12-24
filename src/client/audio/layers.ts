import { GEO } from '@shared/bikes';
import type { BikeView, LevelDef, MechDef, Pose, PropDef, Skin, WorldView } from '@shared/types';
import { Rng } from './dsp';
import type { Ear, Place } from './ear';
import { LoopVoice, type Peak } from './loop-voice';
import type { Mixer } from './mixer';
import type { ShotId } from './shots';
import { ROLL_REF, type LoopId } from './textures';

type Ground = 'stone' | 'metal' | 'wood' | 'grate' | 'dirt' | 'wet';
export const GROUND: Record<Skin, Ground> = {
  concrete: 'stone', asphalt: 'stone', brick: 'stone', dirt: 'dirt', slag: 'dirt', steel: 'metal', grate: 'grate', beam: 'metal',
  container: 'metal', scaffold: 'grate', pipe: 'metal', wood: 'wood', pallet: 'wood', spool: 'wood', tire: 'dirt', wet: 'wet', hazard: 'metal',
};
/** Résonances de la structure : une tôle garde sa note quelle que soit la vitesse. */
const BODY: Record<Ground, Peak[]> = {
  stone: [],
  metal: [{ type: 'peaking', f: 224, q: 7, gain: 11 }, { type: 'peaking', f: 508, q: 8, gain: 9 }, { type: 'peaking', f: 1130, q: 9, gain: 7 }],
  wood: [{ type: 'peaking', f: 188, q: 4, gain: 8 }, { type: 'peaking', f: 410, q: 4, gain: 5 }],
  grate: [{ type: 'peaking', f: 1420, q: 6, gain: 8 }, { type: 'peaking', f: 2350, q: 7, gain: 6 }],
  dirt: [{ type: 'lowpass', f: 4200, q: 0.5 }],
  wet: [],
};
const LOOSE: ReadonlySet<Ground> = new Set(['dirt', 'wet']);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Pneus, dérapage, glissade et vent d'une moto. */
export class BikeLayer {
  private readonly rolls = new Map<Ground, LoopVoice>();
  private readonly squeal: LoopVoice;
  private readonly gravel: LoopVoice;
  private readonly scrape: LoopVoice;
  private readonly wind: LoopVoice;
  private slip = 0;

  constructor(private readonly mix: Mixer) {
    this.squeal = new LoopVoice(mix, 'skid.hard', mix.sfx);
    this.gravel = new LoopVoice(mix, 'skid.loose', mix.sfx);
    this.scrape = new LoopVoice(mix, 'scrape', mix.sfx);
    this.wind = new LoopVoice(mix, 'wind', mix.sfx);
  }

  update(b: BikeView, at: Place, local: boolean, dt: number): void {
    const level = local ? 1 : at.gain * 0.7;
    const pan = local ? at.pan * 0.5 : at.pan;
    const cut = local ? 18000 : at.cutoff;
    const down = b.status === 'crashed';
    const speed = Math.hypot(b.vx, b.vy);
    const rear = b.rearGround ? GROUND[b.rearGround] : null;
    const front = b.frontGround ? GROUND[b.frontGround] : null;

    // la roue arrière porte l'essentiel du son ; à deux matières, on entend les deux
    const wheel = Math.abs(b.rearSpin) * GEO.rearR;
    const need = new Map<Ground, number>();
    if (rear && !down) need.set(rear, 0.62 * clamp(wheel / 13, 0, 1.15));
    if (front && !down) need.set(front, (need.get(front) ?? 0) + 0.38 * clamp(Math.abs(b.speed) / 13, 0, 1.15));
    for (const g of need.keys()) if (!this.rolls.has(g)) this.rolls.set(g, new LoopVoice(this.mix, `roll.${g}`, this.mix.sfx, BODY[g]));
    for (const [g, v] of this.rolls) v.set((need.get(g) ?? 0) * level, clamp(Math.max(wheel, Math.abs(b.speed)) / ROLL_REF, 0.18, 2.3), pan, cut);

    // accélérer fort fait patiner d'environ 1 m/s : ce n'est pas encore un dérapage
    const locked = b.brake > 0.5 && wheel < 0.6 && Math.abs(b.speed) > 2.5;
    const raw = rear && !down ? Math.max(Math.abs(b.slip), locked ? Math.abs(b.speed) * 0.8 : 0) : 0;
    this.slip += (raw - this.slip) * (1 - Math.exp(-dt / 0.045));
    const skid = clamp((this.slip - 1.7) / 4.5, 0, 1);
    const loose = rear !== null && LOOSE.has(rear);
    this.squeal.set(loose ? 0 : Math.sqrt(skid) * level, 0.82 + skid * 0.34, pan, cut);
    this.gravel.set(skid * level * (loose ? 1.2 : 0.35), 0.8 + skid * 0.5, pan, cut);

    const touching = b.airTicks < 3;
    this.scrape.set(down && touching ? clamp((speed - 0.8) / 7, 0, 1) * level : 0, 0.7 + clamp(speed / 14, 0, 0.6), pan, cut);

    // le vent se devine dès 7 m/s et domine en l'air
    const rush = clamp((speed - 5) / 15, 0, 1.3);
    this.wind.set(local ? rush * rush * (b.airTicks > 10 ? 1.25 : 0.8) : 0, 0.75 + rush * 0.7, 0, 700 + rush * 5200);
  }

  dispose(): void {
    for (const v of [...this.rolls.values(), this.squeal, this.gravel, this.scrape, this.wind]) v.dispose();
  }
}

/** Vitesse d'un point suivi d'une vue à l'autre. La vue peut se répéter (écran à 144 Hz) ou sauter (réseau). */
class Tracker {
  private x = 0;
  private y = 0;
  private a = 0;
  private known = false;
  vx = 0;
  vy = 0;
  va = 0;
  /** vrai si le point vient de se téléporter */
  jumped = false;
  /** après un saut dans le temps, la différence avec l'ancienne position ne veut plus rien dire */
  forget(): void {
    this.known = false;
  }
  update(p: Pose, dt: number): void {
    const dx = p.x - this.x;
    const dy = p.y - this.y;
    this.jumped = !this.known || dt <= 0 || Math.hypot(dx, dy) > 1.6;
    if (this.jumped) this.vx = this.vy = this.va = 0;
    else {
      this.vx = dx / dt;
      this.vy = dy / dt;
      this.va = Math.atan2(Math.sin(p.a - this.a), Math.cos(p.a - this.a)) / dt;
    }
    this.x = p.x;
    this.y = p.y;
    this.a = p.a;
    this.known = true;
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vy);
  }
}

interface MechVoice {
  def: MechDef;
  track: Tracker[];
  loops: LoopVoice[];
  /** mouvement lissé 0..1, puis mémoire libre selon le mécanisme */
  move: number;
  moving: boolean;
  value: number;
  rested: number;
}

const HAZARD_LOOP: Record<'fire' | 'steam' | 'metal' | 'electric', LoopId> = { fire: 'fire', steam: 'steam', metal: 'molten', electric: 'arc' };
const HAZARD_ONSET: Record<'fire' | 'steam' | 'metal' | 'electric', ShotId> = { fire: 'ignite', steam: 'puff', metal: 'ignite', electric: 'zap' };

/** Boucles nécessaires à un mécanisme, à préparer pendant le chargement. */
export function mechLoops(m: MechDef): LoopId[] {
  switch (m.kind) {
    case 'mover':
      return ['winch'];
    case 'rotor':
      return ['hydro'];
    case 'seesaw':
    case 'bridge':
      return ['creak'];
    case 'balance':
      return ['creak', 'chain'];
    case 'pendulum':
      return ['wind', 'chain'];
    case 'dyno':
      return ['dyno', 'rollers'];
    case 'hazard':
      return [HAZARD_LOOP[m.look]];
    case 'plate':
      return [];
  }
}

/** Machines du niveau : chacune ronronne tant qu'elle bouge, selon sa distance. */
export class MechLayer {
  private readonly voices: MechVoice[];
  constructor(
    private readonly mix: Mixer,
    level: LevelDef,
  ) {
    this.voices = level.mechs.map((def) => ({
      def,
      track: [new Tracker(), new Tracker()],
      loops: mechLoops(def).map((id) => new LoopVoice(mix, id, mix.sfx)),
      move: 0,
      moving: false,
      value: 0,
      rested: 0,
    }));
  }

  /** dt = temps écoulé dans la simulation : 0 si la vue n'a pas changé, négatif si elle a sauté */
  update(v: WorldView, ear: Ear, dt: number): void {
    if (dt < 0) for (const m of this.voices) for (const t of m.track) t.forget();
    if (dt <= 0) return;
    this.voices.forEach((m, i) => {
      const s = v.mechs[i];
      if (!s) return;
      const { def, loops } = m;
      const smooth = (target: number, up = 0.08, down = 0.18) =>
        (m.move += (target - m.move) * (1 - Math.exp(-dt / (target > m.move ? up : down))));
      switch (def.kind) {
        case 'mover':
        case 'rotor': {
          m.track[0].update(s.pose, dt);
          const r = def.kind === 'mover' ? m.track[0].speed / Math.max(0.3, def.speed * 1.5) : Math.abs(m.track[0].va) / Math.max(0.1, def.speed * 1.5);
          const at = ear.place(s.pose.x, s.pose.y, 8);
          const x = smooth(clamp(r, 0, 1));
          loops[0].set(Math.sqrt(x) * at.gain, 0.72 + 0.4 * x, at.pan, at.cutoff);
          this.edges(m, x, at);
          break;
        }
        case 'seesaw': {
          m.track[0].update(s.pose, dt);
          const at = ear.place(s.pose.x, s.pose.y, 7);
          const x = smooth(clamp(Math.abs(m.track[0].va) / 0.7, 0, 1), 0.04, 0.1);
          loops[0].set(x > 0.06 ? x * at.gain : 0, 0.7 + x * 0.6, at.pan, at.cutoff);
          break;
        }
        case 'balance': {
          m.track[0].update(s.pose, dt);
          const p = s.pose2 && ear.distance(s.pose2.x, s.pose2.y) < ear.distance(s.pose.x, s.pose.y) ? s.pose2 : s.pose;
          const at = ear.place(p.x, p.y, 8);
          const x = smooth(clamp(Math.abs(m.track[0].vy) / 1.6, 0, 1), 0.05, 0.12);
          loops[0].set(x > 0.05 ? x * at.gain * 0.7 : 0, 1.1 + x * 0.5, at.pan, at.cutoff);
          loops[1].set(x > 0.05 ? x * at.gain : 0, 0.6 + x * 0.9, at.pan, at.cutoff);
          break;
        }
        case 'bridge': {
          const links = s.links;
          if (!links?.length) break;
          const k = links[Math.floor(links.length / 2)];
          const e = links[Math.floor(links.length / 4)];
          m.track[0].update(k, dt);
          m.track[1].update(e, dt);
          const near = links.reduce((a, b) => (ear.distance(a.x, a.y) < ear.distance(b.x, b.y) ? a : b));
          const at = ear.place(near.x, near.y, 6);
          const x = smooth(clamp((m.track[0].speed + m.track[1].speed - 0.25) / 3, 0, 1), 0.03, 0.12);
          loops[0].set(x * at.gain * 0.8, 1.25 + x * 0.5, at.pan, at.cutoff);
          break;
        }
        case 'pendulum': {
          m.track[0].update(s.pose, dt);
          const at = ear.place(s.pose.x, s.pose.y, 8);
          const x = clamp(m.track[0].speed / 12, 0, 1.2);
          // la masse fend l'air : grave et proportionnel à la vitesse, donc un « vouf » à chaque passage
          loops[0].set(x * x * at.gain * 2.2, 0.35 + x * 0.35, at.pan, Math.min(at.cutoff, 500 + x * 900));
          loops[1].set((1 - Math.min(1, x)) * 0.18 * at.gain, 0.5, at.pan, at.cutoff);
          break;
        }
        case 'dyno': {
          m.track[0].update({ x: s.pose.x, y: s.pose.y, a: s.pose2?.a ?? 0 }, dt);
          const at = ear.place(def.x, def.y, 9);
          const spin = smooth(clamp(Math.abs(m.track[0].va) / 34, 0, 1.2), 0.06, 0.2);
          loops[0].set(s.value > 0.01 ? (0.25 + 0.75 * s.value) * at.gain : 0, 0.5 * Math.pow(6.5, s.value), at.pan, at.cutoff);
          loops[1].set(spin * at.gain, 0.4 + spin * 1.3, at.pan, at.cutoff);
          if (s.value >= 0.995 && m.value < 0.995) this.mix.play('plate.on', { gain: at.gain, pan: at.pan, rate: 1.12 });
          m.value = s.value;
          break;
        }
        case 'hazard': {
          const cx = clamp(ear.x, def.x, def.x + def.w);
          const cy = clamp(ear.y, def.y, def.y + def.h);
          const at = ear.place(cx, cy, 6);
          if (s.value > 0.05 && m.value <= 0.05) this.mix.play(HAZARD_ONSET[def.look], { gain: at.gain, pan: at.pan, cutoff: at.cutoff });
          loops[0].set(s.value * at.gain, 0.9 + 0.2 * s.value, at.pan, at.cutoff);
          m.value = s.value;
          break;
        }
        case 'plate':
          break;
      }
    });
  }

  /** Les va-et-vient permanents n'émettent pas d'événement : on déduit départ et arrêt du mouvement. */
  private edges(m: MechVoice, x: number, at: Place): void {
    if (m.def.kind !== 'mover' && m.def.kind !== 'rotor') return;
    if (!m.moving && x > 0.15) m.moving = true;
    else if (m.moving && x < 0.05) {
      m.moving = false;
      if (m.def.drive.type === 'cycle') this.mix.play('mech.stop', { gain: at.gain * 0.45, pan: at.pan, cutoff: at.cutoff });
    }
  }

  dispose(): void {
    for (const m of this.voices) for (const l of m.loops) l.dispose();
  }
}

const PROP_SHOT: Record<PropDef['kind'], ShotId> = {
  crate: 'prop.crate', block: 'prop.block', barrel: 'prop.barrel', cart: 'prop.cart', ball: 'prop.block', plank: 'prop.plank',
};

/** Objets poussés : on déduit les chocs d'une variation brusque de vitesse, et on fait racler les lourds. */
export class PropLayer {
  private readonly items: { def: PropDef; track: Tracker; vx: number; vy: number; wait: number }[];
  private readonly drag: LoopVoice;
  private grind = 0;
  private readonly rng = new Rng(3);

  constructor(
    private readonly mix: Mixer,
    level: LevelDef,
  ) {
    this.items = level.props.map((def) => ({ def, track: new Tracker(), vx: 0, vy: 0, wait: 0.5 }));
    this.drag = new LoopVoice(mix, 'scrape', mix.sfx, [{ type: 'lowpass', f: 1400, q: 0.6 }]);
  }

  /** Choc annoncé par la simulation : il remplace la déduction pour cet objet. */
  impact(id: string | undefined, value: number, at: Place): boolean {
    const it = this.items.find((p) => p.def.id === id);
    if (!it) return false;
    it.wait = 0.15;
    this.hit(it.def, value, at);
    return true;
  }

  private hit(def: PropDef, dv: number, at: Place): void {
    const force = clamp((dv - 1) / 6, 0.12, 1);
    this.mix.play(PROP_SHOT[def.kind], {
      gain: at.gain * Math.sqrt(force),
      pan: at.pan,
      cutoff: at.cutoff,
      // un petit objet sonne plus haut qu'un gros
      rate: clamp(Math.pow(60 / Math.max(5, def.mass), 0.12), 0.8, 1.4) * this.rng.range(0.94, 1.06),
    });
  }

  update(v: WorldView, ear: Ear, dt: number): void {
    if (dt < 0) for (const it of this.items) it.track.forget();
    if (dt <= 0) return;
    let loudest = 0;
    let where: Place | null = null;
    this.items.forEach((it, i) => {
      const p = v.props[i];
      if (!p) return;
      it.track.update(p, dt);
      it.wait -= dt;
      const { vx, vy } = it.track;
      if (it.track.jumped) it.wait = 0.3;
      else {
        const dv = Math.hypot(vx - it.vx, vy - it.vy);
        const near = ear.distance(p.x, p.y) < 40;
        if (near && it.wait <= 0 && dv > 1.7) {
          it.wait = 0.13;
          this.hit(it.def, dv, ear.place(p.x, p.y, 9));
        }
        const slide = Math.abs(vx);
        if (near && it.def.kind !== 'barrel' && it.def.kind !== 'ball' && slide > 0.12 && Math.abs(vy) < 0.8) {
          const at = ear.place(p.x, p.y, 8);
          const g = clamp(slide / 1.4, 0, 1) * clamp(it.def.mass / 140, 0.15, 1.2) * at.gain;
          if (g > loudest) {
            loudest = g;
            where = at;
          }
        }
      }
      it.vx = vx;
      it.vy = vy;
    });
    this.grind += (loudest - this.grind) * (1 - Math.exp(-dt / 0.07));
    const at = where as Place | null;
    this.drag.set(this.grind * 1.8, 0.42 + this.grind * 0.2, at?.pan ?? 0, at?.cutoff ?? 4000);
  }

  dispose(): void {
    this.drag.dispose();
  }
}

/** Ambiance du lieu et météo : des nappes, plus des événements lointains à intervalles irréguliers. */
export class AmbienceLayer {
  private readonly beds: { voice: LoopVoice; gain: number; pan: number }[] = [];
  private readonly calls: { id: ShotId; every: [number, number]; gain: number; next: number }[] = [];
  private readonly rng = new Rng((Date.now() % 9973) + 1);
  private readonly storm: boolean;
  private nextThunder = 5;
  private fade = 0;

  constructor(
    private readonly mix: Mixer,
    level: Pick<LevelDef, 'world' | 'weather'>,
  ) {
    const bed = (id: LoopId, gain: number, pan = 0) => this.beds.push({ voice: new LoopVoice(mix, id, mix.ambience), gain, pan });
    const call = (id: ShotId, a: number, b: number, gain = 1) => this.calls.push({ id, every: [a, b], gain, next: this.rng.range(a * 0.4, b * 0.7) });
    const { world, weather } = level;
    if (world === 'docks') {
      bed('sea', 0.75);
      call('gull', 7, 19);
      call('shiphorn', 26, 55, weather === 'fog' ? 1.6 : 1);
      call('clank', 14, 34, 0.7);
    } else if (world === 'foundry') {
      bed('furnace', 0.8);
      call('forge', 6, 16);
      call('puff', 9, 24, 0.22);
    } else {
      bed('gust', 0.8);
      call('clank', 6, 17);
    }
    if (weather === 'rain' || weather === 'storm') {
      const g = weather === 'storm' ? 0.75 : 0.5;
      bed('rain.l', g, -0.7);
      bed('rain.r', g, 0.7);
    }
    if (weather === 'storm' && world !== 'skyline') bed('gust', 0.6);
    if (weather === 'embers') bed('fire', 0.14);
    this.storm = weather === 'storm';
  }

  static loops(level: Pick<LevelDef, 'world' | 'weather'>): LoopId[] {
    const base: LoopId[] = [level.world === 'docks' ? 'sea' : level.world === 'foundry' ? 'furnace' : 'gust'];
    if (level.weather === 'rain' || level.weather === 'storm') base.push('rain.l', 'rain.r', 'gust');
    if (level.weather === 'embers') base.push('fire');
    return base;
  }

  thunder(near = this.rng.next()): void {
    this.nextThunder = this.rng.range(9, 24);
    this.mix.play('thunder', { gain: 0.45 + near * 0.55, variant: near > 0.35 ? (near > 0.7 ? 0 : 1) : 2, pan: this.rng.range(-0.5, 0.5), rate: this.rng.range(0.85, 1.1), send: 0.3 });
  }

  update(dt: number): void {
    this.fade = Math.min(1, this.fade + dt / 1.5);
    for (const b of this.beds) b.voice.set(b.gain * this.fade, 1, b.pan);
    for (const c of this.calls) {
      c.next -= dt;
      if (c.next > 0) continue;
      c.next = this.rng.range(...c.every);
      this.mix.play(c.id, { gain: c.gain * this.rng.range(0.55, 1), pan: this.rng.range(-0.8, 0.8), rate: this.rng.range(0.92, 1.08), send: 0.1 });
    }
    if (this.storm && (this.nextThunder -= dt) <= 0) this.thunder();
  }

  dispose(): void {
    for (const b of this.beds) b.voice.dispose();
  }
}

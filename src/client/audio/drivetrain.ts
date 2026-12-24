import { GEO } from '@shared/bikes';
import type { BikeView } from '@shared/types';
import type { EngineProfile, GearboxSpec } from './profiles';

const approach = (v: number, target: number, tau: number, dt: number): number => target + (v - target) * Math.exp(-dt / tau);

/**
 * Le régime entendu. La simulation n'a ni boîte ni embrayage : elle ne connaît que la rotation de la
 * roue arrière. On les reconstitue ici, uniquement pour l'oreille.
 */
export class Drivetrain {
  rpm: number;
  load = 0;
  /** 1 = allumage, 0 = moteur calé */
  run = 1;
  gear = 0;
  /** vrai pendant l'image où un rapport vient de passer */
  shifted: -1 | 0 | 1 = 0;
  /** vrai pendant l'image où le moteur redémarre */
  started = false;
  private shiftT = 0;
  private sinceShift = 9;
  private blip = 0;
  private stalled = false;

  constructor(
    private readonly engine: EngineProfile,
    private readonly box: GearboxSpec,
  ) {
    this.rpm = engine.idle;
  }

  /** Coup de gaz bref (réapparition, garage). */
  rev(seconds = 0.32): void {
    this.blip = Math.max(this.blip, seconds);
  }

  update(b: BikeView, countdown: boolean, dt: number): void {
    const { idle, limit } = this.engine;
    const { gears, launch, up, down, shift } = this.box;
    this.shifted = 0;
    this.started = false;
    this.sinceShift += dt;

    if (b.status === 'crashed') {
      // moto couchée : l'allumage coupe, le moteur s'étouffe en une demi-seconde
      this.stalled = true;
      this.gear = 0;
      this.shiftT = 0;
      this.blip = 0;
      this.run = b.crashT > 9 ? 0 : 1;
      this.load = approach(this.load, 0, 0.03, dt);
      this.rpm = approach(this.rpm, this.run ? idle : 0, this.run ? 0.2 : 0.32, dt);
      return;
    }
    if (this.stalled) {
      this.stalled = false;
      this.started = true;
      this.run = 1;
      this.rpm = Math.max(this.rpm, idle * 0.6);
      this.rev(0.3);
    }

    const wheel = Math.abs(b.rearSpin) * GEO.rearR;
    const grounded = b.rearGround !== null || b.airTicks < 5;
    let throttle = b.throttle;
    if (this.blip > 0) {
      this.blip -= dt;
      throttle = Math.max(throttle, 0.75);
    }

    const top = gears.length - 1;
    const locked = (limit * wheel) / gears[this.gear];
    if (countdown || !grounded || this.blip > 0) {
      // rien à entraîner : le régime suit la poignée et file au rupteur
      const free = idle + (limit * 1.015 - idle) * Math.pow(throttle, 0.8);
      const target = countdown ? free : Math.max(free, Math.min(locked, limit) * 0.75);
      this.rpm = approach(this.rpm, target, target > this.rpm ? up * 1.7 : down, dt);
      this.load = approach(this.load, throttle, 0.03, dt);
      this.shiftT = 0;
      if (countdown) this.gear = 0;
      return;
    }

    if (this.shiftT > 0) {
      this.shiftT -= dt;
    } else {
      const upAt = limit * (0.62 + 0.32 * throttle);
      const downAt = limit * (0.28 + 0.2 * throttle);
      if (throttle > 0.2 && locked > upAt && this.gear < top && this.sinceShift > 0.34) this.change(1, shift);
      else if (locked < downAt && this.gear > 0 && this.sinceShift > 0.22) this.change(-1, shift * 0.6);
    }

    const now = (limit * wheel) / gears[this.gear];
    // embrayage qui patine : au démarrage le moteur tourne plus vite que la roue
    const slipping = this.gear === 0 ? idle + throttle * (limit * launch - idle) : idle;
    const target = Math.min(Math.max(now, slipping), limit * 1.02);
    this.rpm = approach(this.rpm, target, target > this.rpm ? up * 0.6 : down * 0.3, dt);
    this.load = approach(this.load, this.shiftT > 0 ? 0 : throttle, 0.022, dt);
  }

  private change(dir: 1 | -1, seconds: number): void {
    this.gear += dir;
    this.shiftT = seconds;
    this.sinceShift = 0;
    this.shifted = dir;
  }
}

import type { BikeView, SimEvent, Skin, WorldView } from '@shared/types';
import type { Stage } from './actors';
import type { Director } from './camera';
import type { Gates } from './gates';
import { DANGER_HOT, mixHex, PLAYER_COLORS, SIGNAL_HOT } from './theme';

/** Ce que projette un pneu selon le sol : couleur, et nature (poussière, gerbe, étincelles, copeaux). */
const GRIT: Record<Skin, { c: number; dust: number; kind: 'dust' | 'spray' | 'spark' | 'chip' }> = {
  concrete: { c: 0xa9a59b, dust: 0.8, kind: 'dust' },
  asphalt: { c: 0x8c8c8c, dust: 0.45, kind: 'dust' },
  brick: { c: 0xa8674f, dust: 0.9, kind: 'dust' },
  dirt: { c: 0x8a6a48, dust: 2, kind: 'chip' },
  slag: { c: 0x5b514c, dust: 1.5, kind: 'chip' },
  steel: { c: 0xffc070, dust: 0.25, kind: 'spark' },
  grate: { c: 0xffc070, dust: 0.25, kind: 'spark' },
  beam: { c: 0xffc070, dust: 0.25, kind: 'spark' },
  container: { c: 0xffc070, dust: 0.3, kind: 'spark' },
  scaffold: { c: 0xb09a7c, dust: 0.8, kind: 'chip' },
  pipe: { c: 0xffc070, dust: 0.2, kind: 'spark' },
  wood: { c: 0xb0906a, dust: 0.8, kind: 'chip' },
  pallet: { c: 0xb0906a, dust: 0.8, kind: 'chip' },
  spool: { c: 0xb0906a, dust: 0.7, kind: 'chip' },
  tire: { c: 0x4a4a4c, dust: 0.5, kind: 'dust' },
  wet: { c: 0xb8cdd8, dust: 1.6, kind: 'spray' },
  hazard: { c: 0xffc070, dust: 0.3, kind: 'spark' },
};
const METAL = new Set<Skin>(['steel', 'grate', 'beam', 'container', 'pipe', 'hazard']);
const rnd = (a: number) => (Math.random() - 0.5) * 2 * a;

/** Particules nées des motos, des évènements de la simulation et de la météo. */
export class Effects {
  private readonly acc = [0, 0, 0, 0];
  private readonly puff = [0, 0];
  private rainAcc = 0;
  private bolt = 3;
  /** éclair en cours, 0..1 */
  flash = 0;

  bike(s: Stage, b: BikeView, i: number, pipe: { x: number; y: number; a: number }): void {
    const dt = s.dt;
    if (b.chassis.x < s.x0 - 3 || b.chassis.x > s.x1 + 3) return;
    const rain = s.level.weather === 'rain' || s.level.weather === 'storm';
    const wheel = (g: Skin | null, x: number, y: number, amount: number, dir: number, slot: number) => {
      if (!g || amount < 0.08) return;
      const m = GRIT[g];
      const wet = rain && g !== 'grate';
      const kind = wet && m.kind !== 'spark' ? 'spray' : m.kind;
      this.acc[slot] += amount * dt * 34;
      while (this.acc[slot] >= 1) {
        this.acc[slot]--;
        const px = x + rnd(0.1);
        const py = y - 0.31;
        if (kind === 'spray' || wet) {
          s.dust.emit({ x: px, y: py, z: rnd(0.2), vx: dir * (1.5 + Math.random() * 4) + b.vx * 0.25, vy: 1.2 + Math.random() * 3 * Math.min(1.4, amount), life: 0.42 + Math.random() * 0.25, size: 0.03, cell: 'drop', color: 0xcfe0ea, alpha: 0.5, gravity: 12, stretch: 0.13 });
          if (Math.random() < 0.3) s.dust.emit({ x: px, y: py + 0.08, vx: dir * 1.4 + b.vx * 0.35, vy: 0.5, life: 0.6, size: 0.14, grow: 0.7, cell: 'puff', color: 0xc4d4de, alpha: 0.13, drag: 2 });
        } else {
          const grey = mixHex(m.c, s.theme.dust, 0.4);
          s.dust.emit({ x: px, y: py + 0.05, z: rnd(0.3), vx: dir * (0.6 + Math.random() * 1.8) + b.vx * 0.3, vy: 0.25 + Math.random() * 0.8, life: 0.55 + Math.random() * 0.5, size: 0.09 + Math.random() * 0.08, grow: 0.62, cell: Math.random() < 0.5 ? 'puff' : 'puff2', color: grey, alpha: 0.2 * Math.min(1.5, m.dust), drag: 2.2, spin: rnd(1.4) });
        }
        if (kind === 'chip' && Math.random() < 0.75) s.dust.emit({ x: px, y: py, vx: dir * (2 + Math.random() * 5) + b.vx * 0.2, vy: 1.5 + Math.random() * 3.4, life: 0.5 + Math.random() * 0.4, size: 0.018 + Math.random() * 0.025, cell: 'shard', color: m.c, gravity: 15, spin: rnd(20), bounce: 0.25 });
        if (kind === 'spark' && amount > 0.5 && Math.random() < 0.5) this.sparks(s, px, py, dir * 4, 2.4, 1, 0.3);
      }
    };
    const slip = Math.abs(b.slip);
    const roll = Math.min(0.28, Math.abs(b.speed) * 0.014);
    const back = b.slip > 0.6 ? -1 : b.slip < -0.6 ? 1 : -Math.sign(b.speed || 1);
    if (b.status !== 'crashed' || b.crashT < 40) {
      wheel(b.rearGround, b.rear.x, b.rear.y, Math.min(2.2, slip * 0.24) + roll, back, i * 2);
      wheel(b.frontGround, b.front.x, b.front.y, (b.brake > 0.5 ? Math.min(1, Math.abs(b.speed) * 0.09) : 0) + roll * 0.7, Math.sign(b.speed || 1) * -0.7, i * 2 + 1);
      // fumée de gomme : seulement quand le pneu ripe vraiment sur un sol dur
      if (slip > 3.4 && b.rearGround && GRIT[b.rearGround].kind !== 'chip' && !rain && Math.random() < dt * Math.min(46, slip * 5))
        s.dust.emit({ x: b.rear.x + rnd(0.1), y: b.rear.y - 0.26, z: rnd(0.3), vx: back * (0.8 + Math.random()), vy: 0.5 + Math.random() * 0.6, life: 1 + Math.random() * 0.8, size: 0.16, grow: 0.85, cell: Math.random() < 0.5 ? 'puff' : 'puff2', color: 0xd6d8da, alpha: 0.22, drag: 1.5, spin: rnd(1) });
    }
    // châssis qui racle le métal
    const c = Math.cos(b.chassis.a);
    const n = Math.sin(b.chassis.a);
    const bx = b.chassis.x + n * 0.26;
    const by = b.chassis.y - c * 0.26;
    const v = Math.hypot(b.vx, b.vy);
    const g = b.rearGround ?? b.frontGround;
    if (v > 1.6 && ((g && METAL.has(g)) || b.status === 'crashed')) {
      const top = s.ground.below(bx, by + 0.5);
      if (by - top < 0.05 && Math.random() < dt * v * 9) this.sparks(s, bx, Math.max(by, top) + 0.02, -b.vx * 0.35, 2.4, 2, 0.45);
    }
    // échappement : bouffée régulière au ralenti, plus dense gaz ouverts
    if (b.status === 'riding') {
      this.puff[i] += dt * (3.5 + b.throttle * 20);
      if (this.puff[i] >= 1) {
        this.puff[i] = 0;
        const out = 1 + b.throttle * 2.2;
        s.dust.emit({ x: pipe.x, y: pipe.y, z: -0.1, vx: b.vx * 0.55 + Math.cos(pipe.a) * out, vy: b.vy * 0.4 + Math.sin(pipe.a) * out + 0.2, life: 0.5 + b.throttle * 0.3, size: 0.045 + b.throttle * 0.035, grow: 0.5, cell: 'puff', color: b.throttle > 0.6 ? 0x8b8d90 : 0xb7bcc0, alpha: 0.17 + b.throttle * 0.1, drag: 2.4, spin: rnd(2) });
      }
    }
  }
  sparks(s: Stage, x: number, y: number, vx: number, vy: number, n: number, life: number): void {
    for (let k = 0; k < n; k++) s.front.emit({ x, y, z: rnd(0.2), vx: vx * (0.5 + Math.random()) + rnd(1.6), vy: Math.random() * vy + 0.4, life: life * (0.6 + Math.random() * 0.8), size: 0.016 + Math.random() * 0.012, cell: 'streak', color: Math.random() < 0.3 ? 0xfff0c0 : 0xffae4a, add: 1, gravity: 13, stretch: 0.13, bounce: 0.4 });
  }
  private ringPuff(s: Stage, x: number, y: number, k: number, color: number, alpha: number): void {
    const n = Math.round(4 + k * 9);
    for (let i = 0; i < n; i++) {
      const d = i % 2 ? 1 : -1;
      s.dust.emit({ x: x + d * (0.3 + Math.random() * 0.7), y: y + 0.05, z: rnd(0.4), vx: d * (1 + Math.random() * 3.4 * k), vy: 0.3 + Math.random() * 1.1 * k, life: 0.6 + Math.random() * 0.6, size: 0.12 + 0.12 * k * Math.random(), grow: 0.9, cell: Math.random() < 0.5 ? 'puff' : 'puff2', color, alpha, drag: 2.6, spin: rnd(1.4) });
    }
  }

  events(list: readonly SimEvent[], s: Stage, cam: Director, gates: Gates | null, cur: WorldView, followed: readonly number[]): void {
    for (const e of list) {
      const b = e.player === undefined ? undefined : cur.bikes[e.player];
      // ne secouer que l'écran de ceux qu'on regarde
      const mine = e.player === undefined || followed.includes(e.player);
      switch (e.type) {
        case 'land': {
          const v = e.value ?? 0;
          if (v < 1.6) break;
          const k = Math.min(1, v / 11);
          const g = b?.rearGround ?? b?.frontGround ?? 'concrete';
          const rain = s.level.weather === 'rain' || s.level.weather === 'storm';
          const m = GRIT[g];
          this.ringPuff(s, e.x, e.y - 0.05, k, rain ? 0xc4d4de : mixHex(m.kind === 'spark' ? s.theme.dust : m.c, s.theme.dust, 0.4), 0.16 + 0.16 * k);
          if (m.kind === 'spark' && v > 4) this.sparks(s, e.x, e.y, 0, 3.6, Math.round(5 + k * 12), 0.5);
          if (m.kind === 'chip' || rain) for (let i = 0; i < k * 14; i++) s.dust.emit({ x: e.x + rnd(0.8), y: e.y, vx: rnd(4), vy: 1.5 + Math.random() * 4 * k, life: 0.6, size: 0.025 + Math.random() * 0.02, cell: rain ? 'drop' : 'shard', color: rain ? 0xcfe0ea : m.c, alpha: rain ? 0.55 : 1, gravity: 14, spin: rnd(14), stretch: rain ? 0.12 : 0, bounce: rain ? undefined : 0.3 });
          if (mine) {
            cam.thump(0.05 + 0.24 * k);
            if (v > 6) cam.shake(0.1 + 0.3 * k);
          }
          break;
        }
        case 'crash': {
          const look = PLAYER_COLORS[(e.player ?? 0) % 2];
          const k = Math.min(1, (e.value ?? 6) / 14);
          for (let i = 0; i < 16; i++) s.front.emit({ x: e.x + rnd(0.4), y: e.y + rnd(0.4) - 0.4, z: rnd(0.3), vx: (b?.vx ?? 0) * 0.4 + rnd(5), vy: 2 + Math.random() * 6, life: 1.1 + Math.random() * 0.9, size: 0.04 + Math.random() * 0.06, cell: 'shard', color: i % 3 ? look : 0x9aa4a8, gravity: 14, spin: rnd(24), bounce: 0.42 });
          this.sparks(s, e.x, e.y - 0.4, (b?.vx ?? 0) * 0.5, 6, 18, 0.7);
          this.ringPuff(s, e.x, e.y - 0.9, 0.7, s.theme.dust, 0.24);
          if (e.y < s.level.killY + 2.5 && s.level.world !== 'skyline') {
            // chute au fond : gerbe d'eau, ou d'acier en fusion
            const lava = s.level.world === 'foundry';
            for (let i = 0; i < 34; i++) s.front.emit({ x: e.x + rnd(0.8), y: s.level.killY + 0.3, z: rnd(0.6), vx: rnd(3.4), vy: 4 + Math.random() * 8, life: 0.9 + Math.random() * 0.5, size: 0.06 + Math.random() * 0.05, cell: 'drop', color: lava ? 0xffa030 : 0xc8dce6, add: lava ? 1 : 0, alpha: lava ? 1 : 0.6, gravity: 13, stretch: 0.08 });
          }
          if (mine) cam.shake(0.45 + 0.35 * k);
          break;
        }
        case 'respawn':
          for (let i = 0; i < 18; i++) {
            const a = (i / 18) * Math.PI * 2;
            s.front.emit({ x: e.x + Math.cos(a) * 0.9, y: e.y + 0.7 + Math.sin(a) * 0.8, vx: -Math.cos(a) * 1.4, vy: -Math.sin(a) * 1.2 + 0.4, life: 0.5, size: 0.05, cell: 'glow', color: PLAYER_COLORS[(e.player ?? 0) % 2], add: 1, drag: 1.5 });
          }
          break;
        case 'checkpoint': {
          const g = gates?.checkpoints[e.value ?? -1];
          g?.flash();
          const team = e.id === 'team' || cur.bikes.length === 1;
          const color = team ? SIGNAL_HOT : PLAYER_COLORS[(e.player ?? 0) % 2];
          for (let i = 0; i < (team ? 34 : 14); i++) s.front.emit({ x: e.x + rnd(0.5), y: e.y + 3.4 + rnd(0.3), z: rnd(0.5), vx: rnd(3.6), vy: 0.6 + Math.random() * 4, life: 0.8 + Math.random() * 0.5, size: 0.035, cell: 'streak', color, add: 1, gravity: 8, stretch: 0.09, bounce: 0.35 });
          break;
        }
        case 'finish':
          gates?.finish.confetti(s);
          break;
        case 'impact': {
          const v = e.value ?? 0;
          if (v < 2) break;
          this.ringPuff(s, e.x, e.y, Math.min(1, v / 9), s.theme.dust, 0.2);
          cam.shake(Math.min(0.35, v * 0.03));
          break;
        }
        case 'bump':
          this.sparks(s, e.x, e.y, 0, 2.6, Math.min(12, 4 + Math.round((e.value ?? 0) * 1.5)), 0.4);
          if ((e.value ?? 0) > 5) cam.shake(0.22);
          break;
        case 'plateOn':
          for (let i = 0; i < 12; i++) s.front.emit({ x: e.x + rnd(0.8), y: e.y + 0.1, z: rnd(0.5), vx: rnd(1.4), vy: 1.4 + Math.random() * 2, life: 0.6, size: 0.04, cell: 'glow', color: SIGNAL_HOT, add: 1, drag: 2 });
          break;
        case 'moveStop':
          this.ringPuff(s, e.x, e.y - 0.1, 0.25, s.theme.dust, 0.16);
          break;
        case 'flip':
          for (let i = 0; i < 20; i++) s.front.emit({ x: e.x + rnd(0.6), y: e.y + 0.6, vx: rnd(3), vy: 2 + Math.random() * 3.4, life: 0.8, size: 0.13, cell: 'star', color: PLAYER_COLORS[(e.player ?? 0) % 2], add: 1, gravity: 7, spin: rnd(6) });
          break;
        default:
      }
    }
  }

  /** pluie au sol, braises, éclairs ; le rideau de pluie lui-même est dessiné par vue (Overlay) */
  weather(s: Stage, cam: Director): void {
    const w = s.level.weather ?? 'clear';
    const dt = s.dt;
    const W = s.x1 - s.x0;
    this.flash = Math.max(0, this.flash - dt * 3.4);
    if (w === 'rain' || w === 'storm') {
      this.rainAcc += dt * W * (w === 'storm' ? 3 : 2.1);
      while (this.rainAcc >= 1) {
        this.rainAcc--;
        const x = s.x0 + Math.random() * W;
        const y = s.ground.below(x, s.y1);
        if (y < s.y0) continue;
        const z = rnd(1) * 0.9 + 0.25;
        s.dust.emit({ x, y: y + 0.03, z, vx: 0, vy: 0, life: 0.2, size: 0.02, grow: 0.34, cell: 'ring', color: 0xcfe2ee, alpha: 0.34 });
        if (Math.random() < 0.6) s.dust.emit({ x, y: y + 0.03, z, vx: rnd(0.7), vy: 1 + Math.random(), life: 0.24, size: 0.014, cell: 'drop', color: 0xd8e6f0, alpha: 0.55, gravity: 11, stretch: 0.1 });
      }
    }
    if (w === 'storm') {
      this.bolt -= dt;
      if (this.bolt < 0) {
        this.bolt = 5 + Math.random() * 9;
        if (s.flashes) {
          this.flash = 1;
          cam.shake(0.12);
        }
      }
    }
    if (w === 'embers' || s.level.world === 'foundry') {
      const rate = w === 'embers' ? 0.75 : 0.2;
      this.rainAcc += dt * W * rate;
      while (this.rainAcc >= 1) {
        this.rainAcc--;
        s.front.emit({ x: s.x0 + Math.random() * W, y: s.y0 + Math.random() * (s.y1 - s.y0) * 0.6, z: Math.random() * 2.4 - 1.2, vx: rnd(0.7) + 0.3, vy: 0.5 + Math.random() * 1.3, life: 2.4 + Math.random() * 2, size: 0.016 + Math.random() * 0.022, cell: 'glow', color: Math.random() < 0.4 ? 0xffc060 : DANGER_HOT, add: 1, alpha: 0.95, spin: 1 });
      }
    }
  }
}

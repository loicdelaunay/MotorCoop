import { describe, expect, it } from 'vitest';
import { GRAVITY } from '../../../shared/sim/sim';
import type { SolidDef } from '../../../shared/types';
import { Director, dropAhead, type Subject, type View } from '../world/camera';
import { Ground } from '../world/ground';

const DT = 1 / 60;
const BOUNDS = { x0: -200, x1: 400, y0: -40, y1: 60 };
const SCREENS = [
  [1600, 900],
  [844, 390],
] as const;

const slab = (x0: number, x1: number, top: number, low = -30): SolidDef => ({ skin: 'concrete', pts: [x0, low, x1, low, x1, top, x0, top] });
const still = (x: number, y: number): Subject => ({ x, y, vx: 0, vy: 0, up: 0 });
const sees = (v: View, x: number, y: number, margin: number): boolean => Math.abs(x - v.x) < v.sw / v.ppm / 2 - margin && Math.abs(y - v.y) < v.sh / v.ppm / 2 - margin;
const shown = (d: Director, x: number, y: number, margin = 0): boolean => d.views.slice(0, d.count).some((v) => sees(v, x, y, margin));

describe.each(SCREENS)('caméra en %i × %i', (W, H) => {
  it('un pilote part, l’autre attend : personne ne sort jamais de l’image', () => {
    const d = new Director();
    const [a, b] = [still(3, 0.6), still(0, 0.6)];
    for (let t = 0; t < 120; t++) d.update([a, b], [0, 1], 'auto', W, H, BOUNDS, DT, false);
    for (let t = 0; t < 360; t++) {
      a.vx = Math.min(18, a.vx + 11 * DT);
      a.x += a.vx * DT;
      d.update([a, b], [0, 1], 'auto', W, H, BOUNDS, DT, false);
      expect(shown(d, a.x, a.y, 0.9), `pilote lancé, image ${t}`).toBe(true);
      expect(shown(d, b.x, b.y, 0.9), `pilote resté, image ${t}`).toBe(true);
      // tant que la vue est commune, celui qui roule voit au moins un peu devant lui
      if (d.count === 1) expect(shown(d, a.x + 3, a.y), `devant le pilote, image ${t}`).toBe(true);
    }
    expect(d.split).toBeGreaterThan(0.95);
  });

  // docks-1 (4,6 m de chute) et docks-2 avec la Mule (10,5 m) : le sol n'apparaissait qu'à l'impact
  it.each([
    { from: 8.8, to: 2.7, vx: 16, vy: -1 },
    { from: 12.6, to: 1, vx: 11.6, vy: 6 },
  ])('grand saut de $from à $to m : la réception se voit au moins 0,4 s avant de toucher', ({ from, to, vx, vy }) => {
    const ground = new Ground([slab(-100, 0, from - 0.6), slab(3, 200, to)]);
    const d = new Director();
    const s = { ...still(-20, from), vx };
    for (; s.x < 0; s.x += vx * DT) d.update([s], [0], 'never', W, H, BOUNDS, DT, false);
    s.vy = vy;
    const seen: boolean[] = [];
    const landX = s.x + vx * ((vy + Math.sqrt(vy * vy + 2 * GRAVITY * (from - 0.6 - to))) / GRAVITY);
    for (let air = 1; s.y - 0.6 > to; air++) {
      s.vy -= GRAVITY * DT;
      s.x += s.vx * DT;
      s.y += s.vy * DT;
      s.up = air > 2 ? dropAhead(ground, s) : 0;
      d.update([s], [0], 'never', W, H, BOUNDS, DT, false);
      seen.push(shown(d, landX, to - 0.1));
      expect(shown(d, s.x, s.y, 0.9)).toBe(true);
    }
    expect(seen.length - 1 - seen.lastIndexOf(false)).toBeGreaterThan(0.4 * 60);
  });

  it('un petit bond au-dessus d’un gouffre ne fait pas plonger la caméra', () => {
    const ground = new Ground([slab(-100, 0, 0, -20), slab(0, 6, -14, -20), slab(6, 100, 0, -20)]);
    const d = new Director();
    const s = { ...still(-20, 0.6), vx: 7 };
    for (; s.x < 0; s.x += s.vx * DT) d.update([s], [0], 'never', W, H, BOUNDS, DT, false);
    const y = d.views[0].y;
    let low = y;
    s.vy = 7;
    for (let t = 0; t < 18; t++) {
      s.vy -= GRAVITY * DT;
      s.x += s.vx * DT;
      s.y += s.vy * DT;
      s.up = t > 1 ? dropAhead(ground, s) : 0;
      d.update([s], [0], 'never', W, H, BOUNDS, DT, false);
      low = Math.min(low, d.views[0].y);
    }
    expect(y - low).toBeLessThan(0.2);
  });

  it('une réapparition fait glisser la caméra, sans coupure', () => {
    const d = new Director();
    const s = still(60, 0.6);
    for (let t = 0; t < 120; t++) d.update([s], [0], 'never', W, H, BOUNDS, DT, false);
    s.x = 30;
    s.y = 5;
    let x = d.views[0].x;
    for (let t = 0; t < 90; t++) {
      d.update([s], [0], 'never', W, H, BOUNDS, DT, false);
      expect(Math.abs(d.views[0].x - x)).toBeLessThan(2);
      x = d.views[0].x;
    }
    expect(shown(d, s.x, s.y, 2)).toBe(true);
  });
});

describe('chute à venir', () => {
  it('annonce le sol où l’on retombe, pas celui que l’on survole', () => {
    const ground = new Ground([slab(0, 5, -8), slab(5, 60, 2)]);
    expect(dropAhead(ground, { x: 1, y: 6, vx: 15, vy: 2 })).toBeCloseTo(4, 5);
  });
  it('au-dessus du vide, regarde où l’on sera dans une demi-seconde', () => {
    const ground = new Ground([slab(0, 5, 0)]);
    expect(dropAhead(ground, { x: 20, y: 6, vx: 5, vy: -10 })).toBeCloseTo(5 + GRAVITY / 8, 5);
    expect(dropAhead(ground, { x: 20, y: 6, vx: 5, vy: 10 })).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { alignTransform, applyAll, assessFraming, eyeDistance, faceOutline, headPose, insideDistance, manualLandmarks, rayHit, spline, Steady, type Pt } from '../src/client/face/geometry';
import { buildVertices, deform, foldedTriangles, movedPoint, warpMap } from '../src/client/face/deform';
import { EYE_L, EYE_R, LIPS_INNER_LOWER, LIPS_INNER_UPPER, LIPS_MID_LOWER, LIPS_OUTER_LOWER, OPENING_TRIS, OVAL, P, SKIN_TRIS, canonicalLandmarks, mean } from '../src/client/face/topology';

/** Pose le visage de référence dans une photo : rotation, échelle, position. */
function photoOf(angle: number, scale: number, cx: number, cy: number, tweak?: (x: number, y: number, i: number) => Pt): Float32Array {
  const p = canonicalLandmarks();
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  for (let i = 0; i < p.length; i += 3) {
    let [x, y]: Pt = [p[i] - 0.5, p[i + 1] - 0.5];
    if (tweak) [x, y] = tweak(x, y, i / 3);
    p[i] = cx + (x * c - y * s) * scale;
    p[i + 1] = cy + (x * s + y * c) * scale;
    p[i + 2] *= scale;
  }
  return p;
}
const eyeMid = (p: Float32Array, ring: readonly number[]): Pt => [mean(ring.map((i) => p[i * 3])), mean(ring.map((i) => p[i * 3 + 1]))];

describe('topologie', () => {
  it('sépare 852 triangles de peau et 46 triangles d’ouverture', () => {
    expect(SKIN_TRIS.length / 3).toBe(852);
    expect(OPENING_TRIS.length / 3).toBe(46);
  });
  it('le visage de référence respecte le cadrage de FaceSet', () => {
    const p = canonicalLandmarks();
    expect((eyeMid(p, EYE_R)[1] + eyeMid(p, EYE_L)[1]) / 2).toBeCloseTo(0.42, 3);
    expect(p[P.chin * 3 + 1]).toBeCloseTo(0.93, 3);
    expect(p[P.chin * 3]).toBeCloseTo(0.5, 3);
  });
});

describe('redressement', () => {
  it.each([
    [0, 300, 640, 360],
    [0.4, 420, 500, 300],
    [-0.7, 90, 80, 900],
    [2.6, 250, 400, 400],
  ])('ramène un visage tourné de %f rad au cadrage normalisé', (angle, scale, cx, cy) => {
    const src = photoOf(angle, scale, cx, cy);
    const p = applyAll(alignTransform(src), src);
    const [r, l] = [eyeMid(p, EYE_R), eyeMid(p, EYE_L)];
    expect(r[1]).toBeCloseTo(0.42, 3);
    expect(l[1]).toBeCloseTo(0.42, 3);
    expect(l[0]).toBeGreaterThan(r[0]);
    expect(p[P.chin * 3 + 1]).toBeCloseTo(0.93, 3);
    const xs = OVAL.map((i) => p[i * 3]);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(0.5, 3);
  });
  it('garde la taille du visage quand la bouche est ouverte pour de vrai', () => {
    const neutral = photoOf(0, 300, 640, 360);
    const iod = eyeDistance(applyAll(alignTransform(neutral), neutral));
    const open = photoOf(0.1, 280, 600, 380, (x, y) => [x, y > 0.2 ? y + (y - 0.2) * 0.2 : y]);
    const p = applyAll(alignTransform(open, iod), open);
    expect(eyeDistance(p)).toBeCloseTo(iod, 3);
    expect(p[P.chin * 3 + 1]).toBeGreaterThan(0.95);
    expect(p[P.chin * 3 + 1]).toBeLessThanOrEqual(0.9851);
  });
  it('l’ovale manuel et le redressement sont réciproques', () => {
    const pts = manualLandmarks({ cx: 500, cy: 400, rx: 97.5, ry: 120, angle: 0.3 });
    const p = applyAll(alignTransform(pts), pts);
    expect(p[P.chin * 3 + 1]).toBeCloseTo(0.93, 3);
    expect(eyeMid(p, EYE_L)[1]).toBeCloseTo(0.42, 3);
  });
});

describe('consignes de cadrage', () => {
  const lit = { frame: 0.9, face: 0.7 };
  const ok = photoOf(0, 400, 256, 250);
  it('reconnaît un bon cadrage et chaque défaut', () => {
    expect(assessFraming(ok, 512, 512, lit)).toBe('ok');
    expect(assessFraming(null, 512, 512, lit)).toBe('none');
    expect(assessFraming(null, 512, 512, { frame: 0.1, face: 0.1 })).toBe('dark');
    expect(assessFraming(photoOf(0, 160, 256, 256), 512, 512, lit)).toBe('far');
    expect(assessFraming(photoOf(0, 640, 256, 256), 512, 512, lit)).toBe('near');
    expect(assessFraming(photoOf(0, 300, 390, 256), 512, 512, lit)).toBe('off');
    expect(assessFraming(photoOf(0.5, 400, 256, 256), 512, 512, lit)).toBe('tilted');
    expect(assessFraming(ok, 512, 512, { frame: 0.2, face: 0.15 })).toBe('dark');
  });
  it('une peau foncée bien éclairée n’est pas une photo sombre', () => {
    expect(assessFraming(ok, 512, 512, { frame: 0.8, face: 0.25 })).toBe('ok');
  });
  it('repère une tête tournée', () => {
    const p = canonicalLandmarks();
    const [c, s] = [Math.cos(0.6), Math.sin(0.6)];
    for (let i = 0; i < p.length; i += 3) {
      const [x, z] = [p[i] - 0.5, p[i + 2]];
      p[i] = 256 + (x * c - z * s) * 400;
      p[i + 1] = 250 + (p[i + 1] - 0.5) * 400;
      p[i + 2] = (x * s + z * c) * 400;
    }
    expect(Math.abs(headPose(p).yaw)).toBeCloseTo(0.6, 1);
    expect(assessFraming(p, 512, 512, lit)).toBe('turned');
  });
  it('ne clignote pas : un état doit tenir pour être affiché', () => {
    const s = new Steady<string>('none', 300);
    expect(s.push('ok', 0)).toBe('none');
    expect(s.push('far', 100)).toBe('none');
    expect(s.push('ok', 200)).toBe('none');
    expect(s.push('ok', 450)).toBe('none');
    expect(s.push('ok', 510)).toBe('ok');
  });
});

describe('contour', () => {
  const pts = canonicalLandmarks();
  it('sans masque, suit l’ovale du visage', () => {
    const o = faceOutline(pts, null);
    for (const i of OVAL) expect(Math.abs(insideDistance(pts[i * 3], pts[i * 3 + 1], o))).toBeLessThan(0.02);
  });
  it('garde des cheveux et des oreilles, mais jamais loin, et refuse le cou', () => {
    const all = faceOutline(pts, { head: () => 1, body: (_x, y) => (y > 0.94 ? 1 : 0) });
    const top = Math.min(...all.map((p) => p[1]));
    expect(top).toBeLessThan(pts[P.forehead * 3 + 1] - 0.02);
    expect(top).toBeGreaterThan(0.03);
    expect(Math.max(...all.map((p) => p[1]))).toBeLessThan(0.965);
    const w = Math.max(...all.map((p) => p[0])) - Math.min(...all.map((p) => p[0]));
    expect(w).toBeLessThan(0.8);
  });
  it('lisse un masque bruité', () => {
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const o = faceOutline(pts, { head: () => (rnd() > 0.12 ? 1 : 0), body: () => 0 });
    // rayon : pas de saut brutal d'un point au suivant
    const c: Pt = [mean(o.map((p) => p[0])), mean(o.map((p) => p[1]))];
    const r = o.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
    r.forEach((v, i) => expect(Math.abs(v - r[(i + 1) % r.length])).toBeLessThan(0.02));
  });
  it('rayon et spline', () => {
    const sq: Pt[] = [[0, 0], [2, 0], [2, 2], [0, 2]];
    expect(rayHit([1, 1], 1, 0, sq)).toBeCloseTo(1);
    expect(spline(sq, 4, true)).toHaveLength(16);
    expect(insideDistance(1, 1, sq)).toBeCloseTo(1);
    expect(insideDistance(3, 1, sq)).toBeCloseTo(-1);
  });
});

/** Visages variés : proportions, sourire, bouche ouverte, léger profil, bruit de détection. */
const FACES: [string, Float32Array][] = (() => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const align = (p: Float32Array) => applyAll(alignTransform(p), p);
  // bouche ouverte : toute la lèvre du bas descend, commissures exceptées
  const lower = new Set<number>([LIPS_INNER_LOWER, ...LIPS_MID_LOWER, LIPS_OUTER_LOWER].flatMap((r) => r.slice(1, -1)));
  return [
    ['référence', canonicalLandmarks()],
    ['étroit', align(photoOf(0, 300, 0, 0, (x, y) => [x * 0.86, y]))],
    ['large', align(photoOf(0.1, 300, 0, 0, (x, y) => [x * 1.14, y]))],
    ['menton court', align(photoOf(0, 300, 0, 0, (x, y) => [x, y > 0.2 ? 0.2 + (y - 0.2) * 0.75 : y]))],
    ['bouche entrouverte', align(photoOf(0, 300, 0, 0, (x, y, i) => [x, lower.has(i) ? y + 0.03 : y > 0.24 ? y + 0.03 * Math.min(1, (y - 0.24) / 0.03) : y]))],
    ['sourire', align(photoOf(0, 300, 0, 0, (x, y) => [x * (1 + 0.22 * Math.exp(-(((y - 0.21) / 0.05) ** 2))), y]))],
    ['de trois quarts', align(photoOf(0, 300, 0, 0, (x, y) => [x * (x > 0 ? 0.82 : 1.08), y]))],
    ['bruité', align(photoOf(-0.2, 300, 0, 0, (x, y) => [x + rnd() * 0.0025, y + rnd() * 0.0025]))],
  ];
})();

describe.each(FACES)('grimaces : %s', (_name, pts) => {
  it.each(['effort', 'scream'] as const)('%s : aucune déchirure ni pli', (kind) => {
    const { rest, moved } = deform(pts, kind);
    expect(foldedTriangles(rest, moved)).toEqual([]);
    for (const v of moved) expect(Number.isFinite(v)).toBe(true);
    // le visage reste dans l'image
    for (const i of OVAL) {
      const [x, y] = movedPoint(moved, i);
      expect(x).toBeGreaterThan(0.02);
      expect(x).toBeLessThan(0.98);
      expect(y).toBeLessThan(0.99);
    }
  });
  it('les yeux et la bouche jouent vraiment', () => {
    const open = (m: Float32Array, a: number, b: number) => movedPoint(m, b)[1] - movedPoint(m, a)[1];
    const n = deform(pts, 'neutral').moved;
    const e = deform(pts, 'effort').moved;
    const s = deform(pts, 'scream').moved;
    for (const [u, l] of [[159, 145], [386, 374]]) {
      expect(open(e, u, l)).toBeLessThan(Math.max(0.021, open(n, u, l) * 0.55));
      expect(open(s, u, l)).toBeGreaterThan(open(n, u, l) * 1.3);
    }
    expect(open(e, 13, 14)).toBeGreaterThan(0.055);
    expect(open(s, 13, 14)).toBeGreaterThan(0.115);
    // sourcils : froncés vers le bas, levés dans le cri
    expect(movedPoint(e, 55)[1]).toBeGreaterThan(movedPoint(n, 55)[1] + 0.02);
    expect(movedPoint(s, 52)[1]).toBeLessThan(movedPoint(n, 52)[1] - 0.04);
  });
});

describe('carte de déformation', () => {
  it('neutre = identité', () => {
    const { rest, moved } = deform(canonicalLandmarks(), 'neutral');
    const m = warpMap(rest, moved, 64);
    for (let i = 0; i < 64 * 64; i++) {
      expect(m.x[i]).toBeCloseTo(((i % 64) + 0.5) / 64, 4);
      expect(m.y[i]).toBeCloseTo((Math.floor(i / 64) + 0.5) / 64, 4);
    }
  });
  it('est continue hors de la bouche et des yeux', () => {
    const pts = canonicalLandmarks();
    const { rest, moved } = deform(pts, 'scream');
    const size = 192;
    const m = warpMap(rest, moved, size);
    const hole = [
      [...LIPS_INNER_UPPER, ...[...LIPS_INNER_LOWER].reverse()],
      [...EYE_R],
      [...EYE_L],
    ].map((ids) => ids.map((i) => movedPoint(moved, i)));
    let worst = 0;
    for (let y = 1; y < size - 1; y++)
      for (let x = 1; x < size - 1; x++) {
        if (hole.some((h) => insideDistance((x + 0.5) / size, (y + 0.5) / size, h) > -0.012)) continue;
        const i = y * size + x;
        worst = Math.max(worst, Math.hypot(m.x[i] - m.x[i + 1], m.y[i] - m.y[i + 1]), Math.hypot(m.x[i] - m.x[i + size], m.y[i] - m.y[i + size]));
      }
    // un saut de plusieurs pixels entre deux voisins se verrait comme une déchirure
    expect(worst * size).toBeLessThan(4.5);
  });
  it('les couronnes ne bougent pas au bord de l’image', () => {
    const { rest, moved } = deform(canonicalLandmarks(), 'scream');
    expect(buildVertices(canonicalLandmarks())).toEqual(rest);
    for (let i = moved.length - OVAL.length * 2; i < moved.length; i++) expect(moved[i]).toBe(rest[i]);
  });
});

import { describe, expect, it } from 'vitest';
import { cameraProblem } from '../src/client/face/camera';
import { cleanFaceSet, MAX_FACE_CHARS } from '../src/client/face/faceset';
import { blur, fromLab, luma, toLab } from '../src/client/face/filters';
import { guardedFetch } from '../src/client/face/guard';
import { WORK, composeAll, finish, prepareSubject, shrink } from '../src/client/face/pipeline';
import { EXPRESSIONS, FACE_SIZE } from '../src/client/face/protocol';
import { STYLES } from '../src/client/face/styles';
import { EYE_L, EYE_R, canonicalLandmarks } from '../src/client/face/topology';
import { insideDistance, type Pt } from '../src/client/face/geometry';

/** Visage très simple posé sur les points de référence : peau unie, yeux, lèvres, fond bleu. */
function flatFace(skin: [number, number, number], gain = 1) {
  const pts = canonicalLandmarks();
  const eyes = [EYE_R, EYE_L].map((r) => r.map((i): Pt => [pts[i * 3], pts[i * 3 + 1]]));
  const image = new Uint8ClampedArray(WORK * WORK * 4);
  for (let y = 0; y < WORK; y++)
    for (let x = 0; x < WORK; x++) {
      const [u, v] = [(x + 0.5) / WORK, (y + 0.5) / WORK];
      let c: number[] = Math.hypot((u - 0.5) / 0.33, (v - 0.53) / 0.41) < 1 ? skin.map((s) => s * (1.06 - 0.2 * Math.abs(u - 0.5))) : [70, 120, 220];
      if (v < 0.1) c = [250, 250, 250];
      for (const [k, e] of eyes.entries())
        if (insideDistance(u, v, e) > 0) {
          const iris = [468, 473][k] * 3;
          c = Math.hypot(u - pts[iris], v - pts[iris + 1]) < 0.025 ? [60, 40, 30] : [205, 200, 196];
        }
      image.set([...c.map((s) => s * gain), 255], (y * WORK + x) * 4);
    }
  return { image, pts, masks: { head: (u: number, v: number) => (Math.hypot((u - 0.5) / 0.33, (v - 0.53) / 0.41) < 1 ? 1 : 0), body: () => 0 } };
}
const pixel = (img: Uint8ClampedArray, x: number, y: number) => [...img.slice((Math.round(y * FACE_SIZE) * FACE_SIZE + Math.round(x * FACE_SIZE)) * 4).slice(0, 4)];

const SKINS: [string, [number, number, number]][] = [
  ['claire', [224, 178, 152]],
  ['mate', [172, 122, 90]],
  ['foncée', [92, 58, 42]],
];

describe.each(SKINS)('chaîne de traitement, peau %s', (_n, skin) => {
  const composed = composeAll([prepareSubject(flatFace(skin))]);
  it('garde la carnation en finition Photo', () => {
    const img = finish(composed[0], 'photo', 'neutral');
    const [r, g, b, a] = pixel(img, 0.3, 0.62);
    expect(a).toBe(255);
    // clarté proche de l'originale, et teinte de peau : rouge > vert > bleu
    expect(Math.abs(luma([r, g, b], 0) - luma(skin, 0))).toBeLessThan(38);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
  it.each(STYLES)('%s : trois images détourées, sans fond qui bave', (style) => {
    for (const [i, kind] of EXPRESSIONS.entries()) {
      const img = finish(composed[i], style, kind);
      expect(img).toHaveLength(FACE_SIZE * FACE_SIZE * 4);
      for (const [x, y] of [[0.02, 0.02], [0.97, 0.5], [0.02, 0.97], [0.03, 0.5]]) expect(pixel(img, x, y)[3]).toBe(0);
      expect(pixel(img, 0.5, 0.55)[3]).toBe(255);
      // le fond est bleu vif : aucun pixel visible du bord ne doit l'être
      for (let k = 0; k < img.length; k += 4) if (img[k + 3] > 60) expect(img[k + 2] - img[k]).toBeLessThan(45);
    }
  });
  it('le cri montre une gorge sombre, l’effort des dents claires', () => {
    const at = (i: number, dy: number) => {
      const m = composed[i].points(13);
      return luma(pixel(finish(composed[i], 'photo', EXPRESSIONS[i]), 0.5, m[1] + dy), 0);
    };
    expect(at(2, 0.075)).toBeLessThan(75);
    expect(at(1, 0.02)).toBeGreaterThan(110);
  });
});

describe('lumière', () => {
  it('rattrape une photo sous-exposée sans changer une photo correcte', () => {
    const mid = (g: number) => {
      const shot = flatFace([200, 150, 122], g);
      const img = finish(composeAll([prepareSubject(shot)])[0], 'photo', 'neutral');
      return luma(pixel(img, 0.3, 0.62), 0);
    };
    const good = mid(1);
    expect(Math.abs(good - luma([200, 150, 122], 0))).toBeLessThan(30);
    expect(mid(0.4)).toBeGreaterThan(good * 0.72);
  });
});

describe('filtres', () => {
  it('OKLab aller-retour', () => {
    for (const c of [[0.2, 0.5, 0.8], [0.9, 0.6, 0.45], [0.02, 0.02, 0.03], [1, 1, 1]]) {
      const lab = [0, 0, 0];
      const rgb = [0, 0, 0];
      toLab(c[0], c[1], c[2], lab);
      fromLab(lab[0], lab[1], lab[2], rgb);
      rgb.forEach((v, i) => expect(v).toBeCloseTo(c[i], 3));
    }
  });
  it.each([1.5, 12])('le flou (sigma %f) conserve une image unie', (sigma) => {
    const out = blur(new Float32Array(48 * 48).fill(0.6), 48, 1, sigma);
    for (const v of out) expect(v).toBeCloseTo(0.6, 4);
  });
  it('la réduction ne mélange pas les pixels transparents', () => {
    const size = 4;
    const rgb = new Float32Array(size * size * 3).fill(0);
    const a = new Float32Array(size * size);
    rgb.set([1, 0.5, 0.25]);
    a[0] = 1;
    expect([...shrink({ size, rgb, a }).slice(0, 4)]).toEqual([255, 128, 64, 64]);
  });
});

describe('FaceSet : données hostiles', () => {
  const png = (w: number, h: number, extra = 90) => {
    const b = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255, 8, 6, 0, 0, 0, ...new Array(extra).fill(0)];
    while (b.length % 3) b.push(0);
    return `data:image/png;base64,${btoa(String.fromCharCode(...b))}`;
  };
  const webp = (w: number, h: number) => {
    const b = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([90, 0, 0, 0], [...'WEBPVP8X'].map((c) => c.charCodeAt(0)), [10, 0, 0, 0, 16, 0, 0, 0, (w - 1) & 255, (w - 1) >> 8, 0, (h - 1) & 255, (h - 1) >> 8, 0], new Array(70).fill(0));
    while (b.length % 3) b.push(0);
    return `data:image/webp;base64,${btoa(String.fromCharCode(...b))}`;
  };
  const set = (v: unknown) => ({ neutral: v, effort: png(192, 192), scream: webp(192, 192) });
  it('accepte un visage bien formé et ne garde que ses trois images', () => {
    const f = { ...set(png(192, 192)), intrus: '<script>' };
    expect(cleanFaceSet(f)).toEqual(set(png(192, 192)));
  });
  it.each([
    ['absent', undefined],
    ['mauvaise taille', png(512, 512)],
    ['image de bombe', png(65000, 65000)],
    ['svg', `data:image/svg+xml;base64,${btoa('<svg onload="alert(1)"/>'.repeat(9))}`],
    ['adresse distante', `https://exemple.invalid/${'a'.repeat(120)}.png`],
    ['guillemet injecté', `${png(192, 192)}" onerror="alert(1)`],
    ['faux en-tête', `data:image/png;base64,${btoa('GIF89a'.repeat(30))}`],
    ['trop lourd', png(192, 192, 60_000)],
    ['nombre', 42],
  ])('refuse : %s', (_n, v) => {
    expect(cleanFaceSet(set(v))).toBeNull();
  });
  it('refuse tout ce qui n’est pas un objet', () => {
    for (const v of [null, undefined, 3, 'x', []]) expect(cleanFaceSet(v)).toBeNull();
    expect(MAX_FACE_CHARS).toBeLessThanOrEqual(60_000);
  });
});

describe('garde réseau', () => {
  const origin = 'https://jeu.test';
  it('laisse passer le jeu, sert les fichiers en mémoire, et ne laisse RIEN partir ailleurs', async () => {
    const asked: string[] = [];
    const blocked: string[] = [];
    const real = (async (u: string) => (asked.push(String(u)), new Response('ok'))) as typeof fetch;
    const files = new Map([[`${origin}/moto-coop/face/wasm/a.wasm`, new Uint8Array([0, 97, 115, 109])]]);
    const f = guardedFetch(real, { origin, files, onBlocked: (u) => blocked.push(u) });
    expect(await (await f(`${origin}/moto-coop/face/x.task`)).text()).toBe('ok');
    const wasm = await f(`${origin}/moto-coop/face/wasm/a.wasm`);
    expect(wasm.headers.get('content-type')).toBe('application/wasm');
    expect((await wasm.arrayBuffer()).byteLength).toBe(4);
    for (const u of ['https://odml.pa.googleapis.com/v1/log', 'https://www.gstatic.com/x', 'http://jeu.test/x', 'https://jeu.test.pirate.test/x']) {
      expect((await f(u, { method: 'POST', body: 'x' })).status).toBe(204);
      expect((await f(new Request(u))).status).toBe(204);
    }
    expect(asked).toEqual([`${origin}/moto-coop/face/x.task`]);
    expect(blocked).toHaveLength(8);
  });
});

describe('erreurs de caméra', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'missing'],
    ['OverconstrainedError', 'missing'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
    ['NotSupportedError', 'unsupported'],
    ['Autre', 'unknown'],
  ])('%s → %s', (name, problem) => {
    expect(cameraProblem(Object.assign(new Error(), { name }))).toBe(problem);
  });
});

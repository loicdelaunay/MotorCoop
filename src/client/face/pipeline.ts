/**
 * De la photo redressée aux trois images finales. Code pur, exécuté dans le worker et dans les tests :
 * il ne connaît ni le DOM ni MediaPipe.
 */
import { bleed, type Picture } from './filters';
import { OUTLINE_POINTS, faceOutline, insideDistance, smoothstep, type MaskSampler, type OutlineMasks, type Pt } from './geometry';
import { mean } from './topology';
import { correctPhoto } from './correct';
import { compose, type Composed, type Subject } from './compose';
import { stylize, type StyleId } from './styles';
import { EXPRESSIONS, FACE_SIZE, type ExpressionId } from './protocol';

/** image de travail deux fois plus grande que l'image livrée, réduite à la fin */
export const WORK = FACE_SIZE * 2;

export interface AlignedShot {
  /** WORK × WORK, RGBA 0..255, déjà redressée ; alpha 0 hors de la photo */
  image: Uint8ClampedArray;
  /** 478 points dans le cadrage normalisé */
  pts: Float32Array;
  masks: OutlineMasks | null;
  /** false = ovale placé à la main : on se fie moins aux points */
  exact?: boolean;
}

/** Corrige la lumière et détoure. */
export function prepareSubject(shot: AlignedShot): Subject {
  const n = WORK * WORK;
  const rgb = new Float32Array(n * 3);
  const cover = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    cover[i] = shot.image[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = shot.image[i * 4 + c] / 255;
  }
  const colors = correctPhoto(rgb, cover, WORK, shot.pts, shot.exact);
  const outline = faceOutline(shot.pts, shot.masks, shot.exact === false ? 0.965 : 1.01);
  const a = new Float32Array(n);
  const solid = new Float32Array(n);
  const px = 1 / WORK;
  const c: Pt = [mean(outline.map((p) => p[0])), mean(outline.map((p) => p[1]))];
  const radius = outline.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
  for (let i = 0; i < n; i++) {
    const x = ((i % WORK) + 0.5) * px;
    const y = (Math.floor(i / WORK) + 0.5) * px;
    // le contour est étoilé : loin du bord, le rayon suffit et évite 120 calculs de distance par pixel
    const turn = (Math.atan2(y - c[1], x - c[0]) / (Math.PI * 2) + 1) * OUTLINE_POINTS;
    const near = radius[Math.round(turn) % OUTLINE_POINTS] - Math.hypot(x - c[0], y - c[1]);
    const d = Math.abs(near) > 0.05 ? near : insideDistance(x, y, outline);
    // bord adouci vers l'intérieur, sur 1,5 pixel de l'image finale
    a[i] = smoothstep(-px, px * 3.5, d) * cover[i];
    solid[i] = smoothstep(px * 2, px * 5, d) * cover[i];
  }
  return { size: WORK, rgb: bleed(rgb, solid, WORK, 5), a, pts: shot.pts, colors };
}

/** Trois expressions, sans style : une vraie grimace est prise telle quelle, une absente est déduite du neutre. */
export function composeAll(subjects: readonly [Subject, (Subject | null)?, (Subject | null)?]): Composed[] {
  return EXPRESSIONS.map((kind, i) => {
    const real = subjects[i];
    return real ? compose(real, 'neutral') : compose(subjects[0], kind);
  });
}

/** Style puis réduction à FACE_SIZE. */
export function finish(c: Composed, style: StyleId, kind: ExpressionId): Uint8ClampedArray<ArrayBuffer> {
  return shrink(stylize(c, style, kind));
}

/** Réduction par 2 en alpha prémultiplié, RGBA 0..255. */
export function shrink(p: Picture): Uint8ClampedArray<ArrayBuffer> {
  const s = p.size / 2;
  const out = new Uint8ClampedArray(s * s * 4);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const acc = [0, 0, 0, 0];
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          const k = (y * 2 + j) * p.size + x * 2 + i;
          const a = p.a[k];
          for (let c = 0; c < 3; c++) acc[c] += p.rgb[k * 3 + c] * a;
          acc[3] += a;
        }
      const o = (y * s + x) * 4;
      // pixels vides à zéro : l'image se compresse mieux
      if (acc[3] < 0.01) continue;
      for (let c = 0; c < 3; c++) out[o + c] = (acc[c] / acc[3]) * 255;
      out[o + 3] = (acc[3] / 4) * 255;
    }
  return out;
}

/** Lecteur d'un masque de modèle (w × h) placé sur la zone [x0, x0 + span] du cadrage normalisé. */
export function maskSampler(data: Float32Array, w: number, h: number, x0: number, y0: number, span: number): MaskSampler {
  return (x, y) => {
    const px = ((x - x0) / span) * w - 0.5;
    const py = ((y - y0) / span) * h - 0.5;
    if (px < 0 || py < 0 || px > w - 1 || py > h - 1) return 0;
    const i = Math.min(w - 2, Math.floor(px));
    const j = Math.min(h - 2, Math.floor(py));
    const [fx, fy] = [px - i, py - j];
    const k = j * w + i;
    return (data[k] * (1 - fx) + data[k + 1] * fx) * (1 - fy) + (data[k + w] * (1 - fx) + data[k + w + 1] * fx) * fy;
  };
}

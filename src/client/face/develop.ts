/**
 * Le « développement » des photos : redressement, détourage, expressions, styles.
 * Tourne dans le worker ; si le worker ne peut pas démarrer, la page l'utilise directement.
 */
import { alignTransform, applyAll, eyeDistance, manualLandmarks, type OutlineMasks, type Similarity } from './geometry';
import { WORK, composeAll, finish, maskSampler, prepareSubject } from './pipeline';
import { EXPRESSIONS, type Replies, type Shots } from './protocol';
import type { Composed, Subject } from './compose';
import type { StyleId } from './styles';
import type { Mask } from './vision';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Canevas hors écran, avec repli pour les navigateurs sans OffscreenCanvas 2D. */
export function makeCanvas(w: number, h: number): { canvas: OffscreenCanvas | HTMLCanvasElement; g: Ctx } {
  let canvas: OffscreenCanvas | HTMLCanvasElement | null = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : null;
  let g = canvas?.getContext('2d', { willReadFrequently: true }) as Ctx | null | undefined;
  if (!g && typeof document !== 'undefined') {
    canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    g = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!canvas || !g) throw new Error('canevas indisponible');
  return { canvas, g };
}

/** Dessine la photo redressée : la zone [x0, x0 + span]² du cadrage normalisé remplit le canevas. */
function drawAligned(photo: ImageBitmap, m: Similarity, size: number, x0: number, span: number, fill?: string) {
  const { canvas, g } = makeCanvas(size, size);
  if (fill) {
    g.fillStyle = fill;
    g.fillRect(0, 0, size, size);
  }
  const k = size / span;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.setTransform(m.a * k, m.b * k, -m.b * k, m.a * k, (m.tx - x0) * k, (m.ty - x0) * k);
  g.drawImage(photo, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, g };
}

/** marge autour du visage donnée au modèle de détourage : il a besoin de voir les épaules et le fond */
const CONTEXT = { x0: -0.4, span: 1.8, size: 384 } as const;

export class Developer {
  private composed: Composed[] | null = null;
  private done = new Map<StyleId, Uint8ClampedArray<ArrayBuffer>[]>();

  /** segment : détourage par IA, absent quand elle n'est pas chargée. */
  constructor(private readonly segment?: (image: ImageBitmap) => Promise<Mask | null>) {}

  async prepare(shots: Shots): Promise<Replies['prepare']> {
    const t0 = performance.now();
    this.composed = null;
    this.done.clear();
    const subjects: (Subject | null)[] = [];
    let iod: number | undefined;
    let mask: Replies['prepare']['mask'] = 'none';
    for (const shot of shots) {
      if (!shot) {
        subjects.push(null);
        continue;
      }
      const raw = shot.points ?? (shot.manual ? manualLandmarks(shot.manual) : null);
      if (!raw) throw new Error('visage non placé');
      const m = alignTransform(raw, iod);
      const pts = applyAll(m, raw);
      // les vraies grimaces gardent l'échelle de la photo neutre
      iod ??= eyeDistance(pts);
      const image = drawAligned(shot.photo, m, WORK, 0, 1).g.getImageData(0, 0, WORK, WORK).data;
      const masks = await this.masks(shot.photo, m);
      if (masks) mask = masks.kind;
      subjects.push(prepareSubject({ image, pts, masks: masks?.masks ?? null, exact: shot.points !== undefined }));
    }
    const [neutral, effort, scream] = subjects;
    if (!neutral) throw new Error('photo neutre absente');
    this.composed = composeAll([neutral, effort, scream]);
    return { ms: performance.now() - t0, mask };
  }

  private async masks(photo: ImageBitmap, m: Similarity): Promise<{ kind: Mask['kind']; masks: OutlineMasks } | null> {
    if (!this.segment) return null;
    const { canvas } = drawAligned(photo, m, CONTEXT.size, CONTEXT.x0, CONTEXT.span, '#7a7f82');
    try {
      const bmp = await createImageBitmap(canvas);
      const r = await this.segment(bmp).finally(() => bmp.close());
      if (!r) return null;
      const at = (d: Float32Array) => maskSampler(d, r.size.w, r.size.h, CONTEXT.x0, CONTEXT.x0, CONTEXT.span);
      return { kind: r.kind, masks: { head: at(r.head), body: r.body && at(r.body) } };
    } catch (e) {
      // sans masque, le contour suit les points du visage : c'est moins fin, mais ça marche
      console.warn('[face] détourage indisponible', e);
      return null;
    }
  }

  style(style: StyleId): Uint8ClampedArray<ArrayBuffer>[] {
    if (!this.composed) throw new Error('aucune photo préparée');
    let r = this.done.get(style);
    if (!r) {
      r = this.composed.map((c, i) => finish(c, style, EXPRESSIONS[i]));
      this.done.set(style, r);
    }
    return r;
  }
}

import type { DecalId } from '@shared/cosmetics';
import { at, css, disc, edge, inner, label, line, lit, luma, shape, type Ctx } from './paint';

export interface DecalInk {
  kind: DecalId;
  color: number;
  /** couleur de la carrosserie : la décalcomanie s'en détache toujours */
  paint: number;
  number: number;
}
/** Zone à décorer : centre, inclinaison, taille. */
export interface DecalArea {
  x: number;
  y: number;
  w: number;
  h: number;
  a?: number;
}

/** Une décalcomanie de la couleur exacte de la peinture serait invisible : on l'éclaircit ou on la fonce. */
const ink = (d: DecalInk): number => (d.color === d.paint ? lit(d.paint, luma(d.paint) > 0.45 ? -0.55 : 0.6) : d.color);

const BOLT = [[-0.5, 0.06], [0.02, 0.5], [-0.04, 0.12], [0.5, 0.02], [-0.06, -0.5], [0.04, -0.08]] as const;

/** À appeler détouré dans le panneau peint : déborde volontairement de la zone. */
export function drawDecal(c: Ctx, d: DecalInk, z: DecalArea): void {
  if (d.kind === 'none') return;
  const col = ink(d);
  at(c, z.x, z.y, z.a ?? 0, () => {
    const { w, h } = z;
    c.fillStyle = css(col);
    if (d.kind === 'stripe') {
      for (const [y, t] of [[0.1, 0.24], [-0.26, 0.09]]) c.fillRect(-w, y * h - (t * h) / 2, w * 2, t * h);
    } else if (d.kind === 'bolt') {
      const s = shape(BOLT.map(([x, y]) => [x * w * 0.95, y * h * 1.15] as const), 0);
      c.save();
      c.strokeStyle = css(lit(col, luma(col) > 0.5 ? -0.75 : 0.85), 0.9);
      c.lineWidth = h * 0.11;
      c.lineJoin = 'miter';
      c.stroke(s.path);
      c.restore();
      c.fill(s.path);
    } else if (d.kind === 'flames') {
      // langues de feu : racines à l'avant, pointes vers l'arrière, trois couches de plus en plus claires
      for (const [k, tone] of [[1, col], [0.7, lit(col, 0.35)], [0.4, lit(col, 0.72)]] as const) {
        const p = new Path2D();
        const x0 = w * 0.62;
        const n = 5;
        p.moveTo(x0, h * 0.62 * k);
        for (let i = 0; i < n; i++) {
          const y = h * k * (0.5 - i / (n - 1));
          const len = w * k * [0.95, 0.62, 1.12, 0.7, 0.9][i];
          const g = (h * k) / (n - 1);
          p.bezierCurveTo(x0 - len * 0.5, y + g * 0.75, x0 - len * 0.6, y + g * 0.05, x0 - len, y + g * 0.34);
          p.bezierCurveTo(x0 - len * 0.62, y - g * 0.35, x0 - len * 0.3, y - g * 0.1, x0 - len * 0.2, y - g * 0.5);
        }
        p.lineTo(x0, -h * 0.62 * k);
        p.closePath();
        c.fillStyle = css(tone);
        c.fill(p);
      }
    } else if (d.kind === 'checker') {
      const s = Math.max(0.018, h / 5);
      const nx = Math.ceil(w / s);
      for (let i = -1; i < nx; i++)
        for (let j = -1; j < 6; j++)
          if ((i + j) % 2 === 0) {
            // le damier se dissout vers l'arrière
            const k = Math.min(1, 0.35 + (i / nx) * 1.1);
            c.fillRect(-w / 2 + i * s + (s * (1 - k)) / 2, -h / 2 + j * s + (s * (1 - k)) / 2, s * k, s * k);
          }
    }
  });
}

/** Plaque de course : ovale clair, chiffres au pochoir, vis. Visible sur le flanc arrière, jamais cachée par la jambe. */
export function numberPlate(c: Ctx, n: number, x: number, y: number, w: number, h: number, a = 0): void {
  at(c, x, y, a, () => {
    const s = shape([[-w / 2, -h * 0.3], [-w * 0.36, -h / 2], [w * 0.36, -h / 2], [w / 2, -h * 0.3], [w / 2, h * 0.34], [w * 0.38, h / 2], [-w * 0.38, h / 2], [-w / 2, h * 0.34]], 0.02);
    c.fillStyle = '#ece6d6';
    c.fill(s.path);
    label(c, String(n), 0, 0, h * (n > 9 ? 0.92 : 1.02), '#14181c', { stretch: n > 9 ? 0.92 : 1.05 });
    inner(c, s, 'rgba(20,16,10,0.5)', -0.002, 0.008, 0.016);
    edge(c, s, 0.004, 0.75);
    for (const k of [-1, 1]) {
      c.fillStyle = '#6d7377';
      const b = disc(k * w * 0.42, h * 0.3, 0.0045);
      c.fill(b.path);
    }
  });
}
export const pinstripe = (c: Ctx, pts: Parameters<typeof line>[0], color: number, w = 0.005): void => {
  c.strokeStyle = css(color, 0.95);
  c.lineWidth = w;
  c.lineCap = 'round';
  c.stroke(line(pts));
};

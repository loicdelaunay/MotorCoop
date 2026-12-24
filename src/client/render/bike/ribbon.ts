import { Mesh, MeshGeometry, type Texture } from 'pixi.js';

/**
 * Bande déformable : une texture tendue sur une ligne de points, avec une largeur par point.
 * Sert au buste qui se courbe, à l'écharpe, à la cape, à l'antenne et à la chaîne.
 * La texture court le long de la ligne (u) et en travers (v = 0 du côté gauche de la marche).
 */
export class Ribbon {
  readonly mesh: Mesh<MeshGeometry>;
  private readonly pos: Float32Array;
  private readonly uv: Float32Array;
  private readonly geo: MeshGeometry;

  constructor(texture: Texture, readonly n: number, private readonly cols = 1, private readonly along: 'x' | 'y' = 'x') {
    const verts = n * (cols + 1);
    this.pos = new Float32Array(verts * 2);
    this.uv = new Float32Array(verts * 2);
    const idx = new Uint32Array((n - 1) * cols * 6);
    let k = 0;
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < cols; j++) {
        const a = i * (cols + 1) + j, b = a + cols + 1;
        idx.set([a, a + 1, b, a + 1, b + 1, b], k);
        k += 6;
      }
    this.geo = new MeshGeometry({ positions: this.pos, uvs: this.uv, indices: idx });
    this.geo.batchMode = 'batch';
    this.mesh = new Mesh({ geometry: this.geo, texture });
    this.setUv();
  }

  /** u0..u1 : portion de la texture parcourue ; hors de 0..1 seulement si elle est répétable */
  setUv(u0 = 0, u1 = 1): void {
    let k = 0;
    for (let i = 0; i < this.n; i++)
      for (let j = 0; j <= this.cols; j++) {
        const u = u0 + ((u1 - u0) * i) / (this.n - 1);
        const v = j / this.cols;
        // le long de y, la texture se lit de bas en haut
        this.uv[k++] = this.along === 'x' ? u : v;
        this.uv[k++] = this.along === 'x' ? v : 1 - u;
      }
    this.geo.getBuffer('aUV').update();
  }

  /** pts = x0,y0,x1,y1… ; left/right = demi-largeurs de part et d'autre du sens de marche */
  shape(pts: ArrayLike<number>, left: (i: number) => number, right: (i: number) => number = left): void {
    const { n, cols, pos } = this;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 2, b = Math.min(n - 1, i + 1) * 2;
      let dx = pts[b] - pts[a], dy = pts[b + 1] - pts[a + 1];
      const l = Math.hypot(dx, dy) || 1;
      dx /= l;
      dy /= l;
      const L = left(i), R = right(i);
      for (let j = 0; j <= cols; j++) {
        const w = L - ((L + R) * j) / cols;
        pos[k++] = pts[i * 2] - dy * w;
        pos[k++] = pts[i * 2 + 1] + dx * w;
      }
    }
    this.geo.getBuffer('aPosition').update();
  }

  destroy(): void {
    this.mesh.destroy();
    this.geo.destroy(true);
  }
}

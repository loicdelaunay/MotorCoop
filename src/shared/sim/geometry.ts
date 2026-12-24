import earcut from 'earcut';

/** Aire signée ×2, positive si anti-horaire. */
export function area2(p: ArrayLike<number>): number {
  let a = 0;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  return a;
}

export function isConvex(p: ArrayLike<number>): boolean {
  const n = p.length / 2;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    const c = ((i + 2) % n) * 2;
    const cr = (p[b] - p[a]) * (p[c + 1] - p[b + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[b]);
    if (cr > -1e-9 && cr < 1e-9) continue;
    const s = cr > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export function triangulate(p: ArrayLike<number>): Uint32Array {
  return new Uint32Array(earcut(Array.from(p)));
}

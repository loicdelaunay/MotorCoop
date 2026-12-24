import type { DecorDef, DecorKind, LevelDef, Skin, WorldId } from '@shared/types';
import type { Ground } from './ground';
import { hashText, rng } from './noise';

/**
 * Habillage automatique : un niveau se dessine d'abord pour jouer, ses longues portions nues reçoivent ici
 * de quoi raconter le lieu et surtout l'éclairer. Purement visuel, reproductible, et toujours derrière la piste.
 * Le décor posé par l'auteur du niveau garde la priorité.
 */
interface Item {
  kind: DecorKind;
  /** largeur occupée (m) */
  w: number;
  /** poids au tirage */
  n: number;
  o?: (r: () => number) => Partial<DecorDef>;
  /** hauteur d'accroche au-dessus du sol pour ce qui pend */
  up?: number;
}
const LIGHTS: Record<WorldId, Item[]> = {
  docks: [{ kind: 'lamp', w: 2.4, n: 4 }, { kind: 'floodlight', w: 2.6, n: 1 }],
  foundry: [{ kind: 'furnace', w: 6, n: 2 }, { kind: 'ladle', w: 4, n: 2, up: 8.4 }, { kind: 'fireglow', w: 2, n: 1 }],
  skyline: [{ kind: 'floodlight', w: 2.6, n: 1 }],
};
const paint = (r: () => number) => ({ paint: Math.floor(r() * 8) });
const ITEMS: Record<WorldId, Item[]> = {
  docks: [
    { kind: 'containers', w: 13, n: 5, o: (r) => ({ paint: Math.floor(r() * 8), w: r() < 0.5 ? 12.4 : 6.2, h: r() < 0.4 ? 7.8 : 5.2 }) },
    { kind: 'fence', w: 9, n: 3, o: () => ({ w: 8 }) },
    { kind: 'drum', w: 1.4, n: 2 },
    { kind: 'tires', w: 2.6, n: 2 },
    { kind: 'girders', w: 4.6, n: 1 },
    { kind: 'tarp', w: 3.4, n: 2 },
    { kind: 'forklift', w: 3.6, n: 1, o: (r) => ({ flip: r() < 0.5 }) },
    { kind: 'barrier', w: 2.8, n: 1 },
    { kind: 'cone', w: 1.2, n: 1 },
  ],
  foundry: [
    { kind: 'pipes', w: 7, n: 4, o: (r) => ({ w: 6, h: 1.1 + r() * 1.2, ...paint(r) }) },
    { kind: 'drum', w: 1.4, n: 2 },
    { kind: 'girders', w: 4.6, n: 2 },
    { kind: 'chain', w: 1, n: 3, up: 8.6, o: (r) => ({ h: 3.4 + r() * 1.6 }) },
    { kind: 'steam', w: 1.5, n: 2 },
    { kind: 'sparks', w: 1.5, n: 1, up: 2.2 },
    { kind: 'stack', w: 6, n: 1 },
  ],
  skyline: [
    { kind: 'scaffolding', w: 5, n: 4 },
    { kind: 'girders', w: 4.6, n: 3 },
    { kind: 'tarp', w: 3.4, n: 3 },
    { kind: 'cone', w: 1.2, n: 1 },
    { kind: 'barrier', w: 2.8, n: 2 },
    { kind: 'drum', w: 1.4, n: 1 },
    { kind: 'sparks', w: 1.5, n: 1, up: 1.4 },
    { kind: 'chain', w: 1, n: 1, up: 8.6, o: (r) => ({ h: 3.4 + r() * 1.6 }) },
  ],
};
/** sols assez larges et assez profonds pour y poser quelque chose */
const FIRM = new Set<Skin>(['concrete', 'asphalt', 'brick', 'dirt', 'slag', 'wet', 'steel']);

export function dress(level: LevelDef, ground: Ground): DecorDef[] {
  const r = rng(hashText(`${level.id}:${level.world}`));
  const busy: [number, number][] = level.decor.map((d) => [d.x - 3, d.x + 3]);
  for (const c of level.checkpoints) busy.push([c.x - 2.2, c.x + 2.2]);
  busy.push([level.finish.x - 2, level.finish.x + level.finish.w + 2]);
  for (const m of level.mechs) {
    if (m.kind === 'plate') busy.push([m.x - m.w / 2 - 1.2, m.x + m.w / 2 + 0.6]);
    else if (m.kind === 'dyno') busy.push([m.x - 1.4, m.x + 4]);
    else if (m.kind === 'mover') {
      const xs = m.path.map((p) => p[0]);
      const sx = m.shape.filter((_, i) => i % 2 === 0);
      busy.push([Math.min(...xs) + Math.min(...sx) - 1, Math.max(...xs) + Math.max(...sx) + 1]);
    } else if (m.kind === 'rotor') {
      const sx = m.shape.filter((_, i) => i % 2 === 0);
      busy.push([m.x + Math.min(...sx, 0) - 1, m.x + Math.max(...sx, 0) + 1]);
    } else if (m.kind === 'seesaw') busy.push([m.x - m.len / 2 - 1, m.x + m.len / 2 + 1]);
    else if (m.kind === 'balance') busy.push([Math.min(m.a[0], m.b[0]) - m.w, Math.max(m.a[0], m.b[0]) + m.w]);
    else if (m.kind === 'bridge') busy.push([m.from[0], m.to[0]]);
    else if (m.kind === 'pendulum') busy.push([m.x - m.len * Math.sin(m.amp) - 1, m.x + m.len * Math.sin(m.amp) + 1]);
    else busy.push([m.x - 1.6, m.x + m.w + 1.2]);
  }
  const free = (a: number, b: number) => busy.every(([x0, x1]) => b < x0 || a > x1);
  /** altitude du sol si la portion est plate et pleine, sinon null */
  const flat = (x: number, w: number): number | null => {
    const y = ground.top(x);
    if (!Number.isFinite(y) || !FIRM.has(ground.skinAt(x, y - 0.05) ?? 'grate')) return null;
    for (const t of [-0.5, -0.25, 0.25, 0.5]) if (Math.abs(ground.top(x + w * t) - y) > 0.14) return null;
    return y;
  };
  const pickOne = (list: Item[]): Item => {
    let k = r() * list.reduce((a, i) => a + i.n, 0);
    for (const i of list) if ((k -= i.n) <= 0) return i;
    return list[0];
  };
  const out: DecorDef[] = [];
  const put = (i: Item, x: number): boolean => {
    if (!free(x - i.w / 2, x + i.w / 2)) return false;
    const y = flat(x, Math.min(i.w, 7));
    if (y === null) return false;
    out.push({ kind: i.kind, x, y: y + (i.up ?? 0), ...i.o?.(r) });
    busy.push([x - i.w / 2, x + i.w / 2]);
    return true;
  };
  const { x0, x1 } = level.bounds;
  // la lumière d'abord : une source tous les vingt mètres environ
  for (let x = x0 + 9 + r() * 4; x < x1 - 3; ) x += put(pickOne(LIGHTS[level.world]), x) ? 17 + r() * 8 : 1.7;
  for (let x = x0 + 3 + r() * 3; x < x1 - 3; ) x += put(pickOne(ITEMS[level.world]), x) ? 6 + r() * 6 : 2.3;
  return out;
}

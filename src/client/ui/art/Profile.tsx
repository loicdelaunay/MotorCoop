import type { LevelDef, MechDef, WorldId } from '@shared/types';

/**
 * Silhouette d'un niveau, tirée de sa vraie géométrie : la carte montre la piste qu'on va rouler,
 * pas une illustration interchangeable. Les hauteurs sont doublées pour rester lisibles en petit.
 */
interface Shape {
  ground: string;
  team: string;
  danger: string;
  box: [number, number, number, number];
  finish: number;
}
const cache = new Map<string, Shape>();
const LIFT = 2;

function polygon(pts: number[], dx = 0, dy = 0): string {
  let s = '';
  for (let i = 0; i < pts.length; i += 2) s += `${i ? 'L' : 'M'}${(pts[i] + dx).toFixed(1)} ${(-(pts[i + 1] + dy) * LIFT).toFixed(1)}`;
  return `${s}Z`;
}
const rect = (x: number, y: number, w: number, h: number) => polygon([x, y, x + w, y, x + w, y + h, x, y + h]);

function mech(m: MechDef): string {
  switch (m.kind) {
    case 'mover':
      return polygon(m.shape, m.path[0][0], m.path[0][1]);
    case 'rotor':
      return polygon(m.shape, m.x, m.y);
    case 'seesaw':
      return rect(m.x + (m.offset ?? 0) * m.len - m.len / 2, m.y - 0.3, m.len, 0.6);
    case 'balance':
      return rect(m.a[0] - m.w / 2, m.a[1] - 0.3, m.w, 0.6) + rect(m.b[0] - m.w / 2, m.b[1] - 0.3, m.w, 0.6);
    case 'bridge':
      return `M${m.from[0]} ${-m.from[1] * LIFT}Q${(m.from[0] + m.to[0]) / 2} ${-(Math.min(m.from[1], m.to[1]) - 0.8) * LIFT} ${m.to[0]} ${-m.to[1] * LIFT}l0 1.2Q${(m.from[0] + m.to[0]) / 2} ${-(Math.min(m.from[1], m.to[1]) - 1.4) * LIFT} ${m.from[0]} ${-m.from[1] * LIFT + 1.2}Z`;
    case 'plate':
      return rect(m.x - m.w / 2, m.y - 0.1, m.w, 0.7);
    case 'dyno':
      return rect(m.x - 1, m.y - 0.1, 2, 0.8);
    default:
      return '';
  }
}

function shapeOf(l: LevelDef): Shape {
  const hit = cache.get(l.id);
  if (hit) return hit;
  const x0 = l.spawn[0] - 10;
  const x1 = l.finish.x + l.finish.w + 6;
  let top = 6;
  let ground = '';
  for (const s of l.solids) {
    if (s.ghost) continue;
    ground += polygon(s.pts);
    for (let i = 1; i < s.pts.length; i += 2) if (s.pts[i - 1] > x0 && s.pts[i - 1] < x1) top = Math.max(top, s.pts[i]);
  }
  // un mur géant hors piste ne doit pas écraser le reste du dessin
  top = Math.min(top, 34);
  let team = '';
  let danger = '';
  for (const m of l.mechs) {
    const d = m.kind === 'pendulum' ? rect(m.x - m.r, m.y - m.len - m.r, m.r * 2, m.r * 2) : m.kind === 'hazard' ? rect(m.x, m.y, m.w, m.h) : mech(m);
    if (m.kind === 'hazard' || ('hazard' in m && m.hazard)) danger += d;
    else team += d;
  }
  // un tiers de ciel au-dessus de la piste : l'illustration du monde respire derrière
  top += (top + 14) * 0.45;
  const low = Math.max(l.killY, -14);
  const out: Shape = {
    ground,
    team,
    danger,
    box: [x0, -top * LIFT, x1 - x0, (top - low) * LIFT],
    finish: l.finish.x,
  };
  cache.set(l.id, out);
  return out;
}

const GROUND: Record<WorldId, string> = { docks: '#0c161c', foundry: '#140d0b', skyline: '#0f1220' };

export function Profile({ level }: { level: LevelDef }) {
  const s = shapeOf(level);
  const goal = level.solids.length ? s.finish : 0;
  return (
    <svg class="profile" viewBox={s.box.join(' ')} preserveAspectRatio="none" aria-hidden="true">
      <path d={s.ground} fill={GROUND[level.world]} />
      <path class="profile-team" d={s.team} />
      <path class="profile-danger" d={s.danger} />
      <path d={`M${goal} ${s.box[1] + s.box[3]}V${s.box[1] + s.box[3] * 0.32}`} stroke="currentColor" stroke-width="2.4" vector-effect="non-scaling-stroke" />
    </svg>
  );
}

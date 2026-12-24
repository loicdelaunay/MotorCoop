import type { DecorDef, DecorKind, HazardDef, LevelDef, SignalExpr, Skin, Vec } from '../types';
import { Builder } from './builder';

// ───────────────────────── vocabulaire de l'aciérie ─────────────────────────

/** Rien d'irrationnel dans les données : tout au millimètre (box et disc du crayon n'arrondissent pas). */
function tidy<T>(v: T): T {
  if (typeof v === 'number') return (Math.round(v * 1000) / 1000 + 0) as T;
  if (Array.isArray(v)) return v.map(tidy) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, tidy(x)])) as T;
  return v;
}

/**
 * Jet de flammes honnête : une veilleuse s'allume `warn` secondes avant le vrai jet.
 * Elle est trop basse pour blesser (la sim teste la hanche du pilote), elle ne fait qu'avertir.
 */
function jet(
  b: Builder,
  x: number,
  y: number,
  o: { w?: number; h?: number; on?: number; off?: number; phase?: number; warn?: number; look?: HazardDef['look']; dir?: HazardDef['dir']; disable?: HazardDef['disable']; id?: string } = {},
): void {
  const { w = 1.3, h = 3.6, on = 1.1, off = 2.1, phase = 0, warn = 0.6, look = 'fire', dir = 'up', disable, id } = o;
  const T = on + off;
  const yh = dir === 'down' ? y + h - 0.5 : y;
  b.hazard({ look, x: x + w * 0.2, y: yh, w: w * 0.6, h: 0.5, dir, on: on + warn, off: off - warn, phase: phase + warn / T, disable });
  b.hazard({ id, look, x, y, w, h, dir, on, off, phase, disable });
}

/** Marteau-pilon : masse qui tombe sur une enclume posée en (x, y). `lift` = hauteur libre une fois levé. */
function hammer(b: Builder, x: number, y: number, o: { w?: number; h?: number; lift?: number; pause?: number; speed?: number; phase?: number } = {}): void {
  const { w = 1.7, h = 2.6, lift = 4.4, pause = 0.9, speed = 4.6, phase = 0 } = o;
  const k = w / 2;
  b.mover({
    path: [[x, y + lift], [x, y + 0.06]],
    shape: [-k, 0, k, 0, k, 0.5, k * 0.7, 0.75, k * 0.7, h, -k * 0.7, h, -k * 0.7, 0.75, -k, 0.5],
    skin: 'hazard',
    speed,
    hazard: true,
    drive: { type: 'cycle', pause, phase },
  });
  // glissières, derrière la piste
  b.deco('girders', x, y + lift + 1.4, { w: w + 1.4, h: lift + 2, layer: -1 });
}

/** Crochet de pont roulant : grand balancier, presque toujours en l'air sur les côtés, qui ne barre la voie qu'un court instant. */
function hook(b: Builder, x: number, y: number, phase: number, period = 4.4): void {
  b.pendulum({ x, y: y + 6.9, len: 5, r: 0.7, amp: 1.35, period, phase, hazard: true });
  b.deco('gantry', x, y + 6.9, { w: 6, h: 1.5 });
}

/** Bain de métal : nappe mortelle, avec un fond proche pour que la chute soit courte. */
function melt(b: Builder, x0: number, x1: number, y: number, depth = 1.6): void {
  b.hazard({ look: 'metal', x: x0, y: y - depth, w: x1 - x0, h: depth, on: 1, off: 0, dir: 'up' });
  b.poly([[x0 - 0.6, y - depth - 1.2], [x1 + 0.6, y - depth - 1.2], [x1 + 0.6, y - depth], [x0 - 0.6, y - depth]], 'slag');
  b.deco('fireglow', (x0 + x1) / 2, y, { w: x1 - x0, h: 4 });
}

/** Rangée de cylindres (rouleaux de laminoir, bobines) : centres à partir de (x, y), pas `gap`, montée `dy`. */
function rolls(b: Builder, x: number, y: number, n: number, gap: number, r: number, skin: Skin = 'pipe', dy = 0): void {
  for (let k = 0; k < n; k++) b.disc(x + k * gap, y + k * dy, r, skin, 14);
}

/**
 * Bobines d'acier posées sur un berceau : sommets espacés de `gap` à partir de (x, yTop), creux de `dip` entre deux.
 * On voit les cylindres entiers ; la poutre du berceau rattrape la roue avant qu'elle ne se coince.
 */
function coils(b: Builder, x: number, yTop: number, n: number, gap: number, o: { r?: number; dip?: number; dy?: number } = {}): void {
  const { r = 1.3, dip = 0.42, dy = 0 } = o;
  b.pen(x - gap / 2, yTop - dip - dy / 2, 'beam').line(n * gap, n * dy).slab(0.4);
  for (let k = 0; k < n; k++) b.disc(x + k * gap, yTop - r + k * dy, r, 'spool', 26);
}

/**
 * Objet lourd (85 kg, friction 1) : une moto seule patine, deux le font glisser jusqu'à la butée.
 * Il y écrase la plaque `signal`, une rampe se relève derrière lui et il devient la marche vers le palier.
 * Renvoie le crayon du sol, arrêté au palier (y + 1,12).
 */
function heavyStep(b: Builder, x: number, y: number, id: string, signal: string) {
  const p = b.pen(x, y, 'concrete').flat(6.2).line(0.02, 0.8).line(0.3, 0.32);
  b.prop({ id, kind: 'cart', x: x + 1.5, y: y + 0.41, w: 2.6, h: 0.8, mass: 85, friction: 1, skin: 'steel' });
  b.plate({ id: signal, x: x + 5.25, y, w: 1, signal });
  b.mover({ id: `${signal}-ramp`, path: [[x + 0.5, y - 0.8], [x + 0.5, y]], shape: [0, 0, 2.85, 0.68, 2.85, 0, 2.6, -0.3, 0, -0.3], skin: 'steel', speed: 0.7, drive: { type: 'signal', signal } });
  return p;
}

/** Herse qui se lève tant que le signal tient, et retombe en une seconde. */
function portcullis(b: Builder, id: string, x: number, y: number, signal: SignalExpr): void {
  b.mover({ id, path: [[x, y], [x, y + 2.9]], shape: [-0.2, 0, 0.2, 0, 0.2, 3.2, -0.2, 3.2], skin: 'steel', speed: 2.9, drive: { type: 'signal', signal } });
}

const slab = (w: number, t: number): number[] => [-w / 2, -t, w / 2, -t, w / 2, -0.06, w / 2 - 0.08, 0, -w / 2 + 0.08, 0, -w / 2, -0.06];
/** Tablier à bords fuyants : une roue qui arrive trop bas monte dessus au lieu de buter. */
const tray = (w: number, t: number, bevel = 0.8): number[] => [-w / 2 + 0.2, -t - 0.25, w / 2 - 0.2, -t - 0.25, w / 2, -t, w / 2 - bevel, 0, -w / 2 + bevel, 0, -w / 2, -t];

/** Pose le décor sur le vrai sol, calculé dans les solides : rien ne flotte, même si le tracé change. */
function dresser(b: Builder) {
  const top = (x: number, yMax = 1e9): number => {
    let best = -1e9;
    for (const s of b.solids) {
      if (s.ghost) continue;
      const n = s.pts.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [x0, y0, x1, y1] = [s.pts[i * 2], s.pts[i * 2 + 1], s.pts[j * 2], s.pts[j * 2 + 1]];
        if ((x0 <= x && x1 > x) || (x1 <= x && x0 > x)) {
          const y = y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
          if (y <= yMax && y > best) best = y;
        }
      }
    }
    return best;
  };
  return {
    top,
    on: (kind: DecorKind, x: number, o: Partial<DecorDef> = {}) => b.deco(kind, x, top(x), o),
    /** suspendu à h mètres au-dessus du sol */
    hang: (kind: DecorKind, x: number, h: number, o: Partial<DecorDef> = {}) => b.deco(kind, x, top(x) + h, o),
    /** lettres peintes sur la façade du sol, à `drop` mètres sous la piste */
    paint: (text: string, x: number, drop = 2.6, h = 1.5) => b.deco('text', x, top(x) - drop, { text, h }),
    /** montant de charpente au premier plan, sans collision */
    post: (x: number, w = 0.45) => b.pen(x, top(x) + 9, 'beam', { ghost: true }).flat(w).downTo(top(x) - 5),
  };
}
type Label = { fr: string; en: string };
const L = (fr: string, en: string): Label => ({ fr, en });
/** Checkpoint d'équipe : deux points de réapparition au sol, à 3 m l'un de l'autre. */
const duo = (x: number, y: number, label: Label) => ({ spawn: [x + 1, y] as Vec, spawnB: [x - 2, y] as Vec, label });

const KILL = -11;
const BASE = -14;

// ───────────────────────── foundry-1 : le laminoir ─────────────────────────
/** Course. On suit une brame, du four à la cour d'expédition : rouleaux, brûleurs, pilons, bobines, coulée, sortie. */
function foundry1(): LevelDef {
  const b = new Builder();

  // 1. La table à rouleaux : une piste qui tressaute, puis un premier saut lisible.
  let p = b.pen(-14, 0, 'concrete').flat(24).step(-0.4).flat(13.8).step(0.4).flat(5).ease(5.4, 2.8).flat(5).kicker(4, 17).downTo(BASE);
  rolls(b, 10.9, -0.5, 11, 1.2, 0.7, 'pipe');
  melt(b, p.x, p.x + 4.5, p.y - 3.4);
  p = b.pen(p.x + 4.5, p.y - 0.6, 'concrete').landing(6, 18).flat(9).downTo(BASE);
  b.checkpoint(p.x - 5.5, p.y, { label: L('Les brûleurs', 'The burners') });

  // 2. Les brûleurs : un jet seul, un jet derrière deux bosses, puis deux jets qui alternent.
  p = b.pen(p.x, p.y, 'steel').flat(6).bumps(2, 3.2, 0.55).flat(6).line(0.7, 0.4).flat(5.4).line(0.7, 0.4).flat(10).downTo(BASE);
  const x2 = p.x - 35.2;
  jet(b, x2 + 3.2, p.y - 0.8, { phase: 0 });
  jet(b, x2 + 15.4, p.y - 0.8, { phase: 0.4 });
  jet(b, x2 + 20.6, p.y - 0.4, { phase: 0.9 });
  b.checkpoint(p.x - 6, p.y, { label: L('Les marteaux-pilons', 'The drop hammers') });

  // 3. Les marteaux-pilons : une enclume, puis deux en opposition.
  p = b.pen(p.x, p.y, 'concrete').flat(6).line(0.5, 0.45).flat(2.8).line(0.5, -0.45).flat(6.4).line(0.5, 0.45).flat(2.8).line(0.5, -0.45).flat(2.6).line(0.5, 0.45).flat(2.8).line(0.5, -0.45).flat(13).downTo(BASE);
  const x3 = p.x - 40.0;
  hammer(b, x3 + 7.9, p.y + 0.45, { phase: 0 });
  hammer(b, x3 + 18.1, p.y + 0.45, { phase: 0.3 });
  hammer(b, x3 + 24.5, p.y + 0.45, { phase: 0.8 });
  b.checkpoint(p.x - 8, p.y, { label: L('Le parc à bobines', 'The coil yard') });

  // 4. Le parc à bobines : grimper un escalier de cylindres, puis rouler de sommet en sommet.
  const c4 = p.pos;
  coils(b, c4[0] + 0.9, c4[1] + 0.3, 6, 1.8, { dip: 0.3, dy: 0.36 });
  p = b.pen(c4[0], c4[1] - 2.6, 'concrete').line(10.8, 2).downTo(BASE);
  p = b.pen(c4[0] + 10.8, c4[1] + 1.95, 'steel').flat(6).downTo(BASE);
  const d4 = p.pos;
  coils(b, d4[0] + 1.7, d4[1] + 0.02, 4, 3.4, { r: 1.5, dip: 0.44 });
  b.pen(d4[0], d4[1] - 3, 'concrete').flat(13.6).downTo(BASE);
  p = b.pen(d4[0] + 13.6, d4[1] - 0.42, 'concrete').flat(2.4).ease(5.8, 2.6).flat(3.5).ease(7, -2.3).flat(11).downTo(BASE);
  b.checkpoint(p.x - 6, p.y, { label: L('Le convoyeur', 'The conveyor') });

  // 5. Le convoyeur : trois tabliers montent et descendent au-dessus de la coulée.
  const x5 = p.x;
  melt(b, x5, x5 + 14.4, p.y - 2.6);
  for (let k = 0; k < 3; k++)
    b.mover({ path: [[x5 + 2.55 + k * 4.65, p.y - 0.75], [x5 + 2.55 + k * 4.65, p.y + 0.3]], shape: tray(4.3, 0.45), skin: 'grate', speed: 0.9, drive: { type: 'cycle', pause: 0.6, phase: k * 0.12 } });
  p = b.pen(x5 + 14.4, p.y - 0.75, 'steel').line(1, 0.65).flat(12).downTo(BASE);
  b.checkpoint(p.x - 7, p.y, { label: L('La sortie', 'The way out') });

  // 6. La sortie : descente, grand saut par-dessus la dernière coulée, et la cour d'expédition.
  p = b.pen(p.x, p.y, 'asphalt').ease(12, -3.6).flat(4).kicker(6, 25).downTo(BASE);
  const lip = p.pos;
  melt(b, lip[0], lip[0] + 8, lip[1] - 3.4);
  p = b.pen(lip[0] + 8, lip[1] - 0.9, 'asphalt').landing(8, 20).flat(12).bumps(2, 3.6, 0.45).flat(6).kicker(3, 14).downTo(BASE);
  p = b.pen(p.x + 3, p.y - 0.3, 'asphalt').landing(4, 10).flat(18).downTo(BASE);

  // habillage : four de réchauffage au départ, brûleurs, presse, parc à bobines, puis l'air frais de la cour
  const c = b.checkpoints.map((q) => q.x);
  const { on, hang, paint, post } = dresser(b);
  on('furnace', -9.5, { s: 1.3 }).deco('stack', -4, 0).deco('sign', 5.5, 0, { text: 'Laminoir 2' });
  hang('ladle', 3, 8.5);
  on('pipes', 25.6, { w: 4 });
  paint('Four 1', -7);
  paint('Brames', 31, 4.4, 1.7);
  on('lamp', c[0] - 3.4);
  on('drum', c[0] - 5);
  on('pipes', c[0] + 12.4, { w: 5, h: 2 });
  on('furnace', c[0] + 24, { s: 1 });
  paint('Brûleurs', c[0] + 14, 3, 1.6);
  on('lamp', c[1] - 3);
  hang('chain', c[1] + 7, 8.5, { h: 4 });
  paint('Presse A', c[1] + 13.5, 3, 1.6);
  paint('Presse B', c[1] + 26.5, 3, 1.6);
  on('sparks', c[1] + 18.4);
  on('drum', c[2] - 3.4).deco('forklift', c[2] + 3.5, b.checkpoints[2].y);
  on('sign', c[3] - 3.6, { text: 'Bobines' });
  on('lamp', c[3] + 3.4);
  hang('ladle', c[3] + 13, 9);
  paint('Coulée continue', c[3] - 4, 3, 1.4);
  on('arrow', c[4] - 3);
  on('stack', c[4] + 9);
  on('floodlight', c[4] + 5.6);
  paint('Sortie', c[4] + 1.5, 3, 1.8);
  on('containers', p.x - 3.4, { w: 6.2, h: 5.2, paint: 3 });
  on('lamp', p.x - 13);
  // au premier plan, loin des dangers : rien ne doit cacher une flamme, un marteau ou une plaque
  post(c[0] + 3.6);
  post(c[2] + 5.4, 0.6);
  post(p.x - 14.5);

  return tidy(b.build({
    id: 'foundry-1',
    world: 'foundry',
    index: 1,
    kind: 'race',
    name: { fr: 'Le laminoir', en: 'The rolling mill' },
    hint: { fr: 'Une petite flamme annonce la grande : attends, puis passe.', en: 'A small flame warns of a big one: wait, then go.' },
    spawn: [0, 0] as Vec,
    finish: { x: p.x - 11, y: p.y - 1, w: 6, h: 10 },
    killY: KILL,
    medals: { gold: 38.5, silver: 49.5, bronze: 80.5 },
    weather: 'embers',
  }));
}

// ───────────────────────── foundry-2 : au-dessus de la coulée ─────────────────────────
/** Course. On traverse la halle de coulée par les hauteurs : passerelles, pont suspendu, bobines, poches, crochets. */
function foundry2(): LevelDef {
  const b = new Builder();

  // 1. L'accès : la rampe raide oblige à se pencher, puis on saute sur la passerelle.
  let p = b.pen(-14, 0, 'concrete').flat(26).ease(5.2, 3).flat(4.6).ease(5, 1.4).flat(4).downTo(BASE);
  p = b.pen(p.x, p.y, 'grate').flat(3).kicker(4, 18).slab(0.5);
  const s1 = p.pos;
  melt(b, s1[0] - 6.4, s1[0] + 6.4, s1[1] - 5);
  p = b.pen(s1[0] + 4.8, s1[1] - 0.8, 'grate').landing(5, 15).flat(10).slab(0.5);
  b.checkpoint(p.x - 5.5, p.y, { label: L('Le pont suspendu', 'The hanging bridge') });

  // 2. Le pont suspendu : il plie sous le poids, on y roule gaz coupé en deux ; puis un second qui monte.
  let q = p.pos;
  b.bridge({ from: [q[0], q[1] - 0.05], to: [q[0] + 15, q[1] - 0.05], links: 15, skin: 'grate' });
  melt(b, q[0] - 2, q[0] + 34, q[1] - 5);
  p = b.pen(q[0] + 15, q[1], 'steel').flat(6.5).slab(0.6);
  q = p.pos;
  b.bridge({ from: [q[0], q[1] - 0.05], to: [q[0] + 10, q[1] + 1.75], links: 10, skin: 'grate' });
  p = b.pen(q[0] + 10, q[1] + 1.8, 'steel').flat(12).slab(0.6);
  b.checkpoint(p.x - 7, p.y, { label: L('Les grosses bobines', 'The big coils') });

  // 3. Les grosses bobines : creux profonds, il faut doser entre deux sommets. Jet de vapeur à la sortie.
  q = p.pos;
  coils(b, q[0] + 1.95, q[1] - 0.05, 5, 3.9, { r: 1.7, dip: 0.44 });
  b.pen(q[0] - 1, q[1] - 3.4, 'beam').flat(21.5).slab(0.5);
  p = b.pen(q[0] + 19.5, q[1] - 0.49, 'steel').flat(2.4).ease(5.4, 3).flat(17).slab(0.6);
  jet(b, p.x - 14.6, p.y, { look: 'steam', phase: 0.2 });
  b.checkpoint(p.x - 6.5, p.y, { label: L('Les couvercles', 'The ladle lids') });

  // 4. Les poches de coulée : deux couvercles se balancent au-dessus du bain. On saute dessus au bon moment, sans s'arrêter.
  q = p.pos;
  const lid = [-2.6, 0, -2.3, -0.7, 2.1, -0.7, 2.7, 0.34, 2.1, 0.16, 1.4, 0.03, 1.1, 0];
  p = b.pen(q[0], q[1], 'steel').flat(4).kicker(2.5, 11).slab(0.6);
  const p4 = p.pos;
  melt(b, p4[0] - 1, p4[0] + 25, q[1] - 3.6);
  b.mover({ path: [[p4[0] + 3.7, p4[1] - 0.55], [p4[0] + 5.4, p4[1] - 0.55]], shape: lid, skin: 'steel', speed: 1.5, drive: { type: 'cycle', pause: 0.4, phase: 0 } });
  p = b.pen(p4[0] + 9.1, p4[1] - 0.75, 'steel').landing(2.5, 11).flat(3.4).kicker(2.5, 11).slab(0.6);
  const r4 = p.pos;
  b.mover({ path: [[r4[0] + 3.7, r4[1] - 0.55], [r4[0] + 5.4, r4[1] - 0.55]], shape: lid, skin: 'steel', speed: 1.5, drive: { type: 'cycle', pause: 0.4, phase: 0.4 } });
  p = b.pen(r4[0] + 9.1, r4[1] - 0.75, 'steel').landing(2.5, 11).flat(12).slab(0.6);
  b.checkpoint(p.x - 6.5, p.y, { label: L('Les crochets', 'The crane hooks') });

  // 5. Les crochets : deux charges se balancent en travers d'une passerelle bosselée.
  q = p.pos;
  p = b.pen(q[0], q[1], 'grate').flat(12).ease(3, 0.6).ease(3, -0.6).flat(18).slab(0.5);
  melt(b, q[0] - 1, q[0] + 35, q[1] - 5);
  hook(b, q[0] + 7, q[1], 0);
  hook(b, q[0] + 23, q[1], 0.3);
  b.checkpoint(p.x - 6, p.y, { label: L('La plongée', 'The plunge') });

  // 6. La plongée : trois paliers en descente, brûleurs, puis le grand saut par-dessus la rigole.
  q = p.pos;
  p = b.pen(q[0] + 1.2, q[1] - 1.3, 'grate').landing(3, 14).flat(4.5).slab(0.5);
  p = b.pen(p.x + 1.2, p.y - 1.3, 'grate').landing(3, 14).flat(4.5).slab(0.5);
  p = b.pen(p.x + 1.2, p.y - 1.3, 'concrete').landing(5, 18).flat(5).downTo(BASE);
  melt(b, q[0] + 0.6, p.x - 10, p.y - 1.8);
  jet(b, p.x - 1.5, p.y, { phase: 0.5 });
  p = b.pen(p.x, p.y, 'concrete').flat(7).ease(5.5, 3).flat(9).kicker(5, 22).downTo(BASE);
  q = p.pos;
  melt(b, q[0], q[0] + 5.8, q[1] - 3.6);
  p = b.pen(q[0] + 5.8, q[1] - 1.2, 'concrete').landing(8, 22).flat(30).downTo(BASE);

  // habillage : la halle de coulée vue d'en haut, poches suspendues et bain rouge en dessous
  const c = b.checkpoints.map((q) => q.x);
  const { on, hang, paint, post } = dresser(b);
  on('sign', 6, { text: 'Coulée 4' });
  on('pipes', -4, { w: 7, h: 2.2 });
  on('furnace', -10.5, { s: 1.2 });
  paint('Accès passerelle', 4, 3.2, 1.5);
  on('lamp', 19.6);
  on('steam', 24.4);
  hang('ladle', c[0] + 13, 9.5, { s: 1.2 });
  on('lamp', c[0] - 2.6);
  hang('chain', c[0] + 24.5, 8, { h: 4 });
  hang('cables', c[0] + 31, 8.5, { w: 9 });
  on('drum', c[1] - 2.8);
  on('drum', c[1] - 2);
  on('sign', c[1] + 3.8, { text: 'Bobines 12 t' });
  hang('chain', c[1] + 14.6, 9, { h: 4.5 });
  on('lamp', c[2] - 3);
  hang('ladle', c[2] + 18, 8.6);
  hang('ladle', c[2] + 35, 9.2, { s: 1.15 });
  on('steam', c[3] - 3.2);
  on('sparks', c[3] + 16.4);
  on('lamp', c[3] + 22);
  on('arrow', c[4] - 2.8);
  hang('chain', c[4] + 11, 8, { h: 3.6 });
  on('pipes', c[4] + 28, { w: 6, h: 1.6 });
  paint('Rigole 4', c[4] + 28.5, 3, 1.6);
  on('furnace', p.x - 24, { s: 1.4 });
  on('lamp', p.x - 17);
  on('stack', p.x - 6);
  paint('Lingotières', p.x - 19, 3, 1.6);
  post(9.4);
  post(c[2] + 3.4, 0.5);
  post(p.x - 27);

  return tidy(b.build({
    id: 'foundry-2',
    world: 'foundry',
    index: 2,
    kind: 'race',
    name: { fr: 'Au-dessus de la coulée', en: 'Above the pour' },
    hint: { fr: 'Le pont plie : garde un filet de gaz et reste souple.', en: 'The bridge sags: keep a little throttle and stay loose.' },
    spawn: [0, 0] as Vec,
    finish: { x: p.x - 15, y: p.y - 1, w: 6, h: 10 },
    killY: KILL,
    medals: { gold: 31.5, silver: 40.5, bronze: 66 },
    weather: 'embers',
  }));
}

// ───────────────────────── foundry-3 : la poche de coulée ─────────────────────────
/** Entraide. Celui de devant passe, puis trouve de quoi aider l'autre : brûleurs, wagonnet, balance, dynamos, pont. */
function foundry3(): LevelDef {
  const b = new Builder();
  /** rideau de flammes permanent, coupé tant qu'une des plaques est tenue */
  const curtain = (x: number, y: number, by: string[], w = 1.8) => b.hazard({ look: 'fire', x: x - w / 2, y, w, h: 4.6, on: 1, off: 0, dir: 'up', disable: { any: by } });

  // 1. Les brûleurs. Premier rideau sur le plat ; ensuite deux rideaux enchaînés, plaque au sommet d'une butte.
  let p = b.pen(-14, 0, 'concrete').flat(42).downTo(BASE);
  b.plate({ id: 'a1', x: 8, y: 0, w: 2.4, signal: 'a1' });
  curtain(13.5, 0, ['a1', 'a2']);
  b.plate({ id: 'a2', x: 19.5, y: 0, w: 2.4, signal: 'a2' });
  p = b.pen(p.x, p.y, 'steel').ease(5, 2).flat(4.4).ease(5.6, -2).flat(11.4).downTo(BASE);
  b.plate({ id: 'a3', x: p.x - 19.2, y: p.y + 2, w: 2.4, signal: 'a3' });
  curtain(p.x - 1.2, p.y, ['a3', 'a4']);
  p = b.pen(p.x, p.y, 'concrete').flat(17).downTo(BASE);
  b.plate({ id: 'a4', x: p.x - 13, y: p.y, w: 2.4, signal: 'a4' });
  b.checkpoint(p.x - 4.6, p.y, duo(p.x - 4.6, p.y, L('Le wagonnet', 'The cart')));

  // 2. Le wagonnet : trop lourd pour une moto. À deux on le pousse jusqu'à la butée, où il sert de marche.
  const w = p.pos;
  p = heavyStep(b, w[0], w[1], 'cart', 'cart').flat(4.4).ease(5.4, 2.6).flat(16).downTo(BASE);
  // la herse ne tient ouverte que par le poids du wagonnet : un acrobate seul ne passe pas
  portcullis(b, 'cart-gate', w[0] + 9.4, w[1] + 1.12, 'cart');
  b.checkpoint(p.x - 9, p.y, duo(p.x - 9, p.y, L('La balance', 'The scales')));

  // 3. La balance. L'un saute la trémie, l'autre s'y laisse glisser et monte sur la nacelle basse : son poids lève la nacelle
  //    haute, qui devient un pont. De l'autre côté, une plaque lâche un lingot sur la nacelle haute, et ce contrepoids le remonte.
  const [cx, cy] = p.pos;
  const low = cy - 4.4;
  // une bosse : lancé, on la décolle et on atterrit en haut ; doucement, on roule par-dessus et on descend le toboggan
  p = b.pen(cx, cy, 'slag').flat(2.4).kicker(2.4, 20).line(0.4, 0.02).line(0.4, -0.16).line(0.4, -0.397).line(2.8, -2.8).landing(3, 45).flat(21).downTo(BASE);
  const hxB = cx + 26.9; // nacelle haute
  const hxA = cx + 34.5; // nacelle basse
  b.pen(cx + 9.7, cy + 0.2, 'grate').landing(1.6, 8).flat(13.8).slab(0.4);
  const top = cy + 0.088;
  b.balance({ id: 'scale', a: [hxA, low], b: [hxB, top - 0.2 - 1.4], w: 3.4, travel: 1.4, start: 0 });
  b.pen(hxB + 1.8, top - 0.14, 'grate').line(0.35, 0.14).flat(12).slab(0.4);
  p = b.pen(hxA + 1.8, low + 1.4, 'slag').flat(5).ease(5, 1.7).ease(7, -1.7).flat(17).downTo(BASE);
  b.pen(hxA - 1.8, low - 1.75, 'slag').flat(3.6).downTo(BASE);
  // glissoire et lingot de 420 kg au-dessus de la nacelle haute ; le vérin rouge le retient
  const slide = 0.4663; // 25°
  b.pen(hxB + 3.0, top + 3.2, 'hazard').line(3.4, 3.4 * slide).slab(0.35);
  b.prop({ id: 'ingot', kind: 'block', x: hxB + 4.5, y: top + 3.2 + 1.5 * slide + 0.47, w: 1.5, h: 0.8, angle: 0.4363, mass: 420, friction: 0.05, skin: 'steel' });
  b.mover({ id: 'chock', path: [[hxB + 3.4, top + 3.28], [hxB + 3.4, top + 5.1]], shape: [-0.12, 0, 0.12, 0.1, 0.12, 1.1, -0.12, 1.1], skin: 'beam', speed: 2.4, drive: { type: 'signal', signal: 'drop', returnSpeed: 6 } });
  // la grille haute ne s'ouvre que si l'autre pèse au fond de sa course : on ne saute pas la balance tout seul
  b.plate({ id: 'low', x: hxA, y: low - 1.4, w: 3.2, signal: 'low' });
  portcullis(b, 'grille', hxB + 7.2, top, 'low');
  b.plate({ id: 'drop', x: hxB + 10.2, y: top, w: 2.4, signal: 'drop' });
  b.checkpoint(p.x - 9, p.y, duo(p.x - 9, p.y, L('Les dynamos', 'The dynamos')));

  // 4. Les dynamos : celui qui attend sur la plaque cale la dynamo de l'autre, dont la charge lève la vanne.
  const [dx, dy] = p.pos;
  const roller = (x: number, sig: string) => {
    b.dyno({ id: sig, x, y: dy, signal: sig, charge: 1.6, decay: 3 });
    b.mover({ id: `${sig}-chock`, path: [[x + 1.95, dy - 0.62], [x + 1.95, dy]], shape: [-0.18, -0.5, 0.5, -0.5, 0.34, 0.42, -0.1, 0.42], skin: 'hazard', speed: 1.6, drive: { type: 'signal', signal: 'valve' } });
  };
  p = b.pen(dx, dy, 'concrete').flat(3.4).downTo(BASE);
  p = b.pen(p.x, dy - 0.5, 'concrete').flat(1.2).downTo(BASE);
  p = b.pen(p.x, dy, 'concrete').flat(19).downTo(BASE);
  roller(dx + 4, 'd1');
  b.plate({ id: 'valve', x: p.x - 9.2, y: dy, w: 2.6, signal: 'valve', hold: 1.4 });
  b.mover({ id: 'gate', path: [[p.x - 7, dy], [p.x - 7, dy + 2.9]], shape: [-0.25, 0, 0.25, 0, 0.25, 3.4, -0.25, 3.4], skin: 'steel', speed: 2.2, drive: { type: 'analog', signal: { any: ['d1', 'd2'] } } });
  b.box(p.x - 7.35, dy + 3.1, 0.7, 3.6, 'beam');
  p = b.pen(p.x, dy - 0.5, 'concrete').flat(1.2).downTo(BASE);
  roller(p.x - 0.6, 'd2');
  p = b.pen(p.x, dy, 'concrete').flat(16).downTo(BASE);
  b.checkpoint(p.x - 6.5, p.y, duo(p.x - 6.5, p.y, L('Le dernier pont', 'The last bridge')));

  // 5. Le dernier pont : il faut le tenir baissé, d'abord depuis la rampe, puis depuis l'autre rive.
  const e = p.pos;
  b.plate({ id: 'e1', x: e[0] + 3, y: e[1], w: 2.4, signal: 'e1' });
  p = b.pen(e[0], e[1], 'steel').flat(8).downTo(BASE);
  melt(b, p.x, p.x + 7.2, p.y - 2.8);
  b.rotor({ id: 'span', x: p.x + 0.1, y: p.y - 0.16, shape: [0, -0.16, 7, -0.16, 7, 0.16, 0, 0.16], skin: 'grate', from: 1.25, to: 0, speed: 0.9, drive: { type: 'signal', signal: { any: ['e1', 'e2'] } } });
  p = b.pen(p.x + 7.2, p.y, 'steel').flat(3).ease(5.4, 2.6).flat(6).downTo(BASE);
  b.plate({ id: 'e2', x: p.x - 3.4, y: p.y, w: 2.4, signal: 'e2' });
  p = b.pen(p.x, p.y, 'concrete').ease(8, -2.6).flat(29).downTo(BASE);
  // dernier checkpoint après le pont : si l'un est déjà arrivé, l'autre peut toujours finir seul
  b.checkpoint(p.x - 21, p.y, duo(p.x - 21, p.y, L('Le quai de départ', 'The loading dock')));

  // habillage : l'atelier des poches, du four d'attente au quai de départ
  const c = b.checkpoints.map((q) => q.x);
  const { top: ground, on, hang, paint, post } = dresser(b);
  on('furnace', -9, { s: 1.2 });
  on('sign', 3.4, { text: 'Poche 7' });
  paint('Atelier des poches', 1, 3.2, 1.5);
  on('pipes', 24, { w: 5, h: 1.8 });
  hang('chain', 30.4, 8.6, { h: 4 });
  paint('Brûleurs', 35.2, 4.6, 1.6);
  on('drum', c[0] - 4.4);
  on('lamp', c[0] - 3.4);
  paint('Quai 2', c[0] + 6, 3.2, 1.6);
  on('sparks', c[0] + 15.9);
  on('lamp', c[1] - 3.6);
  on('sign', c[1] + 4, { text: 'Balance' });
  hang('ladle', hxB - 7.6, 9, { s: 1.1 });
  hang('cables', hxA + 6, 9.5, { w: 8 });
  b.deco('lamp', hxA - 8, ground(hxA - 8, low + 0.1), { s: 0.7 });
  b.deco('steam', hxA + 3.4, low + 1.4);
  on('drum', c[2] - 4);
  on('lamp', c[2] + 4.4);
  on('sign', dx + 9.4, { text: 'Vanne 3' });
  on('pipes', dx + 14, { w: 4, h: 2.4 });
  paint('Dynamos', dx + 11, 3, 1.6);
  on('lamp', c[3] - 3);
  hang('ladle', e[0] + 11.6, 9);
  on('furnace', p.x - 17, { s: 1.2 });
  on('arrow', p.x - 25);
  paint('Expédition', p.x - 12, 3, 1.6);
  on('lamp', p.x - 3.4);
  post(25.8);
  post(c[2] - 9.4, 0.5);
  post(p.x - 15.4);

  return tidy(b.build({
    id: 'foundry-3',
    world: 'foundry',
    index: 3,
    kind: 'coop',
    name: { fr: 'La poche de coulée', en: 'The ladle' },
    hint: { fr: 'Le premier passé tient la plaque pour l’autre. Seul, on ne va nulle part.', en: 'First one through holds the plate for the other. Nobody gets out alone.' },
    spawn: [0, 0] as Vec,
    spawnB: [-3, 0] as Vec,
    finish: { x: p.x - 13, y: p.y - 1, w: 10, h: 10 },
    killY: KILL,
    medals: { gold: 204.5, silver: 295, bronze: 511 },
    weather: 'embers',
  }));
}

// ───────────────────────── foundry-4 : la grande halle ─────────────────────────
/** Final. On traverse la halle à deux, on ouvre ensemble la porte du four, et tout s'embrase : sprint vers la sortie. */
function foundry4(): LevelDef {
  const b = new Builder();

  // 1. La bascule : le second fait contrepoids au bout gauche, ce qui tient la planche et ouvre la herse ; le premier monte.
  //    En haut, une plaque sort un vérin sous la planche : le second n'a plus besoin de contrepoids.
  const pv: Vec = [13.79, 3.04];
  // l'encoche au pied de la planche retient la roue arrière : sur une pente, les freins seuls laissent glisser
  let p = b.pen(-4.6, 0.3, 'concrete').flat(10.55).line(0.25, -0.3).flat(13.11).downTo(BASE);
  b.box(-5.2, 0.3, 0.8, 3.2, 'brick');
  b.seesaw({ id: 'tilt', x: pv[0], y: pv[1], len: 13, offset: -1.5 / 13, limit: 0.36, angle: 0.36, mass: 90, damping: 1.4, skin: 'grate' });
  b.plate({ id: 'weight', x: 7.294, y: 0.712, w: 2.4, angle: 0.36, signal: 'weight' });
  b.poly([[pv[0] - 0.9, 0], [pv[0] + 0.9, 0], [pv[0] + 0.12, pv[1] - 0.3], [pv[0] - 0.12, pv[1] - 0.3]], 'beam');
  b.mover({ id: 'jack', path: [[pv[0] + 3.4, pv[1] - 1.73], [pv[0] + 3.4, pv[1] + 1.02]], shape: [-0.3, -3.4, 0.3, -3.4, 0.3, 0, -0.3, 0], skin: 'steel', speed: 2.2, drive: { type: 'signal', signal: 'jack' } });
  p = b.pen(pv[0] + 4.82, 4.85, 'steel').flat(28).downTo(BASE);
  portcullis(b, 'herse', p.x - 21.4, p.y, { any: ['weight', 'jack'] });
  b.plate({ id: 'jack-plate', x: p.x - 14, y: p.y, w: 2.6, signal: 'jack' });
  b.checkpoint(p.x - 4.6, p.y, duo(p.x - 4.6, p.y, L('Le lingot', 'The ingot')));

  // 2. Le lingot : poussé à deux jusqu'à la butée, il sert de marche et sa plaque tient le pont baissé. Puis deux jets à passer ensemble.
  const w = p.pos;
  p = heavyStep(b, w[0], w[1], 'ingot', 'weigh').flat(5.4).downTo(BASE);
  melt(b, p.x, p.x + 7.2, p.y - 2.8);
  b.rotor({ id: 'span', x: p.x + 0.1, y: p.y - 0.16, shape: [0, -0.16, 7, -0.16, 7, 0.16, 0, 0.16], skin: 'grate', from: 1.25, to: 0, speed: 0.8, drive: { type: 'signal', signal: 'weigh', returnSpeed: 3 } });
  p = b.pen(p.x + 7.2, p.y, 'steel').flat(16).downTo(BASE);
  b.checkpoint(p.x - 9, p.y, duo(p.x - 9, p.y, L('La butte aux brûleurs', 'The burner hill')));
  p = b.pen(p.x, p.y, 'steel').ease(5.4, 2.4).flat(11).ease(6, -2.4).flat(14).downTo(BASE);
  jet(b, p.x - 26.4, p.y + 2.4, { phase: 0 });
  b.checkpoint(p.x - 6, p.y, duo(p.x - 6, p.y, L('Le monte-charge', 'The hoist')));

  // 3. Le monte-charge : celui de devant fait tourner la dynamo, celui de derrière monte ; là-haut, il ouvre la grille du premier.
  const m = p.pos;
  p = b.pen(m[0], m[1], 'concrete').flat(4).downTo(BASE);
  p = b.pen(p.x, p.y - 0.5, 'concrete').flat(4).downTo(BASE);
  b.mover({ id: 'lift', path: [[m[0] + 6, m[1]], [m[0] + 6, m[1] + 3.9]], shape: slab(3.9, 0.45), skin: 'grate', speed: 2.2, drive: { type: 'analog', signal: 'dyno' } });
  p = b.pen(p.x, m[1], 'concrete').flat(6.4).downTo(BASE);
  p = b.pen(p.x, m[1] - 0.5, 'concrete').flat(1.2).downTo(BASE);
  const dx = p.x - 0.6;
  b.dyno({ id: 'dyno', x: dx, y: m[1], signal: 'dyno', charge: 1.6, decay: 3 });
  b.mover({ id: 'dyno-chock', path: [[dx + 1.95, m[1]], [dx + 1.95, m[1] - 0.62]], shape: [-0.18, -0.5, 0.5, -0.5, 0.34, 0.42, -0.1, 0.42], skin: 'hazard', speed: 1.6, drive: { type: 'signal', signal: 'grid' } });
  p = b.pen(p.x, m[1], 'concrete').flat(10.3).ease(5.5, 1.6).ease(7, -1.6).flat(14).downTo(BASE);
  b.mover({ id: 'grid', path: [[dx + 8, m[1]], [dx + 8, m[1] - 3.45]], shape: [-0.25, 0, 0.25, 0, 0.25, 3.4, -0.25, 3.4], skin: 'steel', speed: 2.4, drive: { type: 'signal', signal: 'grid' } });
  const up = b.pen(m[0] + 8.1, m[1] + 3.9, 'grate').flat(20.4).slab(0.4);
  b.plate({ id: 'grid-plate', x: up.x - 9.4, y: up.y, w: 2.6, signal: 'grid' });
  b.checkpoint(p.x - 6, p.y, duo(p.x - 6, p.y, L('La porte du four', 'The furnace door')));

  // 4. La porte du four : les deux motos sur la plaque, la porte s'ouvre, la halle prend feu. Chacun pour soi.
  const go = { not: 'go' };
  p = b.pen(p.x, p.y, 'steel').flat(9).downTo(BASE);
  b.plate({ id: 'go-plate', x: p.x - 5, y: p.y, w: 6.4, weight: 2, latch: true, signal: 'go' });
  b.mover({ id: 'door', path: [[p.x - 0.4, p.y], [p.x - 0.4, p.y + 4.4]], shape: [-0.35, 0, 0.35, 0, 0.35, 4.6, -0.35, 4.6], skin: 'hazard', speed: 5, drive: { type: 'signal', signal: 'go', latch: true } }); // reste ouverte même après une remise en place
  p = b.pen(p.x, p.y, 'concrete').flat(10).ease(6.6, 2.4).flat(8).kicker(4, 17).downTo(BASE);
  melt(b, p.x, p.x + 4.4, p.y - 3.6);
  p = b.pen(p.x + 4.4, p.y - 0.8, 'concrete').landing(6, 18).flat(16).downTo(BASE);
  jet(b, p.x - 5, p.y, { phase: 0.3, on: 0.9, off: 2.7, disable: go });
  let q = p.pos;
  coils(b, q[0] + 1.7, q[1] + 0.02, 4, 3.4, { r: 1.5, dip: 0.34 });
  b.pen(q[0], q[1] - 3, 'concrete').flat(13.6).downTo(BASE);
  p = b.pen(q[0] + 13.6, q[1] - 0.32, 'steel').flat(13).ease(8, -1.8).flat(8).downTo(BASE);
  hook(b, p.x - 22, p.y + 1.8, 0.1);
  jet(b, p.x - 3, p.y, { phase: 0.7, on: 0.9, off: 2.7, disable: go });
  p = b.pen(p.x, p.y, 'asphalt').flat(9).kicker(5, 20).downTo(BASE);
  melt(b, p.x, p.x + 6, p.y - 3.6);
  p = b.pen(p.x + 6, p.y - 1, 'asphalt').landing(7, 20).flat(34).downTo(BASE);

  // habillage : la halle entière, de plus en plus chaude jusqu'à la porte, puis la fuite vers la nuit
  const c = b.checkpoints.map((q) => q.x);
  const { on, hang, paint, post } = dresser(b);
  on('sign', 3.4, { text: 'Grande halle' });
  paint('Halle 1', 1, 3.2, 1.8);
  hang('chain', pv[0] - 3, 9.5, { h: 4 });
  on('lamp', c[0] - 3.4);
  on('drum', c[0] - 4.6);
  hang('ladle', c[0] + 24, 9, { s: 1.1 });
  paint('Lingots', c[0] + 9, 3.4, 1.7);
  on('steam', c[2] - 19);
  on('lamp', c[2] - 3.4);
  on('furnace', c[2] + 28.4, { s: 1 });
  on('sign', m[0] + 10.6, { text: 'Monte-charge' });
  paint('Halle 2', m[0] + 12, 3.2, 1.8);
  on('lamp', c[3] - 3.6);
  on('furnace', c[3] + 3.6, { s: 1.5 });
  paint('Porte du four', c[3] + 8, 3.2, 1.8);
  const run = p.x;
  for (const [x, w] of [[c[3] + 21, 9], [c[3] + 50, 10], [c[3] + 80, 11], [run - 38, 12]]) on('fireglow', x, { w });
  on('arrow', c[3] + 19);
  on('smoke', c[3] + 26);
  hang('ladle', c[3] + 44, 9.4, { s: 1.2 });
  on('smoke', c[3] + 58);
  hang('cables', c[3] + 67, 9.5, { w: 9 });
  on('smoke', c[3] + 88);
  on('arrow', run - 36);
  paint('Sortie', run - 30, 3.2, 2);
  on('floodlight', run - 24, { flip: true });
  on('containers', run - 5, { w: 6.2, h: 5.2, paint: 1 });
  post(c[0] - 5.6);
  post(c[3] + 24.5, 0.5);
  post(run - 26.5);

  return tidy(b.build({
    id: 'foundry-4',
    world: 'foundry',
    index: 4,
    kind: 'mixed',
    name: { fr: 'La grande halle', en: 'The great hall' },
    hint: { fr: 'Restez ensemble jusqu’à la porte du four. Après, chacun pour soi.', en: 'Stick together until the furnace door. After that, every rider for themselves.' },
    spawn: [2.4, 0.3] as Vec,
    spawnB: [-0.6, 0.3] as Vec,
    finish: { x: p.x - 22, y: p.y - 1, w: 14, h: 10 },
    killY: KILL,
    medals: { gold: 165.5, silver: 239.5, bronze: 414 },
    weather: 'embers',
  }));
}

export const foundry = (): LevelDef[] => [foundry1(), foundry2(), foundry3(), foundry4()];

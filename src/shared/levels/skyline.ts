import type { DecorDef, DecorKind, LevelDef, Vec } from '../types';
import { Builder, type Pen } from './builder';

/** Monde 3, le chantier : une tour en construction, la nuit, sous l'orage. On monte de la rue à l'héliport. */

const mm = (v: number) => Math.round(v * 1000) / 1000;

/** Sol ajouté après l'arrivée : la moto freine toute seule, il lui faut une vingtaine de mètres. */
const RUNOUT = 16;

/** Vide sous la piste entre x0 et x1 : la chute s'arrête à l'altitude y, pas en bas de la tour. */
const abyss = (b: Builder, x0: number, x1: number, y: number) => b.kill(mm(x0), mm(y - 14), mm(x1 - x0), 14);

/** Checkpoint au sol, point de réapparition de la seconde moto 2,8 m derrière. */
const cp = (b: Builder, x: number, y: number, fr: string, en: string) =>
  b.checkpoint(mm(x), mm(y), { spawn: [mm(x), mm(y)], spawnB: [mm(x - 2.8), mm(y)], label: { fr, en } });

/** Volée de marches à nez biseautés à 45° : une marche franche bloquerait la roue avant. */
const flight = (p: Pen, n: number, tread: number, h: number): Pen => {
  for (let i = 0; i < n; i++) p.line(Math.abs(h), h).flat(tread - Math.abs(h));
  return p;
};
/** Mur raide : pied arrondi sur foot mètres, puis pente droite jusqu'à la hauteur h. */
const wall = (p: Pen, foot: number, deg: number, h: number): Pen => {
  const y0 = p.y;
  p.kicker(foot, deg);
  const left = h - (p.y - y0);
  if (left > 0) p.line(left / Math.tan((deg * Math.PI) / 180), left);
  return p;
};

/** Altitude du sol en x, pour poser le décor ; sous yMax s'il y a un plafond au-dessus de la piste. */
const topAt = (b: Builder, x: number, yMax = 1e9): number => {
  let best = -1e9;
  for (const { pts, ghost } of b.solids) {
    if (ghost) continue;
    for (let i = 0, n = pts.length; i < n; i += 2) {
      const [x0, y0, x1, y1] = [pts[i], pts[i + 1], pts[(i + 2) % n], pts[(i + 3) % n]];
      if (x0 === x1 || x < Math.min(x0, x1) || x > Math.max(x0, x1)) continue;
      const y = y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
      if (y <= yMax && y > best) best = y;
    }
  }
  return mm(best);
};
/** Crayon de décor : au sol, suspendu à h mètres au-dessus, ou peint sur la façade à d mètres sous le sol. */
const dresser = (b: Builder) => ({
  on: (kind: DecorKind, x: number, o: Partial<DecorDef> = {}) => b.deco(kind, mm(x), topAt(b, x), o),
  hang: (kind: DecorKind, x: number, h: number, o: Partial<DecorDef> = {}) => b.deco(kind, mm(x), mm(topAt(b, x) + h), o),
  paint: (text: string, x: number, d = 1.35, h = 0.95) => b.deco('text', mm(x), mm(topAt(b, x) - d), { text, h }),
  /** échafaudage tubulaire sous un plancher, de x0 à x1, sur n étages */
  tubes: (x0: number, x1: number, n = 2) => {
    for (let x = x0 + 1.6; x < x1 - 0.6; x += 3.2) for (let k = 1; k <= n; k++) b.deco('scaffolding', mm(x), mm(topAt(b, x) - 0.3 - k * 4), { h: 4 });
  },
});

/** Plateforme rectangulaire, dessus à y = 0. */
const slab = (w: number, t = 0.3): number[] => [-w / 2, -t, w / 2, -t, w / 2, 0, -w / 2, 0];

/**
 * Dynamo encastrée à partir de (x, y). La cale sort devant la roue avant quand une moto arrive sur les rouleaux
 * et que le coéquipier a pris place plus loin (signal armed) ; elle rentre quand il appuie sur free, sinon on
 * resterait prisonnier des rouleaux. Sans coéquipier devant, on passe à plat. Renvoie l'abscisse après la cale.
 */
const dynamo = (b: Builder, x: number, y: number, base: number, o: { id: string; signal: string; armed: string; free: string }): number => {
  const start = x + 1.2;
  b.pen(x, y - 0.5, 'concrete').flat(1.2).downTo(base);
  b.dyno({ id: o.id, x: mm(x + 0.58), y: mm(y), signal: o.signal });
  b.pen(start, y, 'steel').flat(1.12).line(0.01, -0.6).flat(0.4).line(0.01, 0.6).flat(2.46).downTo(base);
  b.plate({ id: `p-${o.id}`, x: mm(x - 0.5), y: mm(y), w: 3, hold: 0.6, signal: `sur-${o.id}` });
  b.mover({ id: `cale-${o.id}`, path: [[mm(start + 1.33), mm(y)], [mm(start + 1.33), mm(y + 0.42)]], shape: [-0.19, -0.5, 0.19, -0.5, 0.19, -0.12, 0.08, 0, -0.08, 0, -0.19, -0.12], skin: 'hazard', speed: 0.9, drive: { type: 'signal', signal: { all: [`sur-${o.id}`, o.armed, { not: o.free }] }, returnSpeed: 2 } });
  return start + 4;
};

/** skyline-1 : de la rue au plancher de la grue, par les échafaudages. */
function ascent(): LevelDef {
  const b = new Builder();
  const BASE = -16;

  // 0. La rue : deux dos-d'âne de câbles, une rampe de madriers, les deux premiers niveaux d'échafaudage
  b.pen(-14, 0, 'asphalt').flat(26).bumps(2, 2.8, 0.35).flat(9).downTo(BASE);
  let p = b.pen(26.6, 0, 'wood').ease(7, 3).flat(0.2).slab(0.35);
  p = b.pen(p.x, p.y, 'scaffold').flat(5).slab(0.3);
  p = b.pen(p.x + 2.4, p.y - 0.6, 'scaffold').flat(5).ease(6, 3.6).flat(4).slab(0.3);
  p = b.pen(p.x + 1.4, p.y - 0.7, 'scaffold').flat(9).slab(0.3);
  abyss(b, 26.7, p.x, -0.4);
  cp(b, p.x - 5.5, p.y, 'Escaliers', 'Stairs');

  // 1. Les volées d'escalier
  p = b.pen(p.x, p.y, 'concrete');
  flight(p, 6, 2, 0.4).flat(4);
  flight(p, 4, 1.1, -0.35).flat(4);
  flight(p, 5, 2.4, 0.5).flat(9).downTo(BASE);
  cp(b, p.x - 5.5, p.y, 'Planches', 'Planks');

  // 2. Les planches : sauts réguliers, puis un saut court sous un plancher bas
  const s2 = p.pos;
  p = b.pen(p.x, p.y, 'wood').kicker(3, 18).slab(0.35);
  p = b.pen(p.x + 3.2, p.y - 0.3, 'wood').flat(3.4).kicker(2.4, 18).slab(0.35);
  p = b.pen(p.x + 3.2, p.y - 0.3, 'wood').flat(3.4).kicker(2.4, 18).slab(0.35);
  p = b.pen(p.x + 3, p.y - 0.5, 'scaffold').flat(9).slab(0.3);
  b.pen(p.x - 7.5, p.y + 3, 'scaffold').flat(12).slab(0.3);
  abyss(b, s2[0], p.x + 1.6, s2[1] - 3.2);
  p = b.pen(p.x + 1.6, p.y - 0.5, 'concrete').flat(3);
  flight(p, 2, 2.4, 0.6).flat(9).downTo(BASE);
  cp(b, p.x - 6, p.y, 'Banches', 'Formwork');

  // 3. Les banches : deux murs raides
  p = b.pen(p.x, p.y, 'concrete').flat(4);
  wall(p, 4, 45, 4).flat(7).ease(6, -2.4).flat(5);
  wall(p, 4, 52, 4.4).flat(12).downTo(BASE);
  cp(b, p.x - 6, p.y, 'Passerelle', 'Footbridge');

  // 4. La passerelle suspendue
  const [bx, by] = p.pos;
  b.bridge({ from: [mm(bx), mm(by)], to: [mm(bx + 14), mm(by + 0.6)], links: 14 });
  p = b.pen(bx + 14, by + 0.6, 'scaffold').flat(5).ease(6, 4.4).flat(11).slab(0.3);
  const s4 = p.x;
  abyss(b, bx, s4, by - 3.2);
  cp(b, p.x - 6, p.y, 'Le grand vide', 'The big gap');

  // 5. Le grand saut entre les deux tours
  p = b.pen(p.x, p.y, 'steel').flat(8).kicker(5, 25).slab(0.35);
  abyss(b, s4, p.x + 7.5, p.y - 6);
  p = b.pen(p.x + 7.5, p.y - 1, 'concrete').landing(6, 24).flat(9);
  wall(p, 4, 48, 3.6).flat(18 + RUNOUT).downTo(BASE);
  const end: Vec = [p.x - RUNOUT, p.y];

  // Décor : la rue au pied du chantier, puis les étages numérotés jusqu'au plancher de la grue
  const { on, hang, paint, tubes } = dresser(b);
  const c = b.checkpoints.map((k) => k.x);
  on('lamp', -8);
  on('fence', -3, { w: 12 });
  on('sign', 6, { text: 'Chantier interdit' });
  on('containers', 11, { w: 6.2, h: 5.2, paint: 3 });
  on('forklift', 21);
  on('floodlight', 25);
  tubes(34, 39, 1);
  tubes(41.5, 46, 1);
  tubes(56.5, 65, 2);
  b.deco('crane', 20, -4, { s: 1.5 }).deco('crane', 150, 0, { s: 1.6, flip: true }).deco('crane', 285, 8, { s: 1.4 });
  paint('R+2', c[0] + 14);
  on('tarp', c[0] + 21);
  on('floodlight', c[1] - 3.5, { flip: true });
  tubes(c[1] + 6, c[1] + 26, 2);
  hang('chain', c[1] + 17, 7, { h: 3 });
  hang('sparks', c[1] + 33, 2.6);
  paint('R+5', c[2] - 2.5);
  on('girders', c[2] + 3);
  paint('R+7', c[2] + 20);
  on('barrier', c[2] + 22);
  hang('cables', c[3] + 13, 7.5, { w: 14 });
  on('lamp', c[3] + 4);
  tubes(c[3] + 20.5, c[3] + 25, 2);
  tubes(c[4] - 5, c[4] + 13, 3);
  on('cone', c[4] + 5);
  on('sign', c[4] + 8, { text: 'Attention au vide' });
  paint('R+11', c[4] + 34);
  on('floodlight', end[0] - 16);
  on('drum', end[0] - 2);
  b.deco('scaffolding', mm(c[4] + 1), mm(topAt(b, c[4]) - 3.5), { layer: 1, h: 4.2 });

  return b.build({
    id: 'skyline-1',
    world: 'skyline',
    index: 1,
    kind: 'race',
    name: { fr: 'Par les échafaudages', en: 'Up the scaffolding' },
    hint: { fr: 'Lâche les gaz avant la crête, garde la roue avant basse.', en: 'Ease off before the crest and keep the front wheel low.' },
    spawn: [0, 0],
    spawnB: [-2.8, 0],
    finish: { x: mm(end[0] - 9), y: mm(end[1] - 1), w: 6, h: 9 },
    killY: -8,
    medals: { gold: 36.5, silver: 46.5, bronze: 75.5 },
    weather: 'rain',
  });
}

/** skyline-2 : traversée des poutres, des bascules et des grues sous la pluie. */
function beams(): LevelDef {
  const b = new Builder();
  const BASE = -26;

  // 0. Poutrelles mouillées : montagnes russes à dents, faible adhérence
  b.pen(-14, 0, 'concrete').flat(24).downTo(BASE);
  abyss(b, 10.6, 60, -2.5);
  let p = b.pen(10, 0, 'wet').ease(6, 2.4).flat(2.5).ease(5, -1.4).flat(1.5).ease(6, 3).flat(2.5).slab(0.4);
  p = b.pen(p.x + 2.2, p.y - 0.7, 'wet').flat(3).ease(7, 4.4).flat(3.5).slab(0.4);
  abyss(b, p.x - 14.5, p.x + 1.5, p.y - 7);
  p = b.pen(p.x + 1.6, p.y - 0.8, 'concrete').flat(9).downTo(BASE);
  cp(b, p.x - 5.5, p.y, 'Bascules', 'Seesaws');

  // 1. Bascules : une seule, puis une plus haute, puis deux à la suite
  const see = (len: number, h: number, lim: number, mass = 110) => {
    // plus lourde à gauche : elle se remet toute seule en position de montée pour le suivant
    b.seesaw({ x: mm(p.x + 0.25 + len * 0.57), y: mm(p.y + h), len, offset: -0.07, limit: lim, mass, angle: lim, damping: 1.5, skin: 'beam' });
    return p.x + 0.5 + len;
  };
  const sy = p.y;
  const sx = p.x;
  let nx = see(7, 0.9, 0.3);
  p = b.pen(nx, p.y, 'beam').flat(6).slab(0.4);
  nx = see(8, 1.35, 0.36);
  p = b.pen(nx, p.y + 1, 'beam').flat(5.5).slab(0.4);
  nx = see(8, 1.35, 0.36);
  abyss(b, sx, nx, sy - 1.6);
  p = b.pen(nx, p.y + 1.1, 'concrete').flat(11).downTo(BASE);
  cp(b, p.x - 6, p.y, 'Boules de démolition', 'Wrecking balls');

  // 2. Boules de démolition : la première survole un creux où l'on est à l'abri, la seconde balaie un plancher
  p = b.pen(p.x, p.y, 'steel').flat(8).ease(4.4, -1.9).flat(3.6).ease(5.4, 1.9).flat(8).slab(0.4);
  b.pendulum({ id: 'boule-1', x: mm(p.x - 15.2), y: mm(p.y + 8.4), len: 7.4, r: 0.75, amp: 1.05, period: 4.6, phase: 0.63 });
  p = b.pen(p.x, p.y, 'steel').ease(5, 1.8).flat(13).bumps(3, 2.8, 0.2).flat(4.5).slab(0.4);
  b.pendulum({ id: 'boule-2', x: mm(p.x - 8), y: mm(p.y + 8.2), len: 7.2, r: 0.7, amp: 1.1, period: 4.6, phase: 0.12 });
  p = b.pen(p.x, p.y, 'concrete').ease(5, 2.2).flat(10).downTo(BASE);
  cp(b, p.x - 6, p.y, 'Les élingues', 'The slings');

  // 3. Les élingues : trois poutres suspendues à la grue, en va-et-vient ; toujours franchissables avec de l'élan
  p = b.pen(p.x, p.y, 'concrete').flat(5).kicker(3, 13).downTo(BASE);
  const gx = p.x;
  const gy = p.y;
  const lip = 0.346;
  for (let k = 0; k < 3; k++) {
    const x = gx + 2.2 + 2.7 + k * 7.6;
    const y = mm(gy - 0.5 - k * 0.15);
    b.mover({ id: `poutre-${k + 1}`, path: [[mm(x - 0.7), y], [mm(x + 0.7), y]], shape: [-2.7, -0.35, 2.7, -0.35, 2.7, lip, 1.95, 0.195, 1.2, 0.087, 0.45, 0.022, -0.3, 0, -2.7, 0], skin: 'beam', paint: 1, speed: 0.9, drive: { type: 'cycle', pause: 0.3, phase: mm(k * 0.37) } });
  }
  abyss(b, gx, gx + 25, gy - 2);
  p = b.pen(gx + 2.2 + 3 * 7.6, gy - 0.8, 'concrete').flat(10);
  p.ease(6, 4.4).flat(11).downTo(BASE);
  cp(b, p.x - 6, p.y, 'La toiture', 'The roof');

  // 4. La toiture : tuyaux, montée, tôle mouillée en pente, dernier saut
  p = b.pen(p.x, p.y, 'pipe').flat(2).bumps(4, 3.2, 0.28).flat(3).slab(0.4);
  abyss(b, p.x - 17, p.x + 54.8, p.y - 3);
  p = b.pen(p.x, p.y, 'steel').flat(10);
  p.ease(5.6, 4).flat(9).slab(0.5);
  p = b.pen(p.x + 2, p.y - 0.8, 'wet').landing(9, 21).flat(8).kicker(5, 22).slab(0.4);
  p = b.pen(p.x + 6.5, p.y - 1.1, 'concrete').landing(6, 22).flat(22 + RUNOUT).downTo(BASE);
  const end: Vec = [p.x - RUNOUT, p.y];

  // Décor : poutres levées à la grue, élingues au-dessus de chaque passage, flaques partout où ça glisse
  const { on, hang, paint, tubes } = dresser(b);
  const c = b.checkpoints.map((q) => q.x);
  on('floodlight', -6);
  on('sign', 4, { text: 'Sol glissant' });
  on('girders', -10);
  b.deco('crane', 40, -12, { s: 1.6 }).deco('crane', 178, -4, { s: 1.9 }).deco('crane', 290, 2, { s: 1.4, flip: true });
  hang('cables', 26, 8, { w: 20 });
  for (const x of [14.8, 25, 42]) hang('chain', x, 9, { h: 7 });
  paint('R+14', c[0] + 1);
  on('puddle', c[0] + 3, { w: 2.6 });
  on('barrier', c[0] - 2.4);
  hang('gantry', c[0] + 9.6, 5.2, { w: 6 });
  hang('gantry', c[0] + 24, 6, { w: 6 });
  paint('R+15', c[1] + 1);
  on('sign', c[1] + 4, { text: 'Démolition en cours' });
  tubes(c[1] + 6, c[1] + 21, 2);
  hang('sparks', c[1] + 27, 1.4);
  paint('R+16', c[2] - 2);
  on('floodlight', c[2] - 3.6, { flip: true });
  on('cone', c[2] + 3.4);
  for (let q = 0; q < 3; q++) for (const u of [-2.2, 2.2]) b.deco('chain', mm(gx + 4.9 + q * 7.6 + u), mm(gy + 7), { h: 7.2 });
  b.deco('gantry', mm(gx + 12.5), mm(gy + 7), { w: 14 });
  on('tarp', c[3] - 9);
  paint('R+18', c[3] - 3);
  on('drum', c[3] + 2.6);
  tubes(c[3] + 6, c[3] + 24, 2);
  on('puddle', c[3] + 58, { w: 3 });
  on('barrier', c[3] + 44);
  hang('cables', c[3] + 60, 8, { w: 16 });
  on('girders', end[0] - 3);
  b.deco('cables', mm(c[1] + 12), mm(topAt(b, c[1]) + 9), { layer: 1, w: 14 });

  return b.build({
    id: 'skyline-2',
    world: 'skyline',
    index: 2,
    kind: 'race',
    name: { fr: 'Poutres sous la pluie', en: 'Beams in the rain' },
    hint: { fr: 'Sur l’acier mouillé, prends ton élan avant la pente.', en: 'On wet steel, build your speed before the slope.' },
    spawn: [0, 0],
    spawnB: [-2.8, 0],
    finish: { x: mm(end[0] - 12), y: mm(end[1] - 1), w: 6, h: 9 },
    killY: -8,
    medals: { gold: 37.5, silver: 48, bronze: 78.5 },
    weather: 'storm',
  });
}

/** skyline-3 : le puits d'ascenseur. Celui qui attend tient la machine, celui qui passe ouvre le chemin. */
function shaft(): LevelDef {
  const b = new Builder();
  const BASE = -30;

  // 1. Les nacelles à contrepoids : on pèse sur l'une, l'autre remonte et comble la fosse.
  //    Le premier passé appelle la poutre de la grue pour le second.
  b.pen(-12, 0, 'concrete').flat(16.9).downTo(BASE);
  b.pen(4.9, -1.6, 'concrete').flat(6).downTo(BASE);
  let p = b.pen(10.9, -1.3, 'concrete').line(1.5, 1.3).flat(10).downTo(BASE);
  const g1 = p.x;
  b.balance({ id: 'nacelles', a: [7.9, -0.65], b: [mm(g1 + 3), -0.65], w: 5.8, travel: 0.65, start: 1, bias: -45 });
  b.kill(g1, -8, 6, 7.55);
  b.mover({ id: 'poutre', path: [[mm(g1 + 3), 6], [mm(g1 + 3), -0.05]], shape: slab(5.8, 0.35), skin: 'beam', paint: 1, speed: 2, drive: { type: 'signal', signal: 'poutre' } });
  p = b.pen(g1 + 6, -0.1, 'concrete').flat(15).ease(7, 3.6).flat(14).downTo(BASE);
  b.plate({ id: 'p-poutre', x: mm(g1 + 12.5), y: -0.1, w: 2.4, signal: 'poutre' });
  cp(b, p.x - 7, p.y, 'La grande bascule', 'The long seesaw');

  // 2. La grande bascule : l'un sert de lest pendant que l'autre monte ; en haut, sa plaque commande le monte-charge.
  {
    const y0 = p.y;
    const px = p.x + 0.15 + 10.3;
    const top = y0 + 3.78;
    b.seesaw({ id: 'bascule', x: mm(px), y: mm(y0 + 1.95), len: 19.5, thick: 0.3, offset: -0.04, limit: 0.2, angle: 0.2, mass: 70, damping: 0.4, skin: 'beam' });
    const lx = px + 9;
    // étage bas, sous la mezzanine
    b.pen(p.x, y0 - 0.4, 'concrete').flat(lx + 13.5 - p.x).downTo(BASE);
    p = b.pen(lx, top, 'concrete').flat(13.5).slab(0.4);
    b.plate({ id: 'p-monte-a', x: mm(lx + 9.4), y: mm(top), w: 2.6, signal: 'monte', hold: 3 });
    const sx = lx + 13.5;
    b.pen(sx, y0 - 0.7, 'concrete').flat(5.6).downTo(BASE);
    b.mover({ id: 'monte-charge', path: [[mm(sx + 2.8), mm(y0 - 0.4)], [mm(sx + 2.8), mm(top)]], shape: slab(5.4), skin: 'grate', speed: 1.4, drive: { type: 'signal', signal: 'monte' } });
    p = b.pen(sx + 5.6, top, 'concrete').flat(10).downTo(BASE);
    b.plate({ id: 'p-monte-b', x: mm(sx + 8.6), y: mm(top), w: 2.4, signal: 'monte', hold: 3 });
  }
  const sy = p.pos;
  p = b.pen(p.x, p.y, 'scaffold').ease(6, 2.4).flat(4).slab(0.3);
  p = b.pen(p.x + 2.2, p.y - 0.7, 'scaffold').flat(15).slab(0.3);
  abyss(b, sy[0], p.x, sy[1] - 2.5);
  cp(b, p.x - 7, p.y, 'La dynamo', 'The dynamo');

  // 3. La dynamo sous la pluie : l'un accélère sur les rouleaux, l'autre monte. En haut, une plaque libère
  //    la dynamo, la suivante commande le treuil qui remonte le coéquipier.
  {
    const y0 = p.y;
    p = b.pen(p.x, y0, 'concrete').flat(4).downTo(BASE);
    p = b.pen(dynamo(b, p.x, y0, BASE, { id: 'dynamo', signal: 'dynamo', armed: 'appel', free: 'libre' }), y0, 'concrete').flat(8).downTo(BASE);
    const sx = p.x;
    b.plate({ id: 'p-appel', x: mm(sx + 2), y: mm(y0), w: 3.4, hold: 8, signal: 'appel' });
    const top = y0 + 4.4;
    b.pen(sx, y0 - 0.3, 'concrete').flat(4).downTo(BASE);
    b.mover({ id: 'ascenseur', path: [[mm(sx + 2), mm(y0)], [mm(sx + 2), mm(top)]], shape: slab(3.9), skin: 'grate', speed: 1.8, drive: { type: 'analog', signal: { any: ['dynamo', 'treuil'] } } });
    p = b.pen(sx + 4, top, 'concrete').flat(22).downTo(BASE);
    b.plate({ id: 'p-libre', x: mm(sx + 8), y: mm(top), w: 2.2, signal: 'libre' });
    b.plate({ id: 'p-treuil', x: mm(sx + 12), y: mm(top), w: 2.2, signal: 'treuil' });
  }
  cp(b, p.x - 5.5, p.y, 'Les ponts-levis', 'The drawbridges');

  // 4. Les ponts-levis : plaque à deux motos, puis il faut filer avant qu'ils se relèvent.
  {
    const y0 = p.y;
    p = b.pen(p.x, y0, 'steel').flat(9).slab(0.5);
    b.plate({ id: 'p-ponts', x: mm(p.x - 3.6), y: mm(y0), w: 5, weight: 2, hold: 6, signal: 'ponts' });
    const x0 = p.x;
    for (const x of [x0, x0 + 11.8]) {
      b.rotor({ id: `pont-${x === x0 ? 1 : 2}`, x: mm(x + 0.1), y: mm(y0 - 0.02), shape: [0, -0.3, 5.6, -0.3, 5.6, 0, 0, 0], skin: 'steel', paint: 2, from: 1.25, to: 0, speed: 1.4, drive: { type: 'signal', signal: 'ponts' } });
    }
    b.pen(x0 + 5.8, y0 - 0.1, 'concrete').flat(6).downTo(BASE);
    abyss(b, x0, x0 + 17.6, y0 - 1.2);
    p = b.pen(x0 + 17.6, y0 - 0.15, 'concrete').flat(14).downTo(BASE);
    b.plate({ id: 'p-ponts-b', x: mm(x0 + 23), y: mm(y0 - 0.15), w: 2.4, signal: 'ponts' });
  }
  p = b.pen(p.x, p.y, 'scaffold').ease(7, 2.4).flat(1).slab(0.3);
  abyss(b, p.x - 8, p.x, p.y - 5);
  p = b.pen(p.x, p.y, 'concrete').flat(17).downTo(BASE);
  cp(b, p.x - 8.5, p.y, 'Le bloc', 'The block');

  // 5. Le bloc : trop lourd pour une moto, il comble la fosse à deux. Le plafond empêche de sauter par-dessus.
  {
    const y0 = p.y;
    const cx = p.x - 8.5;
    const x0 = p.x;
    // auge plus étroite au fond : le bloc carré s'y centre tout seul, son dessus au niveau du sol
    b.poly([[mm(x0), mm(y0)], [mm(x0 + 0.175), mm(y0 - 1.2)], [mm(x0 + 1.575), mm(y0 - 1.2)], [mm(x0 + 1.75), mm(y0)], [mm(x0 + 1.75), BASE], [mm(x0), BASE]], 'wet');
    b.prop({ id: 'bloc', kind: 'block', x: mm(cx + 4.3), y: mm(y0 + 0.61), w: 1.2, h: 1.2, mass: 180, friction: 0.3, skin: 'concrete' });
    p = b.pen(x0 + 1.75, y0, 'concrete').line(0.25, 0.28).flat(14.5).downTo(BASE);
    b.box(mm(cx + 3), mm(y0 + 2.75), mm(x0 + 0.6 - cx), 0.4, 'concrete');
    for (const u of [cx + 3.6, x0 + 2.8]) b.deco('chain', mm(u), mm(y0 + 9), { h: 6 });
  }
  cp(b, p.x - 7, p.y, 'Le toit', 'The roof');

  // 6. Sortie sur le toit : faisable seul, car le premier arrivé n'aide plus personne
  p = b.pen(p.x, p.y, 'steel').flat(5).kicker(4, 20).slab(0.4);
  abyss(b, p.x, p.x + 4.5, p.y - 3.5);
  p = b.pen(p.x + 4.5, p.y - 0.7, 'concrete').landing(5, 16).flat(24 + RUNOUT).downTo(BASE);
  const end: Vec = [p.x - RUNOUT, p.y];

  // Décor : glissières et câbles des monte-charges, treuils, numéros d'étage peints dans le puits
  const { on, hang, paint, tubes } = dresser(b);
  const at = (id: string): number => {
    const m = b.mechs.find((q) => q.id === id)!;
    return m.kind === 'mover' ? m.path[0][0] : m.kind === 'balance' ? m.a[0] : m.kind === 'bridge' ? m.from[0] : m.x;
  };
  const c = b.checkpoints.map((q) => q.x);
  const lift = (id: string, w: number): void => {
    const m = b.mechs.find((q) => q.id === id)!;
    if (m.kind !== 'mover') return;
    const [x, y1] = m.path[1];
    b.deco('girders', x, mm(y1 + 4.4), { w, h: mm(y1 + 4.4 - m.path[0][1]) });
  };
  on('floodlight', -8);
  on('sign', -4.5, { text: 'Ascenseur en panne' });
  b.deco('crane', 30, -18, { s: 1.9 }).deco('crane', 190, -10, { s: 1.6, flip: true });
  hang('gantry', at('nacelles'), 5.6, { w: 7 });
  b.deco('gantry', mm(g1 + 3), 5.4, { w: 7 });
  for (const u of [-2, 2]) b.deco('chain', mm(at('nacelles') + u), 5.6, { h: 5.4 });
  paint('R+18', 16);
  paint('R+19', c[0] - 4);
  on('drum', c[0] + 5);
  on('sign', c[0] - 4.4, { text: 'Une moto en lest' });
  lift('monte-charge', 5.9);
  b.deco('pipes', mm(at('p-monte-a') - 4), mm(topAt(b, at('p-monte-a'), 5)), { w: 6, h: 1.4 });
  on('girders', at('p-monte-b') + 3.2);
  tubes(c[1] - 9, c[1] + 7, 2);
  paint('Dynamo', at('dynamo') - 0.4);
  on('puddle', at('dynamo') - 3.6, { w: 2.2 });
  lift('ascenseur', 4.4);
  paint('R+20', at('p-libre'));
  on('tarp', at('p-treuil') + 3);
  on('sign', at('p-ponts') - 4, { text: 'À deux, puis vite' });
  on('barrier', at('p-ponts-b') + 4);
  hang('cables', at('pont-2'), 8, { w: 18 });
  tubes(c[3] - 17, c[3] - 9, 2);
  paint('R+21', c[3] - 3);
  on('floodlight', c[3] - 4, { flip: true });
  hang('sparks', c[4] - 3, 2.4);
  on('cone', c[4] + 3);
  paint('R+22', c[4] + 26);
  on('floodlight', end[0] - 16);
  on('containers', end[0] - 4, { w: 6.2, h: 2.6, paint: 5 });

  return b.build({
    id: 'skyline-3',
    world: 'skyline',
    index: 3,
    kind: 'coop',
    name: { fr: 'Le puits d’ascenseur', en: 'The lift shaft' },
    hint: { fr: 'Celui qui attend tient la machine, celui qui passe ouvre le chemin.', en: 'Whoever waits works the machine, whoever crosses opens the way.' },
    spawn: [0, 0],
    spawnB: [-2.8, 0],
    finish: { x: mm(end[0] - 14), y: mm(end[1] - 1), w: 10, h: 9 },
    killY: -12,
    medals: { gold: 244.5, silver: 353.5, bronze: 611.5 },
    weather: 'storm',
  });
}

/** skyline-4 : final. On monte à deux jusqu'au sommet, puis on se départage sur la flèche de grue. */
function summit(): LevelDef {
  const b = new Builder();
  const BASE = -30;

  // 1. La grue à deux : une plaque de chaque côté fait traverser la poutre à celui qui est dessus
  b.pen(-12, 0, 'concrete').flat(27).downTo(BASE);
  let p = b.pen(34.2, -0.05, 'concrete').flat(17).downTo(BASE);
  b.plate({ id: 'p-grue-a', x: 6, y: 0, w: 2.4, signal: 'grue' });
  b.mover({ id: 'grue', path: [[18.6, 0], [30.6, 0]], shape: slab(7, 0.35), skin: 'beam', paint: 1, speed: 2.6, drive: { type: 'signal', signal: 'grue' } });
  b.plate({ id: 'p-grue-b', x: 42.5, y: -0.05, w: 2.4, signal: 'grue' });
  abyss(b, 15, 34.2, -0.9);
  p = b.pen(p.x, p.y, 'concrete');
  wall(p, 4, 48, 4.4).flat(15).downTo(BASE);
  cp(b, p.x - 7, p.y, 'Chacun sa dynamo', 'A dynamo each');

  // 2. Deux dynamos, un pont-levis : on l'abaisse pour l'autre, puis il l'abaisse pour toi.
  //    La plaque d'en face libère celui qui est calé sur ses rouleaux, d'un côté comme de l'autre.
  {
    const y0 = p.y;
    p = b.pen(dynamo(b, p.x, y0, BASE, { id: 'dynamo-a', signal: 'pont', armed: 'attente', free: 'libre' }), y0, 'concrete').flat(9).downTo(BASE);
    const x0 = p.x;
    b.rotor({ id: 'pont', x: mm(x0 + 0.1), y: mm(y0 - 0.02), shape: [0, -0.3, 5.2, -0.3, 5.2, 0, 0, 0], skin: 'steel', paint: 2, from: 1.25, to: 0, speed: 1.1, drive: { type: 'analog', signal: 'pont' } });
    abyss(b, x0, x0 + 5.4, y0 - 1);
    b.plate({ id: 'p-attente', x: mm(x0 - 2.8), y: mm(y0), w: 2.4, hold: 4, signal: 'attente' });
    p = b.pen(x0 + 5.4, y0 - 0.1, 'concrete').flat(9).downTo(BASE);
    b.plate({ id: 'p-libre', x: mm(x0 + 8.8), y: mm(y0 - 0.1), w: 2.6, signal: 'libre' });
    p = b.pen(dynamo(b, p.x, y0 - 0.1, BASE, { id: 'dynamo-b', signal: 'pont', armed: 'attente', free: 'libre' }), y0 - 0.1, 'concrete').flat(3).ease(6, 4.4).flat(16).downTo(BASE);
  }
  cp(b, p.x - 7, p.y, 'Le monte-charge', 'The hoist');

  // 3. Le bloc à nouveau, puis le monte-charge qui ne part qu'avec deux motos à bord
  {
    const y0 = p.y;
    const cx = p.x - 7;
    p = b.pen(p.x, y0, 'concrete').flat(1.5).downTo(BASE);
    const x0 = p.x;
    b.poly([[mm(x0), mm(y0)], [mm(x0 + 0.175), mm(y0 - 1.2)], [mm(x0 + 1.575), mm(y0 - 1.2)], [mm(x0 + 1.75), mm(y0)], [mm(x0 + 1.75), BASE], [mm(x0), BASE]], 'wet');
    b.prop({ id: 'bloc', kind: 'block', x: mm(cx + 4.3), y: mm(y0 + 0.61), w: 1.2, h: 1.2, mass: 180, friction: 0.3, skin: 'concrete' });
    b.box(mm(cx + 3), mm(y0 + 2.75), mm(x0 + 0.6 - cx), 0.4, 'concrete');
    for (const u of [cx + 3.6, x0 + 2.8]) b.deco('chain', mm(u), mm(y0 + 9), { h: 6 });
    p = b.pen(x0 + 1.75, y0, 'concrete').line(0.25, 0.28).flat(9).downTo(BASE);
    const y1 = p.y;
    const sx = p.x;
    const top = y1 + 8;
    b.pen(sx, y1 - 0.4, 'concrete').flat(7.6).downTo(BASE);
    b.mover({ id: 'monte-charge', path: [[mm(sx + 3.8), mm(y1)], [mm(sx + 3.8), mm(top)]], shape: slab(7.4, 0.4), skin: 'grate', speed: 1.5, drive: { type: 'signal', signal: 'monte' } });
    // la plaque commence assez loin du bord : le plateau ne part pas sous une moto à moitié montée
    b.plate({ id: 'p-monte', x: mm(sx + 4.6), y: mm(y1), w: 5, weight: 2, hold: 12, signal: 'monte' });
    p = b.pen(sx + 7.6, top, 'concrete').flat(20).downTo(BASE);
    b.plate({ id: 'p-monte-b', x: mm(sx + 14), y: mm(top), w: 2.4, signal: 'monte' });
  }
  cp(b, p.x - 7, p.y, 'Le sprint', 'The sprint');

  // 4. Le sprint : la barrière s'ouvre quand les deux sont prêts, et ne se referme plus jamais
  {
    const y0 = p.y;
    const gate = p.x - 1;
    b.plate({ id: 'p-depart', x: mm(p.x - 6), y: mm(y0), w: 6.5, weight: 2, signal: 'depart' });
    b.mover({ id: 'barriere', path: [[mm(gate), mm(y0)], [mm(gate), mm(y0 + 4)]], shape: [-0.15, 0, 0.15, 0, 0.15, 2.6, -0.15, 2.6], skin: 'hazard', speed: 3, drive: { type: 'signal', signal: 'depart', latch: true } });
    const jib = (from: { x: number }, to: Pen, y: number): void => void abyss(b, from.x, to.x, y - 2.5);
    const s1 = b.pen(p.x, y0, 'beam', { paint: 1 }).flat(9).bumps(2, 3.4, 0.28).flat(6).kicker(3.5, 14).slab(0.5);
    const s2 = b.pen(s1.x + 3.4, s1.y - 0.9, 'beam', { paint: 1 }).landing(4, 8).flat(7).ease(8.5, 4).flat(9).kicker(5, 16).slab(0.5);
    const s3 = b.pen(s2.x + 6.4, s2.y - 2.4, 'beam', { paint: 1 }).landing(9, 25).flat(10).ease(9, 4).flat(12).kicker(4, 15).slab(0.5);
    jib(p, s1, y0);
    jib({ x: s1.x }, s2, y0);
    jib({ x: s2.x }, s3, y0);
    p = b.pen(s3.x + 9, s3.y - 4, 'concrete').landing(9, 28).flat(28 + RUNOUT).downTo(BASE);
    abyss(b, s3.x, s3.x + 9, s3.y - 8);
  }
  const end: Vec = [p.x - RUNOUT, p.y];

  // Décor : le dernier étage, puis la flèche de la grue tenue par ses haubans, et l'héliport éclairé
  const { on, hang, paint } = dresser(b);
  const at = (id: string): number => {
    const m = b.mechs.find((q) => q.id === id)!;
    return m.kind === 'mover' ? m.path[0][0] : m.kind === 'balance' ? m.a[0] : m.kind === 'bridge' ? m.from[0] : m.x;
  };
  const c = b.checkpoints.map((q) => q.x);
  on('floodlight', -8);
  on('sign', 1.5, { text: 'Dernier étage' });
  b.deco('crane', 24, -20, { s: 2 }).deco('crane', 130, -10, { s: 1.6, flip: true });
  b.deco('gantry', 24.6, 6.4, { w: 14 });
  for (const u of [-2.6, 2.6]) b.deco('chain', mm(18.6 + u), 6.4, { h: 6.2 });
  paint('R+22', 2);
  on('tarp', 48);
  paint('R+23', c[0] - 3);
  on('puddle', c[0] + 3.4, { w: 2.4 });
  on('drum', c[0] - 4.4);
  paint('Dynamo A', at('dynamo-a') - 0.4);
  paint('Dynamo B', at('dynamo-b') - 0.4);
  hang('cables', at('pont') + 2, 7, { w: 12 });
  on('girders', c[1] - 5);
  on('sign', at('monte-charge') - 7, { text: 'Deux motos à bord' });
  {
    const m = b.mechs.find((q) => q.id === 'monte-charge')!;
    if (m.kind === 'mover') b.deco('girders', m.path[1][0], mm(m.path[1][1] + 4.6), { w: 8, h: mm(m.path[1][1] + 4.6 - m.path[0][1]) });
  }
  paint('Toit', c[2] - 4);
  on('floodlight', c[2] - 5);
  on('arrow', c[2] + 3.4);
  for (let x = c[2] + 14; x < end[0] - 50; x += 24) hang('cables', x, 9, { w: 22 });
  paint('H', end[0] - 16, 1.5, 1.2);
  on('floodlight', end[0] - 1.5, { flip: true });
  on('sign', end[0] - 21, { text: 'Héliport' });

  return b.build({
    id: 'skyline-4',
    world: 'skyline',
    index: 4,
    kind: 'mixed',
    name: { fr: 'Jusqu’à l’héliport', en: 'Up to the helipad' },
    hint: { fr: 'Montez ensemble jusqu’au sommet ; après la barrière, c’est chacun pour soi.', en: 'Climb to the top together; past the gate, it’s every rider for themselves.' },
    spawn: [0, 0],
    spawnB: [-2.8, 0],
    finish: { x: mm(end[0] - 17), y: mm(end[1] - 1), w: 8, h: 9 },
    killY: -12,
    medals: { gold: 217, silver: 313.5, bronze: 542.5 },
    weather: 'storm',
  });
}

export const skyline = (): LevelDef[] => [ascent(), beams(), shaft(), summit()];

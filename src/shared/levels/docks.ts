import type { DecorDef, DecorKind, LevelDef, SignalExpr, Skin } from '../types';
import { Builder } from './builder';

/** Bas des quais : sous le niveau de la mer, hors champ. */
const BASE = -14;

/**
 * Vide entre deux quais : un fond mouillé bien visible et une chute courte.
 * y = altitude du bord le plus bas ; depth = profondeur visible sous ce bord.
 */
function gap(b: Builder, x0: number, x1: number, y: number, depth = 3.6): void {
  b.box(r3(x0), r3(y - depth - 0.6), r3(x1 - x0), 0.6, 'wet');
  b.kill(r3(x0 - 0.2), r3(y - depth - 0.6), r3(x1 - x0 + 0.4), r3(depth - 1.3));
}

const CW = 6.1;
const CH = 2.6;

/** Pile de conteneurs peints : n de front, `levels` étages posés sur y0. Renvoie [x de droite, y du toit]. */
function stack(b: Builder, x: number, y0: number, n: number, levels: number, seed = 0): [number, number] {
  for (let l = 0; l < levels; l++)
    for (let i = 0; i < n; i++) b.container(r3(x + i * CW), r3(y0 + l * CH), (i * 3 + l * 5 + seed) % 8);
  return [r3(x + n * CW), r3(y0 + levels * CH)];
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Cale de lancement posée sur un toit ; renvoie la lèvre. */
function wedge(b: Builder, x: number, y: number, dx: number, deg: number, skin: Skin = 'steel'): [number, number] {
  const p = b.pen(x, y, skin).kicker(dx, deg);
  const lip = p.pos;
  p.downTo(y - 0.25);
  return [r3(lip[0]), r3(lip[1])];
}

/** Dernier quai : place pour s'arrêter après l'arrivée, puis une pile de conteneurs qui ferme le décor. */
function pier(b: Builder, x: number, y: number, dx: number, deg: number, skin: Skin, run: number, seed: number): void {
  const p = b.pen(x, y, skin).landing(dx, deg).flat(run + 34);
  const end = r3(p.x);
  const top = r3(p.y);
  p.downTo(BASE);
  stack(b, r3(end - CW), top, 1, 2, seed);
}

/** Altitude du sol fixe le plus haut en x, sous `below` (pour ne pas poser un décor sur un linteau). */
function surface(b: Builder, x: number, below = Infinity): number {
  let best = -Infinity;
  for (const s of b.solids) {
    if (s.ghost) continue;
    const n = s.pts.length;
    for (let i = 0; i < n; i += 2) {
      const x0 = s.pts[i];
      const x1 = s.pts[(i + 2) % n];
      if (x0 === x1 || Math.min(x0, x1) > x || Math.max(x0, x1) < x) continue;
      const h = s.pts[i + 1] + ((s.pts[(i + 3) % n] - s.pts[i + 1]) * (x - x0)) / (x1 - x0);
      if (h <= below && h > best) best = h;
    }
  }
  return best === -Infinity ? 0 : r3(best);
}
/** Pose un décor au sol. */
const put = (b: Builder, kind: DecorKind, x: number, o: Partial<DecorDef> = {}, below = Infinity) => b.deco(kind, x, surface(b, x, below), o);
/** Pilier de portique au premier plan, sans collision. */
const leg = (b: Builder, x: number, top: number, bottom: number, paint: number) => b.pen(x, top, 'beam', { ghost: true, paint }).flat(0.6).downTo(bottom);

/** L'embauche au crépuscule : le portail, l'atelier, le tas de gravier, la zone de chargement, le caboteur au bout du quai. */
function dressDocks1(b: Builder): void {
  b.deco('ship', 382, -3, { s: 1.1 }).deco('crane', 38, 0, { s: 1.1 }).deco('gantry', 205, 0, { s: 1.2 }).deco('gantry', 338, 0, { flip: true });
  put(b, 'fence', -9, { w: 8 });
  put(b, 'barrier', -5);
  put(b, 'sign', 4.5, { text: 'QUAI 1' });
  b.deco('text', 8, -3.4, { text: 'Quai 1', h: 2.2 }).deco('text', 82, 4.4, { text: 'Atelier', h: 1.8 }).deco('text', 230, 2.8, { text: 'Chargement', h: 1.6 }).deco('text', 345, -2.4, { text: 'Sortie', h: 1.8 });
  for (const x of [-2, 21, 57, 86, 112, 137, 174, 210, 239, 272, 294, 341, 383]) put(b, 'lamp', x);
  put(b, 'containers', 13, { w: 12.4, h: 5.2, paint: 1 });
  put(b, 'forklift', 28.5, { flip: true });
  put(b, 'arrow', 34);
  put(b, 'pipes', 53, { w: 7, h: 1.4 });
  put(b, 'drum', 62.5);
  put(b, 'drum', 63.4);
  put(b, 'containers', 80, { w: 6.2, h: 2.6, paint: 6 });
  put(b, 'arrow', 90);
  put(b, 'cone', 92.6);
  put(b, 'tires', 106);
  put(b, 'arrow', 117);
  put(b, 'cone', 119.4);
  put(b, 'tarp', 131);
  put(b, 'fence', 144, { w: 6 });
  put(b, 'cone', 150);
  put(b, 'floodlight', 171, { flip: true });
  put(b, 'barrier', 176);
  put(b, 'tires', 198);
  put(b, 'puddle', 206, { w: 2.6 });
  put(b, 'tarp', 220.8);
  put(b, 'girders', 227.5);
  put(b, 'drum', 236);
  put(b, 'forklift', 243.4);
  put(b, 'puddle', 264, { w: 3 });
  put(b, 'sign', 270, { text: 'LEVAGE' });
  put(b, 'barrier', 289);
  put(b, 'arrow', 302);
  put(b, 'cone', 323.6);
  put(b, 'containers', 343, { w: 12.4, h: 7.8, paint: 3 });
  put(b, 'arrow', 353);
  put(b, 'cone', 356.4);
  put(b, 'tires', 373);
  put(b, 'floodlight', 379);
  put(b, 'fence', 393, { w: 6 });
  leg(b, 47, 14, 0.5, 1);
  leg(b, 257, 16, 2, 5);
}

/** Le parc à conteneurs : on grimpe sur les piles, on traverse le portique, on plonge dans le sable. */
function dressDocks2(b: Builder): void {
  b.deco('gantry', 70, 0, { s: 1.3 }).deco('crane', 150, 0, { s: 1.4 }).deco('gantry', 262, 0, { s: 1.2, flip: true }).deco('ship', 350, -3);
  put(b, 'sign', 3.5, { text: 'PARC B' });
  b.deco('text', 6, -3.2, { text: 'Parc B', h: 2 }).deco('text', 226, -3, { text: 'Levage', h: 1.7 }).deco('text', 288, 2.6, { text: 'Halle 7', h: 2 });
  for (const x of [-3, 28, 52, 72, 92, 120, 149.5, 224, 262, 281.5, 296.5, 342]) put(b, 'lamp', x);
  put(b, 'containers', 9.5, { w: 6.2, h: 5.2, paint: 4 });
  put(b, 'forklift', 13.6);
  put(b, 'arrow', 34);
  put(b, 'cone', 49);
  put(b, 'arrow', 57.5);
  put(b, 'drum', 70);
  put(b, 'cone', 73);
  put(b, 'tarp', 87);
  put(b, 'sign', 94.6, { text: 'DOUCEMENT' });
  put(b, 'cone', 118);
  put(b, 'fence', 122.5, { w: 4 });
  put(b, 'arrow', 129.6);
  b.deco('containers', 155, -2, { w: 12.4, h: 5.2, paint: 0 }).deco('containers', 172, -2, { w: 18.6, h: 7.8, paint: 3 }).deco('scaffolding', 146.4, -2, { w: 4, h: 4.8 });
  put(b, 'floodlight', 162.5);
  put(b, 'drum', 167);
  put(b, 'arrow', 173.5);
  b.deco('cables', 138.5, 10.6, { w: 13, h: 7 });
  put(b, 'tires', 213.6);
  put(b, 'forklift', 218, { flip: true });
  put(b, 'puddle', 222, { w: 3 });
  put(b, 'sign', 229, { text: 'ATTENDS LA GRUE' });
  put(b, 'barrier', 254);
  put(b, 'tarp', 260.5);
  put(b, 'girders', 278.4);
  put(b, 'drum', 286);
  put(b, 'drum', 287);
  put(b, 'containers', 318.4, { w: 6.2, h: 5.2, paint: 2 });
  put(b, 'arrow', 323.6);
  put(b, 'cone', 326);
  put(b, 'floodlight', 347);
  put(b, 'fence', 361, { w: 6 });
  leg(b, 104, 15, -0.8, 2);
  leg(b, 256.4, 13, 0.2, 6);
}

/** Le bassin d'entraide : chaque machine a son poste, éclairé, avec son nom peint dessous. */
function dressDocks3(b: Builder): void {
  b.deco('crane', 20, 0, { s: 1.2 }).deco('gantry', 95, 0, { s: 1.2 }).deco('crane', 160, 0, { s: 1.3, flip: true }).deco('ship', 232, -3, { s: 0.9 });
  b.deco('text', 6, -3.2, { text: 'Pont 1', h: 1.9 }).deco('text', 43, -3, { text: 'Bascule', h: 1.7 }).deco('text', 87, -3, { text: 'Fonderie', h: 1.5 }).deco('text', 108, -3, { text: 'Dynamo', h: 1.7 }).deco('text', 156, 0.4, { text: 'Relais', h: 1.8 }).deco('text', 240, -3.6, { text: 'Remorqueur', h: 1.4 });
  for (const x of [-4, 17.5, 31, 46.5, 71, 88.4, 104, 205, 241]) put(b, 'lamp', x);
  for (const x of [121, 131, 143, 156, 163, 180]) put(b, 'lamp', x, { s: 0.9 }, 5.4);
  put(b, 'fence', -9, { w: 8 });
  put(b, 'containers', -5.5, { w: 6.2, h: 5.2, paint: 1 });
  put(b, 'sign', 13.6, { text: 'TIENS LA PLAQUE' });
  put(b, 'barrier', 29.5);
  put(b, 'drum', 38);
  put(b, 'tarp', 44.4);
  put(b, 'sign', 64.8, { text: 'VÉRIN' }, 5);
  put(b, 'girders', 73);
  put(b, 'tires', 83);
  for (const [x, y] of [[90.4, 5.35], [94.7, 5.35], [62.2, 9], [65.4, 9], [146.2, 10.2], [150, 10.2], [166.6, 10.2], [170.4, 10.2]]) b.deco('chain', x, r3(y + 4.6), { h: 4.6 });
  put(b, 'forklift', 103.2, { flip: true });
  put(b, 'pipes', 111, { w: 4, h: 1.2 });
  put(b, 'sparks', 126.6, {}, 2);
  put(b, 'drum', 126, {}, 2);
  b.deco('containers', 137.4, 0, { w: 12.4, h: 2.6, paint: 4 }).deco('scaffolding', 144, 0, { w: 3, h: 4.1 });
  put(b, 'barrier', 138, {}, 5.4);
  put(b, 'tires', 153.6, {}, 5.4);
  put(b, 'tarp', 173, {}, 5.4);
  put(b, 'drum', 182.6, {}, 5.4);
  put(b, 'floodlight', 190.5, { flip: true }, 5.4);
  put(b, 'arrow', 221);
  put(b, 'cone', 224.6);
  put(b, 'puddle', 218, { w: 2.6 });
  put(b, 'fence', 251, { w: 6 });
  leg(b, 77.5, 14, 0.4, 3);
}

/** Le cargo : la passerelle, le touret, la cale éclairée, puis tout le pont jusqu'à la proue. */
function dressDocks4(b: Builder): void {
  b.deco('gantry', 14, 0, { s: 1.3 }).deco('gantry', 74, 0, { s: 1.2, flip: true }).deco('crane', 176, 0, { s: 1.3 });
  b.deco('text', -4, -3.2, { text: 'Quai 4', h: 2 }).deco('text', 37, 0.2, { text: 'Marie-Galante', h: 1.6 }).deco('text', 66, -2.4, { text: 'Cale 2', h: 1.6 }).deco('text', 118, 1, { text: 'Pont principal', h: 1.6 }).deco('text', 240, 2.4, { text: 'Proue', h: 1.8 });
  for (const x of [-6, 4.2, 19.4, 36, 47.6, 89, 104, 131, 163, 197, 236]) put(b, 'lamp', x);
  for (const x of [58.4, 69.6]) put(b, 'lamp', x, { s: 0.55 }, 1);
  put(b, 'containers', -9, { w: 6.2, h: 7.8, paint: 5 });
  put(b, 'forklift', -3);
  put(b, 'sign', 21, { text: 'POUSSE LE TOURET' });
  put(b, 'fence', 27, { w: 3.6 });
  put(b, 'barrier', 41);
  put(b, 'sign', 47, { text: 'À DEUX' });
  put(b, 'pipes', 66.4, { w: 6, h: 1.4 }, 1);
  put(b, 'sign', 71.4, { text: 'GRUE' }, 1);
  put(b, 'drum', 70.8, {}, 1);
  b.deco('cables', 53, 11.5, { w: 6, h: 8 }).deco('cables', 64.5, 15, { w: 5, h: 5 });
  put(b, 'fence', 97, { w: 8 });
  put(b, 'containers', 107.5, { w: 12.4, h: 5.2, paint: 2 });
  put(b, 'arrow', 112);
  put(b, 'tarp', 128);
  put(b, 'arrow', 133);
  put(b, 'cone', 135);
  put(b, 'girders', 152);
  put(b, 'containers', 171, { w: 6.2, h: 2.6, paint: 7 });
  put(b, 'arrow', 176);
  put(b, 'pipes', 196.4, { w: 5, h: 1.2 });
  put(b, 'drum', 217);
  put(b, 'arrow', 222);
  put(b, 'floodlight', 243);
  put(b, 'fence', 252, { w: 6 });
  leg(b, 116, 17, 4.4, 1);
  leg(b, 190, 17, 5, 5);
}

/** Apprendre une chose à la fois : gaz, montée, tremplin, réception, bosses, première marche. */
function docks1(): LevelDef {
  const b = new Builder();

  // 1. Le portail : gaz, deux ralentisseurs tout doux, première côte
  const p1 = b.pen(-14, 0, 'asphalt').flat(38).bumps(2, 4, 0.28).flat(8);
  p1.ease(10, 3).flat(16);
  // 2. La rampe du hangar : assez raide pour cabrer si on ne se penche pas
  p1.ease(9, 6.6).flat(16).kicker(5, 16);
  const lip1 = p1.pos;
  p1.downTo(BASE);
  // 3. Deux tremplins, l'arrivée toujours visible et plus bas que le départ
  const p2 = b.pen(lip1[0] + 4, lip1[1] - 0.7, 'concrete').landing(5, 12).flat(13).kicker(5, 20);
  const lip2 = p2.pos;
  p2.downTo(BASE);
  gap(b, lip1[0], lip1[0] + 4, lip1[1] - 0.7);
  const p3 = b.pen(lip2[0] + 5, lip2[1] - 1, 'concrete').landing(6, 14).flat(14);
  gap(b, lip2[0], lip2[0] + 5, lip2[1] - 1);
  const cp1 = p3.x - 8;
  const y3 = r3(p3.y);
  // 4. Le plongeon : se pencher en avant pour épouser la descente
  p3.flat(3);
  const lip3 = p3.pos;
  p3.downTo(BASE);
  const p4 = b.pen(lip3[0] + 4.5, lip3[1] - 2.2, 'dirt').landing(13, 30).flat(6);
  gap(b, lip3[0], lip3[0] + 4.5, lip3[1] - 2.2, 2.6);
  // 5. Le tas de gravier : des bosses qui se dosent
  p4.bumps(5, 3.6, 0.42).flat(4).downTo(BASE);
  // 6. Le quai de chargement : une rampe qui calme l'élan, première marche, puis une deuxième
  const p5 = b.pen(p4.x, p4.y, 'concrete').flat(15);
  const cp2 = p5.x - 8;
  p5.ease(9, 6.4).flat(10).line(0.22, 0.18).flat(8.5).line(0.28, 0.24).flat(8);
  p5.ease(18, -6.82).flat(9);
  const cp3 = p5.x - 5;
  // 7. Tout ensemble : monter sur les conteneurs, sauter, redescendre vers le bateau
  p5.flat(4).downTo(BASE);
  const [x6, y6] = p5.pos;
  const p6 = b.pen(x6, y6, 'steel').ease(8.5, CH);
  p6.downTo(BASE);
  b.pen(p6.x, y6, 'concrete').flat(4 * CW + 4 + 2 * CW).downTo(BASE);
  const [xk, top] = stack(b, p6.x, y6, 4, 1, 2);
  const lip6 = wedge(b, xk - 4, top, 4, 14);
  gap(b, lip6[0], lip6[0] + 4, top, 2);
  const [xc] = stack(b, lip6[0] + 4, y6, 2, 1, 5);
  b.pen(xc, top, 'steel').ease(9, -CH).downTo(BASE);
  const xe = xc + 9;
  b.pen(xe, y6, 'asphalt').flat(20).kicker(5, 18).downTo(BASE);
  const lip7: [number, number] = [xe + 25, y6 + (5 * Math.tan((18 * Math.PI) / 180)) / 2];
  gap(b, lip7[0], lip7[0] + 5.5, lip7[1] - 1.2);
  pier(b, lip7[0] + 5.5, lip7[1] - 1.2, 6, 13, 'wood', 26, 3);
  b.checkpoint(60, 3).checkpoint(r3(cp1), y3).checkpoint(r3(cp2), r3(p4.y)).checkpoint(r3(cp3), r3(y6));

  dressDocks1(b);
  return b.build({
    id: 'docks-1',
    world: 'docks',
    index: 1,
    kind: 'race',
    name: { fr: 'Premier quai', en: 'First quay' },
    hint: { fr: 'Penche-toi en avant dans les montées, en arrière sur les tremplins.', en: 'Lean forward uphill, lean back on ramps.' },
    spawn: [0, 0],
    finish: { x: r3(lip7[0] + 26), y: r3(lip7[1] - 6), w: 6, h: 16 },
    killY: -12,
    medals: { gold: 37.5, silver: 48, bronze: 78 },
  });
}

/** Sur les conteneurs : petits sauts enchaînés, passerelle, tas de sable, plateforme de grue. */
function docks2(): LevelDef {
  const b = new Builder();
  /** sol du parc entre x0 et x1, avec chute courte dans le vide [g0, g1] sous l'altitude lip */
  const yard = (x0: number, x1: number, y: number, g0?: number, g1?: number, lip = 0) => {
    b.pen(r3(x0), y, 'asphalt').flat(r3(x1 - x0)).downTo(-9);
    if (g0 !== undefined && g1 !== undefined) b.kill(r3(g0), r3(y - 0.2), r3(g1 - g0), r3(lip - 2.2 - y));
  };
  // 1. Du quai aux toits : deux passerelles d'embarquement
  const p1 = b.pen(-14, 0, 'asphalt').flat(30).ease(9, CH);
  p1.downTo(-9);
  let [x, y] = stack(b, p1.x, 0, 2, 1, 2);
  const x1 = x + 9;
  b.pen(x, y, 'steel').ease(9, CH).downTo(0);
  // 2. Petits sauts enchaînés, toits à hauteur variée
  [x, y] = stack(b, x1, 0, 3, 2, 1);
  yard(p1.x, x, 0);
  b.checkpoint(r3(x - 13), y);
  let lip = wedge(b, x - 4, y, 4, 13);
  x = lip[0] + 3.2;
  [x, y] = stack(b, x, -0.3, 2, 2, 4);
  yard(lip[0], x, -0.3, lip[0], lip[0] + 3.2, y);
  lip = wedge(b, x - 4, y, 4, 14);
  x = lip[0] + 3.6;
  [x, y] = stack(b, x, -0.9, 3, 2, 6);
  yard(lip[0], x, -0.9, lip[0], lip[0] + 3.6, y);
  // 3. Un toit très court : trop vite, on le survole
  b.checkpoint(r3(x - 13), y);
  lip = wedge(b, x - 5, y, 5, 25);
  x = lip[0] + 3.4;
  [x, y] = stack(b, x, -0.9, 1, 2, 5);
  yard(lip[0], x, -0.9, lip[0], lip[0] + 3.4, y);
  const x3 = x;
  [x, y] = stack(b, x + 2.4, -2, 3, 2, 3);
  yard(x3, x, -2, x3, x3 + 2.4, y);
  // 4. La passerelle suspendue, puis la montée au portique
  b.checkpoint(r3(x - 7), y);
  b.bridge({ from: [x, y], to: [r3(x + 13), y], links: 12, skin: 'wood' });
  yard(x, x + 13.3, -2, x, x + 13, y - 1);
  x += 13;
  const x4 = x;
  const p3 = b.pen(x, y, 'grate').flat(6).ease(9, 6.4).flat(11);
  p3.slab(0.4);
  const cp2: [number, number] = [r3(p3.x - 7), r3(p3.y)];
  [x, y] = p3.pos;
  // 5. Le grand saut dans le tas de sable (salto facultatif)
  const p4 = b.pen(x, y, 'steel').flat(6).kicker(9, 28);
  lip = [r3(p4.x), r3(p4.y)];
  p4.slab(0.4);
  b.checkpoint(cp2[0], cp2[1]);
  const p5 = b.pen(lip[0] + 6.6, lip[1] - 2.8, 'dirt').line(11.4, -11.4 * 0.62).landing(5, 31.8).flat(6);
  yard(x4, lip[0] + 6.6, -2, lip[0] + 0.6, lip[0] + 6.6, 8.2);
  y = r3(p5.y);
  p5.downTo(-9);
  const p6 = b.pen(p5.x, y, 'concrete').flat(12);
  b.checkpoint(r3(p6.x - 6), y);
  // 6. La plateforme de grue
  p6.flat(4).kicker(3, 8).downTo(-9);
  x = r3(p6.x);
  y = r3(p6.y);
  // Son bout relevé sert de tremplin : lancé pendant qu'elle est à quai, on traverse d'une traite ; sinon on patiente à bord.
  // La phase la met à quai quand on arrive sans chute (17 à 21 s de course).
  b.mover({ id: 'grue', path: [[r3(x + 4.7), r3(y - 0.1)], [r3(x + 10.9), r3(y - 0.1)]], shape: [-4.5, -0.35, 4.5, -0.35, 4.5, 0.39, 3.9, 0.219, 3.3, 0.098, 2.7, 0.024, 2.1, 0, -4.5, 0], skin: 'steel', speed: 2.4, drive: { type: 'cycle', pause: 2.6, phase: 0.71 } });
  gap(b, x, x + 15.6, y);
  const p7 = b.pen(x + 15.6, y - 0.2, 'concrete').flat(16);
  b.checkpoint(r3(p7.x - 8), y - 0.2);
  // 7. Le quai de chargement et ses deux marches, puis le dernier saut
  p7.ease(9, 5.8).flat(9).line(0.26, 0.24).flat(7).line(0.3, 0.3).flat(7.5).ease(15, -5.6).flat(9).kicker(5, 20).downTo(-9);
  lip = [r3(p7.x), r3(p7.y)];
  gap(b, lip[0], lip[0] + 6, lip[1] - 1.6);
  pier(b, lip[0] + 6, lip[1] - 1.6, 7, 18, 'wood', 24, 1);
  dressDocks2(b);
  return b.build({
    id: 'docks-2',
    world: 'docks',
    index: 2,
    kind: 'race',
    name: { fr: 'La haute pile', en: 'High stacks' },
    hint: { fr: 'Dose les gaz : trop vite, tu survoles ta réception.', en: 'Ease off the gas: too fast and you fly past your landing.' },
    spawn: [0, 0],
    finish: { x: lip[0] + 27, y: lip[1] - 6, w: 6, h: 16 },
    killY: -7,
    medals: { gold: 34.5, silver: 44.5, bronze: 72 },
  });
}

/** Porte coulissante de `h` m sous un linteau : on ne passe que si le signal la lève. */
function door(b: Builder, x: number, y: number, signal: SignalExpr, h = 2.9): void {
  b.mover({ path: [[x, y], [x, r3(y + h)]], shape: [-0.2, 0, 0.2, 0, 0.2, h, -0.2, h], skin: 'hazard', speed: 2.4, drive: { type: 'signal', signal } });
  b.deco('girders', x, r3(y + 2 * h + 0.2), { w: 1.4, h: 2 * h });
}

/** Tout le vocabulaire de l'entraide, un outil à la fois ; la moto de tête change à chaque section. */
function docks3(): LevelDef {
  const b = new Builder();
  // 1. Le pont levis : celui de derrière tient la plaque, puis celui de devant lui rend la pareille
  b.pen(-14, 0, 'asphalt').flat(34).downTo(BASE);
  b.plate({ id: 'plaque-a', x: 10.5, y: 0, w: 3.2, signal: 'pont', hold: 0.4 });
  gap(b, 20, 26.6, 0);
  b.rotor({ id: 'pont', x: 26.65, y: 0, shape: [-6.7, -0.3, 0, -0.3, 0, 0, -6.7, 0], skin: 'steel', from: -1.2, to: 0, speed: 0.7, drive: { type: 'signal', signal: 'pont' } });
  b.plate({ id: 'plaque-b', x: 34.6, y: 0, w: 3.2, signal: 'pont', hold: 0.4 });
  // 2. La bascule : un contrepoids pour monter ; en haut, un vérin pour l'autre
  const q2 = b.pen(26.6, 0, 'concrete').flat(19.35).line(0.05, -0.32).flat(3).line(0.4, 0.32);
  q2.flat(60.9 - q2.x).downTo(BASE);
  b.checkpoint(41, 0, { spawn: [39, 0], spawnB: [42.4, 0], label: { fr: 'Reste derrière, sur la bascule : ton poids la retient.', en: 'Stay at the back of the seesaw: your weight holds it down.' } });
  b.seesaw({ id: 'bascule', x: 54.6, y: 1.86, len: 14.8, offset: -0.0811, mass: 60, limit: 0.23, angle: 0.23, damping: 0.4, skin: 'steel' });
  // la plaque montre où se poser ; sans elle, on passerait seul en prenant de l'élan
  b.plate({ id: 'plaque-p', x: 48.3, y: 0.46, w: 3.2, angle: 0.23, signal: 'contrepoids' });
  door(b, 61.15, 3.36, { any: ['contrepoids', 'verin'] });
  b.container(60.1, 6.4, 5);
  b.box(54.3, 0, 0.6, 1.66, 'beam', 1);
  b.mover({ id: 'verin', path: [[59.8, 0.2], [59.8, 2.94]], shape: [-0.45, -3, 0.45, -3, 0.45, 0, -0.45, 0], skin: 'pipe', speed: 2, drive: { type: 'signal', signal: 'verin' } });
  const q3 = b.pen(60.9, 3.36, 'brick').flat(9.6);
  b.plate({ id: 'plaque-c', x: 68, y: 3.36, w: 3.2, signal: 'verin', hold: 0.4 });
  q3.ease(12, -3.36).flat(95.6 - q3.x).downTo(BASE);
  // 3. Le bloc : trop lourd pour une moto ; il tombe sur la plaque et le panneau se referme
  b.checkpoint(86, 0, { spawn: [87.8, 0], spawnB: [84.6, 0], label: { fr: 'Le bloc est trop lourd pour un seul. Poussez à deux, penchés en arrière.', en: 'The block is too heavy for one. Push together, leaning back.' } });
  b.prop({ id: 'bloc', kind: 'block', x: 91.8, y: 0.535, w: 2.4, h: 1.05, mass: 100, friction: 1, skin: 'steel' });
  b.container(89.5, 2.75, 3);
  b.plate({ id: 'plaque-d', x: 97.9, y: -2.9, w: 4.4, signal: 'cale' });
  b.box(95.6, -3.5, 4.6, 0.6, 'concrete');
  b.kill(95.5, -2.3, 4.8, 1.2);
  b.mover({ id: 'panneau', path: [[100.25, -0.02], [95.55, -0.02]], shape: [0, -0.35, 4.7, -0.35, 4.7, 0, 0, 0], skin: 'steel', speed: 2, drive: { type: 'signal', signal: 'cale' } });
  // 4. La dynamo : l'un accélère sur les rouleaux, l'autre monte
  b.pen(100.2, 0, 'concrete').flat(13.75).downTo(BASE);
  b.checkpoint(108, 0, { spawn: [106.4, 0], spawnB: [109.6, 0], label: { fr: 'Accélère sur les rouleaux : le plateau monte avec l’autre.', en: 'Rev on the rollers: the platform lifts your partner.' } });
  b.box(113.9, -1, 4.8, 0.55, 'concrete');
  b.mover({ id: 'monte-charge', path: [[114, 0], [114, 4.6]], shape: [0, -0.35, 4.6, -0.35, 4.6, 0, 0, 0], skin: 'grate', speed: 2.2, drive: { type: 'analog', signal: { any: ['dynamo', 'haut'] } } });
  b.pen(118.7, 0, 'concrete').flat(3.32).downTo(BASE);
  b.box(122.02, -1.1, 1.2, 0.6, 'concrete');
  b.dyno({ id: 'dynamo', x: 122.6, y: 0, signal: 'dynamo' });
  // Sans ce plancher, une moto ne ressort pas des rouleaux : il ne s'efface que si l'autre est sur le plateau
  b.plate({ id: 'plaque-m', x: 116.3, y: -0.12, w: 4.2, signal: 'passager', hold: 4 });
  b.mover({ id: 'plancher', path: [[122.6, -0.34], [122.6, 0]], shape: [-0.59, -0.2, 0.59, -0.2, 0.59, 0, 0.5, 0.06, -0.5, 0.06, -0.59, 0], skin: 'grate', speed: 0.5, drive: { type: 'signal', signal: { not: 'passager' } } });
  b.pen(123.22, 0, 'concrete').flat(1.12).line(0.1, 0.55).flat(3.4).downTo(BASE);
  b.box(127.84, BASE, 1, 4.15 - BASE, 'brick');
  b.pen(128.84, 0, 'concrete').flat(16.91).downTo(BASE);
  const q5 = b.pen(118.75, 4.6, 'scaffold').flat(27);
  q5.slab(0.45);
  b.plate({ id: 'plaque-e', x: 126.4, y: 4.6, w: 3.2, signal: 'haut' });
  // 5. Le relais : trois plaques, deux portes. Aucun délai sur les plaques : sinon, lancé, on passerait seul
  b.checkpoint(134, 4.6, { spawn: [135.8, 4.6], spawnB: [132.6, 4.6], label: { fr: 'Trois plaques, deux portes : passez le relais.', en: 'Three plates, two doors: take turns.' } });
  b.plate({ id: 'plaque-f', x: 140.4, y: 4.6, w: 3.2, signal: 'r1' });
  // la troisième plaque ouvre aussi la première porte : un joueur tombé peut toujours rejoindre l'autre
  door(b, 148, 4.6, { any: ['r1', 'r2', 'r3'] });
  b.container(145, 7.6, 6);
  const q6 = b.pen(145.75, 4.6, 'steel').flat(4).ease(5.5, -0.7).flat(7).ease(4, 0.7).flat(4);
  b.plate({ id: 'plaque-g', x: 159, y: 3.9, w: 3.2, signal: 'r2' });
  door(b, 168.4, 4.6, { any: ['r2', 'r3'] });
  b.container(165.4, 7.6, 1);
  q6.flat(14);
  b.plate({ id: 'plaque-h', x: 176.4, y: 4.6, w: 3.2, signal: 'r3' });
  q6.flat(6);
  // 6. Descente ensemble jusqu'au remorqueur
  b.checkpoint(187, 4.6, { spawn: [185.4, 4.6], spawnB: [188.6, 4.6], label: { fr: 'Le plus dur est fait. Descendez au remorqueur !', en: 'The hard part is over. Ride down to the tug!' } });
  q6.flat(192 - q6.x).ease(12, -4.6).bumps(3, 4, 0.35).flat(9).kicker(5, 16).downTo(BASE);
  const lip: [number, number] = [r3(q6.x), r3(q6.y)];
  gap(b, lip[0], lip[0] + 4.5, lip[1] - 1);
  pier(b, lip[0] + 4.5, lip[1] - 1, 6, 13, 'wood', 24, 5);
  dressDocks3(b);
  return b.build({
    id: 'docks-3',
    world: 'docks',
    index: 3,
    kind: 'coop',
    name: { fr: 'À deux, c’est mieux', en: 'Better together' },
    hint: { fr: 'Personne ne passe seul. Le premier passé aide le second.', en: 'Nobody gets through alone. Whoever crosses first helps the other.' },
    spawn: [3, 0],
    spawnB: [-0.4, 0],
    finish: { x: lip[0] + 25, y: lip[1] - 6, w: 6, h: 16 },
    killY: -8,
    medals: { gold: 217.5, silver: 314.5, bronze: 544 },
  });
}

/** Embarquement à deux, puis sprint sur le pont : le premier à la proue gagne. */
function docks4(): LevelDef {
  const b = new Builder();
  // 1. Passerelle et lest. Au repos elle est à l'horizontale, face au haut de la nacelle ; la plaque l'abaisse vers le quai.
  const D = 3.2;
  b.pen(-16, 0, 'asphalt').flat(21.8).line(0.02, -0.24).flat(4.16).line(0.02, 0.24).flat(1.2).downTo(BASE);
  gap(b, 11.2, 18, 0, 3);
  b.plate({ id: 'plaque-a', x: 1.2, y: 0, w: 3.2, signal: 'passerelle', hold: 0.4 });
  b.rotor({ id: 'passerelle', x: 18, y: D, shape: [-8, -0.3, 0, -0.3, 0, 0, -8, 0], skin: 'grate', from: 0, to: 0.4115, speed: 0.28, drive: { type: 'signal', signal: 'passerelle' } });
  b.balance({ id: 'nacelles', a: [7.9, 1.6], b: [31, 1.16], w: 4, travel: 1.6, start: -1, bias: 15 });
  // le touret dort dans un creux ; une poussée et il roule tout seul jusqu'à la nacelle
  b.pen(18, D, 'steel').flat(4.6).line(1, -0.07).line(1, 0.05).line(4.35, -0.36).downTo(BASE);
  b.prop({ id: 'lest', kind: 'barrel', x: 23.6, y: 3.89, w: 1.5, mass: 340, friction: 0.05, skin: 'spool' });
  b.box(28.95, -1.25, 4.1, 0.6, 'steel');
  b.plate({ id: 'plaque-l', x: 31, y: -0.24, w: 4, signal: 'lest' });
  b.kill(29, -0.6, 4, 1.4);
  b.mover({ id: 'panneau', path: [[33.1, 2.8], [28.9, 2.8]], shape: [0, -0.3, 4.25, -0.3, 4.25, 0.3, 0, 0], skin: 'hazard', speed: 1.8, drive: { type: 'signal', signal: 'lest' } });
  const S = 3.1;
  b.pen(33.05, S, 'steel').flat(16.9).downTo(BASE);
  b.plate({ id: 'plaque-b', x: 38, y: S, w: 3.2, signal: 'passerelle', hold: 0.4 });
  // 2. La grande nacelle : il faut le poids des deux motos pour soulever la caisse
  b.checkpoint(43.4, S, { spawn: [41.8, S], spawnB: [45, S], label: { fr: 'Une moto ne pèse pas assez : montez à deux, sortez ensemble.', en: 'One bike is not heavy enough: get on together, ride off together.' } });
  const H = r3(S - 2.6);
  // 186 kg : une Mule seule (184) ne descend pas, deux Puces si ; et le second garde le temps de sortir en bas
  b.balance({ id: 'grande-nacelle', a: [64.5, 9], b: [53.05, r3(S - 1.3)], w: 6, travel: 1.3, start: -1 });
  b.prop({ id: 'caisse', kind: 'crate', x: 64.5, y: 7.7 + 1.02, w: 2, h: 2, mass: 186, friction: 1.2, skin: 'wood' });
  b.box(49.95, H - 0.9, 6.2, 0.6, 'steel');
  // plafond de cale : trop bas pour sortir en haut, assez haut pour que le second sorte même si la nacelle remonte un peu
  b.box(56.15, r3(H + 3.4), 15, 0.5, 'beam', 2);
  b.box(56.15, r3(H + 3.9), 0.5, 2.4, 'beam', 2);
  const p4 = b.pen(56.12, H, 'steel').flat(17.8);
  p4.downTo(BASE);
  // 3. La grue sort les motos de la cale, une par une
  b.checkpoint(58.7, H, { spawn: [64.8, H], spawnB: [57.8, H], label: { fr: 'La plaque commande la grue. Chacun son tour.', en: 'The plate runs the crane. Take turns.' } });
  // loin de la grue : en roulant dessus, on ne la fait pas partir sous le nez de celui qui embarque
  b.plate({ id: 'plaque-c', x: 61.2, y: H, w: 3.2, signal: 'grue' });
  const x3 = r3(p4.x + 0.1);
  const U = 4.3;
  b.box(x3 - 0.1, H - 1, 4.8, 0.6, 'steel');
  b.mover({ id: 'grue', path: [[x3, H], [x3, r3(U - 0.7)], [r3(x3 + 0.3), r3(U - 0.2)], [r3(x3 + 0.9), U], [r3(x3 + 7), U]], shape: [0, -0.35, 4.6, -0.35, 4.6, 0, 0, 0], skin: 'grate', speed: 1.7, drive: { type: 'signal', signal: 'grue', returnSpeed: 1.5 } });
  b.pen(x3 + 4.7, H + 0.6, 'steel').flat(6.95).downTo(BASE);
  b.kill(x3 + 4.7, H + 0.6, 6.9, 1.4);
  const q = b.pen(x3 + 11.65, U, 'steel').flat(20);
  const px = r3(x3 + 18);
  b.plate({ id: 'plaque-d', x: px, y: U, w: 3.2, signal: 'grue', hold: 0.4 });
  // 4. Le sprint : plus de checkpoint ensuite, il faudrait attendre l'autre
  const cp = r3(px + 8);
  b.checkpoint(cp, U, { spawn: [cp + 0.2, U], spawnB: [r3(cp + 3), U], label: { fr: 'Chacun pour soi ! Le premier à la proue gagne.', en: 'Every rider for themselves! First to the bow wins.' } });
  q.flat(cp + 13 - q.x).bumps(3, 4, 0.35).flat(6).kicker(5, 16).downTo(BASE);
  let lip: [number, number] = [r3(q.x), r3(q.y)];
  gap(b, lip[0], lip[0] + 4.5, lip[1] - 0.6);
  const r1 = b.pen(lip[0] + 4.5, lip[1] - 0.6, 'grate').landing(5, 10).flat(9).ease(9, 5.8).flat(11).kicker(5, 20);
  lip = [r3(r1.x), r3(r1.y)];
  r1.downTo(BASE);
  gap(b, lip[0], lip[0] + 6, lip[1] - 1.8);
  const r2 = b.pen(lip[0] + 6, lip[1] - 1.8, 'wood').landing(8, 24).flat(6).bumps(4, 3.6, 0.4).flat(7).kicker(5, 16);
  lip = [r3(r2.x), r3(r2.y)];
  r2.downTo(BASE);
  gap(b, lip[0], lip[0] + 4.5, lip[1] - 1);
  pier(b, lip[0] + 4.5, lip[1] - 1, 6, 13, 'steel', 22, 7);
  dressDocks4(b);
  return b.build({
    id: 'docks-4',
    world: 'docks',
    index: 4,
    kind: 'mixed',
    name: { fr: 'L’embarquement', en: 'All aboard' },
    hint: { fr: 'Montez à bord ensemble. Sur le pont, le premier à la proue gagne.', en: 'Board the ship together. On deck, first to the bow wins.' },
    spawn: [4.4, 0],
    spawnB: [1.2, 0],
    finish: { x: lip[0] + 24, y: lip[1] - 6, w: 6, h: 16 },
    killY: -8,
    medals: { gold: 169.5, silver: 245, bronze: 424 },
  });
}

export const docks = (): LevelDef[] => [docks1(), docks2(), docks3(), docks4()];

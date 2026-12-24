/**
 * Planches composées à partir des sorties brutes : moto sans garde-boue avant (il suit la roue, il est donc rangé
 * à part) et pilote découpé en pièces. Les coordonnées ci-dessous sont en pixels des images brutes (1024 × 1024) ;
 * celles de la planche obtenue sont reprises dans src/client/render/bike/sheets.ts : changer l'une oblige à changer l'autre.
 */
import sharp from 'sharp';

const N = 1024;
const poly = (pts) => `M${pts.map((p) => p.join(' ')).join('L')}Z`;

/** Masque anticrénelé (0..255) d'un ou plusieurs polygones. */
async function mask(...polys) {
  const svg = `<svg width="${N}" height="${N}"><path d="${polys.map(poly).join('')}" fill="#fff"/></svg>`;
  const { data } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data;
}
/** Copie où l'alpha est multiplié par le masque (keep) ou par son inverse. */
async function cut(p, keep, ...polys) {
  const m = await mask(...polys);
  const d = Buffer.from(p.d);
  for (let i = 3; i < d.length; i += 4) d[i] = Math.round((d[i] * (keep ? m[i] : 255 - m[i])) / 255);
  return { d, w: p.w, h: p.h };
}
/** Morceau découpé dans une vue complète, avec le trait sombre qui cerne déjà les corps. */
async function inked(p, pts, width = 5) {
  const svg = `<svg width="${p.w}" height="${p.h}"><path d="${poly(pts)}" fill="#0d0e10" stroke="#0d0e10" stroke-width="${width}" stroke-linejoin="round"/></svg>`;
  const { data } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = { d: data, w: p.w, h: p.h };
  const m = await sharp(Buffer.from(`<svg width="${p.w}" height="${p.h}"><path d="${poly(pts)}" fill="#fff"/></svg>`)).ensureAlpha().raw().toBuffer();
  const d = Buffer.from(p.d);
  for (let i = 3; i < d.length; i += 4) d[i] = Math.round((d[i] * m[i]) / 255);
  paste(out, { d, w: p.w, h: p.h }, [0, 0, p.w, p.h], 0, 0);
  return out;
}
/** Pose src (rectangle [x, y, w, h]) dans dst en (tx, ty), avec transparence. */
function paste(dst, src, [x, y, w, h], tx, ty) {
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const X = tx + i, Y = ty + j;
      if (X < 0 || Y < 0 || X >= dst.w || Y >= dst.h || x + i >= src.w || y + j >= src.h) continue;
      const s = ((y + j) * src.w + x + i) * 4, t = (Y * dst.w + X) * 4;
      const a = src.d[s + 3] / 255, b = dst.d[t + 3] / 255, o = a + b * (1 - a);
      if (o === 0) continue;
      for (let c = 0; c < 3; c++) dst.d[t + c] = Math.round((src.d[s + c] * a + dst.d[t + c] * b * (1 - a)) / o);
      dst.d[t + 3] = Math.round(o * 255);
    }
}
const blank = (w, h) => ({ d: Buffer.alloc(w * h * 4), w, h });
const ALL = [0, 0, N, N];
/** Range des morceaux [source, rectangle] sur une planche, à la position voulue. */
function sheet(w, h, items) {
  const out = blank(w, h);
  for (const [src, r, x, y] of items) paste(out, src, r, x, y);
  return out;
}

export const PIECES = {
  // corps n° 1, guidon du n° 0 : ses poignées, vues de bout, tombent sur GEO.bars
  'bike/puce-body': async (raw) => {
    const a = await raw(0), b = await raw(1);
    const bars = await cut(a, true, [[585, 268], [700, 268], [735, 345], [735, 400], [690, 400], [690, 365], [640, 358], [628, 326], [585, 320]]);
    const body = await cut(b, false,
      [[556, 256], [752, 256], [752, 314], [716, 320], [696, 319], [692, 333], [668, 331], [652, 342], [640, 326], [556, 312]],
      [[744, 378], [757, 378], [792, 502], [764, 502], [746, 437], [741, 424], [743, 410]]);
    const whole = blank(N, N);
    paste(whole, bars, ALL, 14, -5);
    paste(whole, body, ALL, 0, 0);
    const fender = await cut(a, true, [[640, 660], [650, 600], [690, 536], [719, 519], [731, 521], [738, 533], [762, 520], [753, 510], [766, 506], [772, 496], [830, 482], [912, 498], [912, 525], [772, 540], [776, 562], [746, 566]]);
    return sheet(660, 636, [[whole, [92, 264, 660, 444], 0, 0], [fender, [648, 486, 256, 166], 0, 460]]);
  },
  'bike/mistral-body': async (raw) => {
    const b = await raw(1);
    const A = [[676, 662], [676, 625], [700, 562], [735, 526], [756, 517], [767, 524], [771, 535], [776, 552], [700, 662]];
    const B = [[790, 511], [799, 504], [850, 488], [944, 505], [944, 532], [808, 540], [798, 544], [797, 522]];
    const hose = [[757, 433], [770, 428], [812, 501], [800, 526], [794, 521], [789, 507], [765, 446]];
    const body = await cut(b, false, A, [[794, 495], [944, 480], [944, 545], [796, 545]], [[785, 503], [800, 495], [800, 517], [794, 519], [789, 516]], hose);
    const fender = await cut(b, true, A, B);
    // plaque de phare empruntée à la Puce
    const mask = await cut(await raw(1, 'bike/puce-body'), true, [[694, 316], [714, 316], [746, 372], [745, 412], [738, 424], [728, 420], [716, 392], [706, 366], [694, 352]]);
    paste(body, mask, ALL, 23, 2);
    return sheet(712, 636, [[body, [86, 264, 712, 464], 0, 0], [fender, [682, 490, 258, 164], 0, 472]]);
  },
  'bike/mule-body': async (raw) => {
    const b = await raw(1);
    const A = [[694, 556], [699, 528], [734, 479], [745, 476], [758, 477], [768, 498], [724, 552]];
    const B = [[784, 459], [800, 444], [912, 444], [912, 482], [786, 487], [778, 467]];
    const body = await cut(b, false, A, B);
    const fender = await cut(b, true, A, B);
    // phare et feu arrière pris sur les vues complètes
    const lamp = await inked(await raw(0, 'bike/mule-full'), [[806, 288], [816, 272], [836, 262], [854, 262], [861, 275], [865, 304], [861, 334], [851, 349], [840, 349], [822, 339], [809, 324], [803, 306]]);
    const tail = await inked(await raw(1, 'bike/mule-full'), [[151, 340], [156, 338], [173, 342], [176, 358], [170, 362], [154, 367], [150, 356]]);
    const whole = blank(N, N);
    paste(whole, tail, [140, 328, 50, 50], 102, 428);
    paste(whole, body, ALL, 0, 0);
    paste(whole, lamp, [790, 250, 90, 110], 740, 352);
    return sheet(740, 580, [[whole, [86, 280, 740, 466], 0, 0], [fender, [696, 446, 214, 106], 0, 474]]);
  },
  // tout vient de la planche n° 1 (sans logo sur la botte), sauf le poing fermé et la minerve
  'pilot/parts': async (raw) => {
    const a = await raw(0), b = await raw(1);
    const cuff = [[780, 190], [900, 190], [900, 374], [878, 380], [850, 388], [826, 389], [780, 394]];
    const sleeve = await cut(b, true, cuff);
    const palm = await cut(b, true, [[815, 387], [850, 387], [875, 378], [900, 373], [920, 490], [815, 490]]);
    const fist = await cut(a, true, [[812, 344], [838, 338], [874, 326], [885, 326], [925, 440], [812, 450]]);
    return sheet(640, 690, [
      [b, [80, 70, 194, 384], 0, 0], [b, [452, 112, 126, 312], 200, 0], [sleeve, [786, 192, 100, 200], 332, 0], [b, [448, 590, 180, 386], 440, 0],
      [b, [94, 562, 164, 294], 0, 392], [a, [730, 664, 238, 200], 170, 392], [fist, [812, 322, 108, 126], 414, 392], [palm, [816, 370, 96, 116], 528, 392],
    ]);
  },
};

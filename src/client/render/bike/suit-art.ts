import { GEO } from '@shared/bikes';
import type { Atlas } from './atlas';
import { pipe } from './ink';
import { css, line, luma, mix, type Ctx, type Pt } from './paint';
import { blit, bone, dye, flat, region, type Map6, type Sheet } from './sheets';
import { addShadow, TORSO, type RiderKit } from './suit';

/** Cotes du pilote peint : gants plus longs, bottes de moto. */
export const ART_KIT: RiderKit = { palm: 0.1, ankle: { x: -0.045, y: 0.094 }, art: true };

type Rect = readonly [number, number, number, number];
type P = readonly [number, number];
/**
 * Pièces sur la planche pilot/parts : rectangle, articulations du haut et du bas (pixels), pixels par mètre en largeur.
 * Les rayons donnent la taille des calottes rondes qui se recouvrent aux jointures.
 */
const TRUNK = { rect: [0, 0, 194, 384] as Rect, shoulder: [86, 114] as P, across: 545, along: 505 };
const UPPER = { rect: [200, 0, 126, 312] as Rect, a: [268, 54] as P, b: [252, 214] as P, across: 545, r: 41 };
const SLEEVE = { rect: [332, 0, 100, 200] as Rect, a: [379, 40] as P, b: [398, 188] as P, across: 540 };
const FIST = { rect: [414, 392, 108, 126] as Rect, wrist: [450, 410] as P, scale: 540 };
const PALM = { rect: [528, 392, 96, 116] as Rect, wrist: [563, 402] as P, scale: 520 };
const THIGH = { rect: [0, 392, 164, 294] as Rect, a: [80, 482] as P, b: [86, 694] as P, across: 545 };
const SHIN = { rect: [440, 0, 180, 386] as Rect, a: [508, 98] as P, b: [495, 328] as P, across: 545 };
const BRACE = { rect: [170, 392, 238, 200] as Rect, c: [296, 474] as P, scale: 700 };

const oval = (x: number, y: number, rx: number, ry = rx): Path2D => {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  return p;
};
const poly = (pts: readonly Pt[], ...more: Path2D[]): Path2D => {
  const p = region(pts);
  for (const m of more) p.addPath(m);
  return p;
};

function outfit(suit: number, accent: number, dark: number): (c: Ctx) => void {
  return (c) => {
    flat(suit)(c);
    const fill = (color: number, ...pts: (readonly Pt[])[]) => {
      c.fillStyle = css(color);
      c.fill(region(...pts));
    };
    // blouson : empiècement d'épaules, bande de poitrine, ceinture élastique
    fill(accent, [[50, 0], [160, 0], [160, 62], [176, 110], [120, 88], [58, 78], [20, 92], [20, 60]]);
    fill(accent, [[118, 168], [186, 190], [188, 222], [136, 196], [120, 190]]);
    fill(accent, [[0, 214], [52, 214], [52, 236], [0, 236]]);
    fill(dark, [[0, 330], [194, 340], [194, 384], [0, 384]]);
    // manches : deux bandes au-dessus du coude, une au poignet
    fill(accent, [[200, 146], [326, 146], [326, 164], [200, 164]], [[200, 171], [326, 171], [326, 177], [200, 177]]);
    fill(accent, [[332, 84], [432, 84], [432, 118], [332, 118]], [[332, 126], [432, 126], [432, 133], [332, 133]]);
  };
}

export function addSuitArt(atlas: Atlas, sheet: Sheet, suit: number, second: number): void {
  const accent = second === suit ? mix(suit, luma(suit) > 0.45 ? 0x10161c : 0xf2ead8, 0.55) : second;
  const dark = luma(suit) < 0.25 ? 0x565d64 : 0x34383d;
  const img = dye(sheet, {
    paint: outfit(suit, accent, dark),
    // l'emmanchure est peinte dans l'ombre : on la ramène au ton du tissu, la manche s'y raccorde sans trou
    relight: { path: oval(85, 128, 42, 54), gain: 0.72 },
    zones: [
      { path: region([[229, 107], [276, 108], [274, 137], [228, 134]]), color: accent, gain: 2.35 },
      { path: region([[60, 494], [70, 486], [108, 512], [112, 528], [111, 616], [106, 622], [70, 602], [64, 590]]), color: accent, gain: 2.3 },
      { path: region([[517, 68], [532, 62], [556, 66], [561, 88], [552, 126], [536, 138], [520, 124], [514, 98]]), color: accent, gain: 2.1 },
      { path: region([[503, 200], [536, 200], [534, 252], [520, 250], [506, 226]]), color: accent, gain: 2.3 },
      { path: region([[404, 164], [418, 160], [420, 182], [394, 186], [392, 172]]), color: accent, gain: 2.3 },
    ],
  });
  const U = GEO.armUpper, F = GEO.armLower, T = GEO.thigh, S = GEO.shin;

  // ── buste : hanche à l'origine, épaule à (0, TORSO) ──
  const tm: Map6 = [1 / TRUNK.across, 0, 0, -1 / TRUNK.along, -TRUNK.shoulder[0] / TRUNK.across, TORSO + TRUNK.shoulder[1] / TRUNK.along];
  atlas.add('torso', [-0.17, -0.01, 0.2, 0.79], (c) => blit(c, img, TRUNK.rect, tm));

  // ── bras : la manche passe sous le haut du bras, le gant sous la manche ──
  const um = bone(UPPER.a, UPPER.b, U, UPPER.across);
  const elbow = poly([[200, 0], [326, 0], [326, 212], [292, 212], [211, 200], [200, 176]], oval(UPPER.b[0] - 1, UPPER.b[1] - 2, UPPER.r, UPPER.r));
  atlas.add('armUpper', [-0.12, -U - 0.09, 0.12, 0.11], (c) => blit(c, img, UPPER.rect, um, elbow));
  const fm = bone(SLEEVE.a, SLEEVE.b, F, SLEEVE.across);
  const sleeve = poly([[332, 40], [432, 40], [432, 200], [332, 200]], oval(379, 41, 39, 39));
  atlas.add('armLower', [-0.1, -F - 0.03, 0.1, 0.09], (c) => blit(c, img, SLEEVE.rect, fm, sleeve));
  const hand = (h: typeof FIST, turn: number): Map6 => {
    const k = 1 / h.scale, cs = Math.cos(turn) * k, sn = Math.sin(turn) * k;
    return [cs, sn, sn, -cs, -(cs * h.wrist[0] + sn * h.wrist[1]), -(sn * h.wrist[0] - cs * h.wrist[1])];
  };
  atlas.add('fist', [-0.09, -0.22, 0.14, 0.05], (c) => blit(c, img, FIST.rect, hand(FIST, -0.08)));
  atlas.add('palm', [-0.09, -0.24, 0.14, 0.05], (c) => blit(c, img, PALM.rect, hand(PALM, -0.1)));

  // ── jambes : cuisse sous le genou, botte articulée à la cheville ──
  const hm = bone(THIGH.a, THIGH.b, T, THIGH.across);
  // sous la ceinture du pantalon, un fessier rond ; la ceinture, elle, disparaît sous le blouson
  const seat = poly([[0, 482], [164, 482], [164, 690], [0, 690]], oval(80, 484, 74, 62));
  atlas.add('thigh', [-0.17, -T - 0.02, 0.17, 0.14], (c) => blit(c, img, THIGH.rect, hm, seat));
  const sm = bone(SHIN.a, SHIN.b, S, SHIN.across);
  const calf = poly([[440, 98], [570, 98], [570, 300], [540, 322], [440, 322]], oval(SHIN.a[0] - 2, SHIN.a[1], 52, 54), oval(532, 84, 37, 45), oval(SHIN.b[0], SHIN.b[1] - 6, 38, 34));
  atlas.add('shin', [-0.14, -S - 0.08, 0.14, 0.14], (c) => blit(c, img, SHIN.rect, sm, calf));
  // le pied garde la semelle droite : origine à la cheville
  const k = 1 / SHIN.across;
  const foot: Map6 = [k, 0, 0, -k, -SHIN.b[0] * k, SHIN.b[1] * k];
  atlas.add('foot', [-0.12, -0.12, 0.24, 0.09], (c) => blit(c, img, SHIN.rect, foot, region([[440, 300], [536, 288], [556, 300], [622, 330], [622, 386], [440, 386]])));

  addShadow(atlas);

  // ── minerve posée sur les épaules, cou dans l'ombre dessous ──
  const b = 1 / BRACE.scale;
  atlas.add('neck', [-0.2, -0.18, 0.18, 0.2], (c) => {
    // cagoule tendue du col vers le casque
    pipe(c, line([[-0.01, -0.05], [0.09, 0.15]]), 0.125, 0x33363a, { shine: 0.25 });
    blit(c, img, BRACE.rect, [b, 0, 0, -b, -BRACE.c[0] * b, BRACE.c[1] * b]);
  });
}

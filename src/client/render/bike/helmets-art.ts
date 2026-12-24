import type { HelmetId } from '@shared/cosmetics';
import type { Atlas } from './atlas';
import { bolt, css, disc, edge, line, luma, mix, shape, stitch, type Ctx, type Pt } from './paint';
import { apply, blit, dye, flat, region, type Map6, type Sheet } from './sheets';

/** Place du visage dans le repère de la tête : milieu des yeux, côté de l'image (m). */
export interface FaceFit {
  x: number;
  y: number;
  s: number;
  /** ouverture agrandie sous la coque, dans le repère de la tête : rien du visage ne dépasse d'elle */
  window?: Path2D;
}
interface Plan {
  /** centre de la tête physique et échelle, en pixels de l'image */
  c: readonly [number, number];
  scale: number;
  /** milieu des yeux et côté du visage, en pixels de l'image */
  eyes: readonly [number, number];
  face: number;
  /** où le visage peut apparaître : l'ouverture, un peu au-delà de ses bords */
  window: readonly Pt[];
  /** fond sombre vu par l'ouverture autour du visage */
  inside: readonly Pt[];
  /** morceaux de l'image situés derrière le visage */
  back?: readonly (readonly Pt[])[];
  /** morceaux retirés de l'image */
  drop?: readonly (readonly Pt[])[];
  /** bandes à l'accent, peintes sur la coque */
  livery?: (c: Ctx, accent: number, contrast: number) => void;
  /** dessin ajouté devant */
  over?: (c: Ctx, accent: number) => void;
}
const stroke = (c: Ctx, color: string, w: number, pts: readonly Pt[], r = 200) => {
  c.strokeStyle = color;
  c.lineWidth = w;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke(line(pts, r));
};
/** Jugulaire : sangle sombre cernée et surpiquée, en pixels. */
const strap = (c: Ctx, pts: readonly Pt[], w: number) => {
  stroke(c, '#0c0d0f', w + 7, pts);
  stroke(c, '#3b3d40', w, pts);
  stroke(c, '#56595c', w * 0.3, pts.map(([x, y]) => [x - w * 0.12, y - w * 0.2] as Pt));
  stitch(c, line(pts, 200), 'rgba(12,13,15,0.6)', 2);
};

const PLANS: Record<HelmetId, Plan> = {
  open: {
    c: [226, 262], scale: 960, eyes: [292, 291], face: 344,
    window: [[165, 170], [432, 170], [428, 372], [384, 440], [336, 496], [300, 506], [240, 494], [190, 450], [165, 420]],
    inside: [[180, 200], [400, 200], [424, 240], [420, 380], [380, 440], [300, 468], [220, 470], [180, 440]],
    drop: [[[205, 372], [300, 372], [302, 350], [370, 350], [376, 402], [378, 440], [350, 530], [190, 530], [196, 440], [214, 420]]],
    livery: (c, accent, contrast) => {
      // deux bandes de course du front vers la nuque, une flèche sur le flanc
      stroke(c, css(accent), 46, [[372, 150], [340, 62], [262, 2], [180, -10]], 90);
      stroke(c, css(contrast), 9, [[334, 150], [306, 72], [240, 24], [160, 8]], 90);
      c.fillStyle = css(accent);
      c.fill(region([[-10, 268], [120, 214], [196, 206], [186, 236], [120, 246], [-10, 316]]));
    },
    over: (c) => strap(c, [[222, 434], [246, 478], [300, 500], [352, 476], [388, 410]], 17),
  },
  cross: {
    c: [214, 262], scale: 930, eyes: [270, 224], face: 292,
    window: [[140, 205], [215, 172], [405, 165], [412, 330], [440, 400], [240, 420], [150, 330]],
    inside: [[150, 210], [220, 180], [400, 172], [400, 330], [400, 390], [240, 400], [160, 330]],
    livery: (c, accent, contrast) => {
      c.fillStyle = css(accent);
      // éclat le long de la coque, sous la visière, et mentonnière
      c.fill(region([[-10, 250], [70, 210], [150, 214], [160, 300], [96, 292], [40, 322], [-10, 330]]));
      c.fill(region([[20, 372], [120, 372], [250, 420], [330, 470], [340, 520], [240, 480], [90, 414], [20, 410]]));
      c.fill(region([[250, -10], [330, 10], [420, 62], [520, 70], [520, 100], [410, 92], [320, 62], [240, 40]]));
      stroke(c, css(contrast), 7, [[-4, 336], [44, 330], [98, 302], [166, 308]], 30);
    },
  },
  hardhat: {
    c: [236, 304], scale: 1060, eyes: [268, 312], face: 366,
    window: [[40, 215], [430, 215], [420, 330], [384, 430], [350, 486], [300, 508], [240, 506], [180, 480], [110, 430], [40, 360]],
    inside: [[62, 250], [150, 236], [220, 236], [240, 330], [220, 440], [170, 470], [110, 430], [66, 350]],
    livery: (c, accent, contrast) => {
      // nervure centrale et autocollant de chantier
      stroke(c, css(accent), 34, [[352, 200], [330, 90], [262, 14], [190, -12]], 90);
      c.fillStyle = css(contrast);
      c.fill(disc(100, 150, 31).path);
      c.fillStyle = css(accent);
      c.fill(region([[100, 130], [121, 167], [79, 167]]));
    },
  },
  welder: {
    c: [212, 296], scale: 900, eyes: [240, 318], face: 300,
    window: [[125, 250], [340, 236], [334, 460], [300, 540], [180, 540], [130, 400]],
    inside: [[140, 270], [330, 250], [326, 440], [280, 470], [200, 470], [146, 400]],
    back: [[[149, 340], [190, 300], [296, 266], [318, 276], [311, 440], [308, 462], [272, 466], [240, 412], [152, 394]]],
    over: (c, accent) => {
      // marque à la craie grasse sur le masque relevé
      c.globalAlpha = 0.9;
      stroke(c, css(accent), 9, [[196, 172], [236, 152], [276, 142]], 60);
      stroke(c, css(accent), 9, [[204, 192], [244, 172], [284, 162]], 60);
      c.globalAlpha = 1;
    },
  },
  diver: {
    c: [270, 212], scale: 830, eyes: [262, 177], face: 264,
    window: [],
    inside: [],
    over: (c, accent) => {
      // bague à l'accent, reflet de vitre
      c.strokeStyle = css(accent, 0.95);
      c.lineWidth = 9;
      c.beginPath();
      c.ellipse(215, 336, 121, 17, 0.02, 0.2, Math.PI - 0.15);
      c.stroke();
      c.strokeStyle = 'rgba(225,245,245,0.5)';
      c.lineWidth = 9;
      c.lineCap = 'round';
      c.beginPath();
      c.arc(265, 211, 65, Math.PI * 1.08, Math.PI * 1.42);
      c.stroke();
    },
  },
};
const HUBLOT = [265, 211, 84] as const;

const mapOf = (p: Plan): Map6 => {
  const k = 1 / p.scale;
  return [k, 0, 0, -k, -p.c[0] * k, p.c[1] * k];
};
const windowOf = (id: HelmetId): Path2D => (id === 'diver' ? disc(...HUBLOT).path : region(PLANS[id].window));
export function artFit(id: HelmetId): FaceFit {
  const p = PLANS[id], m = mapOf(p);
  const e = apply(m, ...p.eyes);
  const window = new Path2D();
  window.addPath(windowOf(id), new DOMMatrix([...m]));
  return { x: e.x, y: e.y, s: p.face / p.scale, window };
}

export function addHelmetArt(atlas: Atlas, id: HelmetId, sheet: Sheet, shell: number, second: number): void {
  const p = PLANS[id], m = mapOf(p);
  const accent = second === shell ? mix(shell, luma(shell) > 0.45 ? 0x10161c : 0xf2ead8, 0.6) : second;
  const contrast = luma(shell) > 0.5 ? 0x1c2126 : 0xf0e9da;
  const img = dye(sheet, {
    paint: (c) => {
      flat(shell)(c);
      p.livery?.(c, accent, contrast);
    },
  });
  const all = [0, 0, sheet.w, sheet.h] as const;
  const a = apply(m, 0, sheet.h), b = apply(m, sheet.w, 0);
  const box = [a.x - 0.03, a.y - 0.05, b.x + 0.03, b.y + 0.03] as const;
  atlas.add('headBack', box, (c) => {
    c.save();
    c.transform(...m);
    const s = id === 'diver' ? disc(...HUBLOT) : shape(p.inside, 34);
    c.fillStyle = id === 'diver' ? '#0b1417' : '#141619';
    c.fill(s.path);
    if (id === 'hardhat') {
      // cagoule sous le casque de chantier : ferme l'arrière du crâne
      const hood = shape([[70, 240], [250, 230], [262, 400], [232, 476], [178, 492], [110, 450], [72, 370], [58, 290]], 60);
      c.fillStyle = '#2a2d31';
      c.fill(hood.path);
      edge(c, hood, 4, 0.9);
      stroke(c, 'rgba(8,9,11,0.55)', 4, [[84, 330], [120, 380], [176, 404]], 60);
      stroke(c, 'rgba(8,9,11,0.55)', 4, [[92, 390], [130, 424], [184, 438]], 60);
    }
    c.restore();
    if (p.back) blit(c, img, all, m, region(...p.back));
  });
  atlas.add('headFront', box, (c) => {
    const gone = [...(p.back ?? []), ...(p.drop ?? [])];
    c.save();
    c.transform(...m);
    if (gone.length) {
      const keep = region(...gone);
      const all2 = new Path2D();
      all2.rect(-20, -20, sheet.w + 40, sheet.h + 40);
      all2.addPath(keep);
      c.save();
      c.clip(all2, 'evenodd');
      c.drawImage(img, 0, 0);
      c.restore();
    } else c.drawImage(img, 0, 0);
    p.over?.(c, accent);
    c.restore();
    if (id === 'open') {
      const q = apply(m, 214, 430);
      bolt(c, q.x, q.y, 0.011);
    }
  });
}

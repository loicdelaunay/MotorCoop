import type { HelmetId } from '@shared/cosmetics';
import type { Atlas } from './atlas';
import {
  at, bolt, BRASS, cast, CHROME, clipped, cloth, css, disc, edge, glow, grad, inner, line, lit, luma, metal, mix, painted, rect, rng, rubber, shape, speckle, STEEL, stitch, tube,
  type Ctx, type Pt, type Shape,
} from './paint';

/**
 * Repère de la tête : origine au centre de la boule physique, regard vers +x.
 * « back » passe derrière le visage, « front » devant et laisse l'ouverture vide.
 */
export const HEAD_BOX = [-0.36, -0.34, 0.42, 0.42] as const;
/** Réglage du visage par casque : décalage, taille ; le scaphandre l'encadre plus serré. */
export const FACE_FIT: Record<HelmetId, { x: number; y: number; s: number }> = {
  open: { x: 0.012, y: 0.022, s: 0.43 },
  cross: { x: 0.008, y: 0.034, s: 0.4 },
  hardhat: { x: 0.008, y: 0.012, s: 0.44 },
  welder: { x: 0.008, y: 0.012, s: 0.43 },
  diver: { x: 0.03, y: 0.022, s: 0.42 },
};
interface Tint {
  shell: number;
  accent: number;
}
/** Coque percée : contour extérieur moins l'ouverture du visage. */
function holed(outer: readonly Pt[], hole: readonly Pt[], ro: number, rh: number): Shape {
  const a = shape(outer, ro);
  const b = shape([...hole].reverse(), rh);
  a.path.addPath(b.path);
  return a;
}
/** Cagoule sombre : ferme l'arrière du crâne quelle que soit la photo du joueur. */
function hood(c: Ctx, color = 0x24292e): void {
  const s = shape([[-0.02, 0.175], [-0.13, 0.14], [-0.175, 0.03], [-0.155, -0.09], [-0.1, -0.185], [0.02, -0.2], [0.1, -0.13], [0.12, 0.0], [0.09, 0.13]], 0.09);
  cloth(c, s, color, { light: -0.2, seed: 201, folds: [[[-0.14, -0.05], [-0.09, -0.1], [-0.03, -0.12]], [[-0.13, 0.02], [-0.1, -0.03], [-0.05, -0.05]]] });
}
const strap = (c: Ctx, pts: readonly Pt[], w = 0.02) => {
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(5,8,11,0.9)';
  c.lineWidth = w + 0.006;
  c.stroke(line(pts, 0.08));
  c.strokeStyle = '#33393f';
  c.lineWidth = w;
  c.stroke(line(pts, 0.08));
  stitch(c, line(pts, 0.08), 'rgba(230,235,238,0.35)');
};
/** Bourrelet de mousse au bord de l'ouverture : il pose le visage dans le casque. */
function lining(c: Ctx, pts: readonly Pt[], w = 0.016): void {
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = '#0d1013';
  c.lineWidth = w + 0.006;
  c.stroke(line(pts, 0.05));
  c.strokeStyle = '#3a4147';
  c.lineWidth = w * 0.7;
  c.stroke(line(pts, 0.05));
}

const open = {
  back: (c: Ctx, t: Tint) => {
    hood(c, mix(0x24292e, t.shell, 0.1));
    strap(c, [[-0.075, -0.1], [-0.03, -0.2], [0.075, -0.215], [0.13, -0.17]]);
  },
  front: (c: Ctx, t: Tint) => {
    const brow: Pt[] = [[0.19, 0.085], [0.1, 0.09], [0.0, 0.07], [-0.055, 0.01], [-0.07, -0.08], [-0.085, -0.155]];
    const s = shape([[0.196, 0.09, 0.01], [0.175, 0.16], [0.1, 0.222], [-0.02, 0.235], [-0.14, 0.18], [-0.205, 0.06], [-0.2, -0.07], [-0.165, -0.165, 0.03], [-0.085, -0.165, 0.02], [-0.07, -0.08], [-0.055, 0.01], [0.0, 0.07], [0.1, 0.09]], 0.08);
    painted(c, s, t.shell, {
      gloss: 1.2, seed: 210, dirt: 0.25,
      decal: () => {
        // deux bandes de course du front à la nuque
        for (const [w, o] of [[0.045, 0], [0.012, 0.042]]) {
          c.strokeStyle = css(t.accent);
          c.lineWidth = w;
          c.beginPath();
          c.ellipse(-0.01, 0.0, 0.155 - o, 0.168 - o, 0, -0.2, Math.PI * 1.1);
          c.stroke();
        }
      },
    });
    lining(c, brow, 0.014);
    // visière courte
    const peak = shape([[0.09, 0.115], [0.19, 0.125], [0.285, 0.082, 0.02], [0.28, 0.066, 0.01], [0.19, 0.092], [0.1, 0.09]], 0.05);
    painted(c, peak, lit(t.shell, -0.12), { seed: 211 });
    for (const [x, y] of [[0.115, 0.105], [0.175, 0.112]]) bolt(c, x, y, 0.0075, CHROME);
    // lunettes remontées sur la coque
    strap(c, [[-0.2, 0.05], [-0.13, 0.14], [0.0, 0.2]], 0.024);
    const g = shape([[-0.02, 0.17], [0.075, 0.165], [0.155, 0.14], [0.165, 0.2], [0.09, 0.252], [-0.01, 0.248]], 0.04);
    rubber(c, g, 0x2a2f34);
    const glass = shape([[0.004, 0.185], [0.075, 0.18], [0.14, 0.16], [0.145, 0.197], [0.085, 0.234], [0.008, 0.232]], 0.03);
    c.fillStyle = grad(c, 0, 0.235, 0.14, 0.17, [[0, '#f6c777'], [0.45, '#c4622f'], [1, '#4a2233']]);
    c.fill(glass.path);
    inner(c, glass, 'rgba(0,0,0,0.6)', 0, 0, 0.01);
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.fill(shape([[0.02, 0.222], [0.055, 0.224], [0.035, 0.196], [0.015, 0.198]], 0.006).path);
    bolt(c, -0.125, -0.02, 0.014, CHROME);
  },
};

const cross = {
  back: (c: Ctx) => hood(c),
  front: (c: Ctx, t: Tint) => {
    // un « C » : la coque fait le tour de l'ouverture et la mentonnière passe sous la bouche
    const s = shape([
      [0.205, 0.1, 0.01], [0.205, 0.14], [0.13, 0.215], [0.0, 0.24], [-0.13, 0.195], [-0.205, 0.08], [-0.21, -0.06], [-0.165, -0.18], [-0.06, -0.24], [0.09, -0.268], [0.215, -0.262],
      [0.285, -0.212], [0.27, -0.158, 0.02], [0.14, -0.172], [0.02, -0.158], [-0.062, -0.098], [-0.075, 0.0], [-0.035, 0.075], [0.08, 0.1],
    ], 0.06);
    painted(c, s, t.shell, {
      gloss: 1.1, seed: 220, dirt: 0.4,
      decal: () => {
        c.fillStyle = css(t.accent);
        c.fill(shape([[-0.24, 0.02], [-0.06, 0.12], [0.12, 0.17], [0.05, 0.11], [-0.08, 0.05], [-0.1, -0.04]], 0.03).path);
        c.fill(shape([[-0.2, -0.1], [-0.05, -0.19], [0.3, -0.19], [0.3, -0.225], [-0.04, -0.225], [-0.18, -0.17]], 0.03).path);
        c.fillStyle = css(lit(t.accent, luma(t.accent) > 0.5 ? -0.6 : 0.5));
        c.fill(shape([[-0.22, -0.02], [-0.11, 0.05], [-0.115, 0.02], [-0.21, -0.055]], 0.01).path);
      },
    });
    lining(c, [[0.2, 0.093], [0.08, 0.097], [-0.03, 0.072], [-0.069, 0.0], [-0.056, -0.09], [0.02, -0.151], [0.14, -0.165], [0.225, -0.153]], 0.012);
    // ouïes de mentonnière
    for (let i = 0; i < 4; i++) {
      const x = 0.145 + i * 0.029;
      const v = shape([[x, -0.248], [x + 0.016, -0.246], [x + 0.022, -0.196], [x + 0.006, -0.198]], 0.006);
      c.fillStyle = '#0b0e11';
      c.fill(v.path);
    }
    cast(c, shape([[-0.165, 0.055], [-0.12, 0.075], [-0.115, 0.05], [-0.16, 0.03]], 0.006), 0x16191c);
    // longue casquette nervurée
    const peak = shape([[-0.03, 0.205], [0.08, 0.262], [0.22, 0.268], [0.375, 0.2, 0.015], [0.37, 0.178, 0.01], [0.22, 0.19], [0.12, 0.165], [0.03, 0.17]], 0.07);
    painted(c, peak, t.shell, { seed: 221, dirt: 0.3, decal: () => {
      c.fillStyle = css(t.accent);
      c.fill(shape([[0.1, 0.3], [0.2, 0.3], [0.17, 0.15], [0.1, 0.15]], 0.01).path);
      c.fill(shape([[0.26, 0.3], [0.3, 0.3], [0.27, 0.15], [0.24, 0.15]], 0.01).path);
    } });
    bolt(c, 0.035, 0.187, 0.011, STEEL);
    bolt(c, -0.13, -0.09, 0.011, STEEL);
  },
};

const hardhat = {
  back: (c: Ctx) => {
    hood(c, 0x3a3f45);
    strap(c, [[-0.11, 0.06], [-0.06, -0.12], [0.03, -0.215], [0.11, -0.2]], 0.017);
  },
  front: (c: Ctx, t: Tint) => {
    const s = shape([[0.2, 0.085], [0.196, 0.155], [0.135, 0.235], [0.02, 0.272], [-0.105, 0.235], [-0.18, 0.15], [-0.195, 0.06]], 0.09);
    painted(c, s, t.shell, { gloss: 1.25, seed: 230, dirt: 0.5 });
    // nervures de la calotte
    for (const [a, b, d] of [[-0.09, 0.235, -0.12], [0.02, 0.27, 0.02], [0.12, 0.24, 0.15]]) {
      const r = shape([[a - 0.014, b + 0.004], [a + 0.014, b + 0.006], [d + 0.013, 0.1], [d - 0.013, 0.1]], 0.012);
      clipped(c, s, () => painted(c, r, lit(t.shell, 0.06), { shadow: true, gloss: 1.2, seed: 231 }));
    }
    const brim = shape([[-0.225, 0.052], [-0.2, 0.09], [0.0, 0.106], [0.2, 0.108], [0.29, 0.078, 0.02], [0.285, 0.058, 0.01], [0.17, 0.074], [0.0, 0.068], [-0.15, 0.05]], 0.05);
    painted(c, brim, t.shell, { seed: 232, dirt: 0.4 });
    // sangle et lampe frontale allumée
    rubber(c, shape([[-0.19, 0.1], [0.0, 0.122], [0.17, 0.124], [0.17, 0.15], [0.0, 0.148], [-0.185, 0.126]], 0.03), 0x22262a);
    cast(c, shape([[0.145, 0.115], [0.215, 0.112], [0.228, 0.172], [0.15, 0.178]], 0.015), 0x2f353a);
    metal(c, disc(0.218, 0.143, 0.018, 0.036), 0xb9c0c2);
    c.fillStyle = '#fff3cf';
    c.fill(disc(0.223, 0.143, 0.011, 0.026).path);
    glow(c, 0.225, 0.143, 0.1, 0xffe6a8, 0.6, 'lighter');
    // autocollants de chantier
    at(c, -0.105, 0.163, 0.3, () => {
      const k = disc(0, 0, 0.026);
      c.fillStyle = css(t.accent);
      c.fill(k.path);
      edge(c, k, 0.003, 0.6);
      c.fillStyle = css(luma(t.accent) > 0.5 ? 0x14181c : 0xf4eedd);
      c.fill(shape([[-0.014, -0.012], [0.014, -0.012], [0, 0.015]], 0.002).path);
    });
  },
};

const welder = {
  back: (c: Ctx) => hood(c, 0x4a3324),
  front: (c: Ctx, t: Tint) => {
    const LEATHER = 0x7a4c2c;
    const cap = shape([[0.185, 0.085], [0.17, 0.165], [0.09, 0.22], [-0.03, 0.23], [-0.14, 0.175], [-0.195, 0.06], [-0.19, -0.06], [-0.15, -0.135, 0.03], [-0.085, -0.14, 0.02], [-0.075, -0.05], [-0.05, 0.03], [0.02, 0.085], [0.1, 0.095]], 0.07);
    cloth(c, cap, LEATHER, { light: -0.1, seed: 240, folds: [[[-0.17, 0.0], [-0.12, 0.04], [-0.1, 0.1]], [[-0.05, 0.2], [-0.03, 0.14], [-0.04, 0.09]]] });
    for (const p of [[[-0.19, 0.03], [-0.1, 0.07], [0.02, 0.105], [0.17, 0.115]], [[-0.03, 0.225], [-0.045, 0.14], [-0.09, 0.06], [-0.1, -0.12]]] as Pt[][]) stitch(c, line(p, 0.06), 'rgba(245,220,175,0.75)', 0.004);
    lining(c, [[0.18, 0.082], [0.1, 0.09], [0.02, 0.08], [-0.05, 0.026], [-0.074, -0.05], [-0.084, -0.13]], 0.012);
    // masque relevé : grande coque de tôle au-dessus du front
    at(c, -0.015, 0.105, 0.86, () => {
      const m = shape([[0.03, 0.075], [0.12, 0.13], [0.26, 0.125], [0.335, 0.07], [0.35, -0.02], [0.3, -0.06], [0.18, -0.055], [0.06, -0.015]], 0.06);
      cast(c, m, 0x3d454b, { seed: 241 });
      const r = rng(242);
      clipped(c, m, () => {
        // brûlures de projections de soudure
        for (let i = 0; i < 26; i++) {
          c.fillStyle = r() < 0.4 ? 'rgba(196,120,60,0.7)' : 'rgba(6,8,10,0.6)';
          c.beginPath();
          c.arc(0.05 + r() * 0.3, -0.06 + r() * 0.2, 0.002 + r() * 0.005, 0, 7);
          c.fill();
        }
        c.fillStyle = css(t.accent, 0.9);
        c.fill(shape([[0.27, 0.16], [0.3, 0.16], [0.3, -0.1], [0.27, -0.1]], 0.002).path);
        c.fill(shape([[0.312, 0.16], [0.322, 0.16], [0.322, -0.1], [0.312, -0.1]], 0.002).path);
      });
      const frame = rect(0.115, 0.012, 0.115, 0.082, 0.012);
      metal(c, frame, 0x767e83);
      const glass = rect(0.129, 0.025, 0.087, 0.056, 0.006);
      c.fillStyle = grad(c, 0.13, 0.08, 0.21, 0.02, [[0, '#6fae7d'], [0.35, '#1d4a37'], [1, '#07130f']]);
      c.fill(glass.path);
      inner(c, glass, 'rgba(0,0,0,0.7)', 0, 0, 0.01);
      for (const [x, y] of [[0.122, 0.018], [0.223, 0.018], [0.122, 0.088], [0.223, 0.088]]) bolt(c, x, y, 0.005);
    });
    // charnière
    metal(c, disc(-0.035, 0.115, 0.032), 0x868f93);
    bolt(c, -0.035, 0.115, 0.016, CHROME);
  },
};

const diver = {
  back: (c: Ctx) => {
    const s = disc(0.045, -0.02, 0.185);
    c.fillStyle = '#0c1114';
    c.fill(s.path);
    c.fillStyle = grad(c, -0.1, 0.1, 0.2, -0.15, [[0, 'rgba(60,110,110,0.35)'], [1, 'rgba(0,0,0,0)']]);
    c.fill(s.path);
  },
  front: (c: Ctx, t: Tint) => {
    const B = BRASS;
    // collerette boulonnée
    const collar = shape([[-0.2, -0.19], [-0.235, -0.285], [-0.1, -0.325], [0.1, -0.325], [0.24, -0.285], [0.205, -0.19]], 0.04);
    metal(c, collar, 0xa0672f, { shine: 0.7 });
    for (let i = 0; i < 6; i++) bolt(c, -0.18 + i * 0.073, -0.272 - Math.sin((i / 5) * Math.PI) * 0.022, 0.013, 0xd8b06a);
    const n = 28;
    const ring = (r: number, k = 1): Pt[] => Array.from({ length: n }, (_, i) => [0.055 + Math.cos((i / n) * 6.2832) * r * k, -0.022 + Math.sin((i / n) * 6.2832) * r] as Pt);
    const s = holed([[0.0, 0.25], [-0.13, 0.215], [-0.225, 0.1], [-0.24, -0.04], [-0.2, -0.16], [-0.12, -0.225], [0.03, -0.24], [0.16, -0.215], [0.24, -0.1], [0.25, 0.03], [0.2, 0.16], [0.11, 0.23]], ring(0.142, 0.98), 0.09, 0.05);
    metal(c, s, B, { a: -1.1, shine: 0.85 });
    speckle(c, s, 251, 0.12);
    clipped(c, s, () => {
      const r = rng(252);
      // vert-de-gris dans les creux
      for (let i = 0; i < 46; i++) {
        const a = r() * 6.28, d = 0.16 + r() * 0.09;
        c.fillStyle = `rgba(70,140,122,${0.1 + r() * 0.25})`;
        c.beginPath();
        c.ellipse(Math.cos(a) * d, Math.sin(a) * d, 0.006 + r() * 0.022, 0.004 + r() * 0.01, a, 0, 7);
        c.fill();
      }
      c.fillStyle = css(t.accent, 0.85);
      c.fill(shape([[-0.27, 0.155], [0.1, 0.27], [0.12, 0.245], [-0.26, 0.125]], 0.01).path);
    });
    // bague du hublot
    const bez = shape(ring(0.176), 0.05);
    bez.path.addPath(shape(ring(0.14).reverse(), 0.05).path);
    metal(c, bez, 0xd6a24c, { a: -0.9, shine: 1 });
    for (let i = 0; i < 12; i++) bolt(c, 0.055 + Math.cos(i * 0.5236 + 0.26) * 0.159, -0.022 + Math.sin(i * 0.5236 + 0.26) * 0.159, 0.0085, 0xe2bd78);
    // reflet de vitre au bord haut
    c.strokeStyle = 'rgba(220,245,245,0.4)';
    c.lineWidth = 0.013;
    c.lineCap = 'round';
    c.beginPath();
    c.arc(0.055, -0.022, 0.122, 1.75, 2.75);
    c.stroke();
    // petit hublot latéral grillagé
    metal(c, disc(-0.165, 0.0, 0.034, 0.06), 0xd6a24c, { shine: 1 });
    c.fillStyle = '#101a1c';
    c.fill(disc(-0.163, 0.0, 0.023, 0.046).path);
    c.strokeStyle = css(lit(B, 0.2));
    c.lineWidth = 0.006;
    for (const y of [-0.02, 0.0, 0.02]) c.stroke(line([[-0.186, y], [-0.142, y]]));
    // soupape et tuyau d'air
    metal(c, rect(-0.045, 0.235, 0.075, 0.045, 0.01), 0xd6a24c);
    metal(c, rect(-0.03, 0.272, 0.045, 0.035, 0.008), 0xa0672f);
    tube(c, line([[-0.2, -0.13], [-0.27, -0.15], [-0.31, -0.22], [-0.3, -0.32]], 0.06), 0.034, 0x24282c, { shine: 0.3 });
    metal(c, disc(-0.205, -0.128, 0.024), 0xd6a24c);
  },
};

const HELMET: Record<HelmetId, { back: (c: Ctx, t: Tint) => void; front: (c: Ctx, t: Tint) => void }> = { open, cross, hardhat, welder, diver };

export function addHelmet(atlas: Atlas, id: HelmetId, shell: number, accent: number): void {
  const t: Tint = { shell, accent: accent === shell ? mix(shell, luma(shell) > 0.45 ? 0x10161c : 0xf2ead8, 0.6) : accent };
  atlas.add('headBack', HEAD_BOX, (c) => HELMET[id].back(c, t));
  atlas.add('headFront', HEAD_BOX, (c) => HELMET[id].front(c, t));
}

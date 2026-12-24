import type { ComponentChildren } from 'preact';
import { PAINTS, type AccessoryId, type DecalId, type ExhaustId, type HelmetId, type PlayerLook, type WheelId } from '@shared/cosmetics';
import type { BikeId } from '@shared/types';

/**
 * Moto et pilote dessinés en SVG, aux mêmes proportions que la simulation (1 unité = 1 cm, y vers le bas,
 * origine au moteur). Sert au salon, aux résultats, aux vignettes du garage et de repli tant que le rendu
 * WebGL n'est pas chargé.
 */
const INK = '#141b20';
const RUBBER = '#1c2226';
const METAL = '#8d999d';
const METAL_D = '#59666c';

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
export const paintHex = (i: number): string => hex(PAINTS[i]?.hex ?? PAINTS[0].hex);
/** Assombrit ou éclaircit une peinture (k de -1 à 1) pour les ombres et les arêtes. */
export function shade(color: string, k: number): string {
  const v = parseInt(color.slice(1), 16);
  const f = (c: number) => Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k);
  return hex((f((v >> 16) & 255) << 16) | (f((v >> 8) & 255) << 8) | f(v & 255));
}

export function Wheel({ kind, r = 33.5 }: { kind: WheelId; r?: number }) {
  const k = r / 33.5;
  const knobs = Array.from({ length: 30 }, (_, i) => (i * 360) / 30);
  return (
    <g transform={`scale(${k})`}>
      {knobs.map((a) => (
        <rect key={a} x="-1.9" y="-33.5" width="3.8" height="4.5" fill={RUBBER} transform={`rotate(${a})`} />
      ))}
      <circle r="31" fill={RUBBER} />
      <circle r="27.5" fill="none" stroke="#39444a" stroke-width="1.2" />
      {kind === 'spokes' && (
        <>
          <circle r="22" fill="none" stroke="#b4bfc1" stroke-width="3" />
          {Array.from({ length: 16 }, (_, i) => (
            <line key={i} x1="0" y1="5" x2={i % 2 ? 6 : -6} y2="21" stroke="#aab6b9" stroke-width=".9" transform={`rotate(${i * 22.5})`} />
          ))}
        </>
      )}
      {kind === 'mags' && (
        <>
          <circle r="22" fill="none" stroke="#66747b" stroke-width="4" />
          {[0, 72, 144, 216, 288].map((a) => (
            <path key={a} d="M-3 3 L-5 21 L5 21 L3 3Z" fill="#7b898f" stroke={INK} stroke-width=".7" transform={`rotate(${a})`} />
          ))}
        </>
      )}
      {kind === 'disc' && (
        <>
          <circle r="23.5" fill="#a3afb2" />
          <path d="M-23.5 0A23.5 23.5 0 0 1 0-23.5L0 0Z M23.5 0A23.5 23.5 0 0 1 0 23.5L0 0Z" fill="#bcc7c8" opacity=".8" />
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <circle key={a} cy="17.5" r="1.7" fill={METAL_D} transform={`rotate(${a})`} />
          ))}
        </>
      )}
      {kind === 'rusty' && (
        <>
          <circle r="22" fill="none" stroke="#8a4d28" stroke-width="3.4" />
          <path d="M14 -17 A22 22 0 0 1 22 -2" fill="none" stroke="#b98a62" stroke-width="4.6" />
          {[4, 31, 61, 88, 128, 149, 185, 214, 243, 281, 301, 336].map((a, i) => (
            <path key={a} d={`M0 5 Q${i % 3 ? 2 : -5} 13 ${i % 2 ? 4 : -3} 21`} fill="none" stroke="#a5633a" stroke-width="1.1" transform={`rotate(${a})`} />
          ))}
        </>
      )}
      {kind === 'neon' && (
        <>
          <circle r="22" fill="none" stroke="#e9fbff" stroke-width="7" opacity=".22" />
          <circle r="22" fill="none" stroke="#f4feff" stroke-width="2.6" />
          {[0, 120, 240].map((a) => (
            <path key={a} d="M-2.4 3 L-1.6 20 L1.6 20 L2.4 3Z" fill="#3a464c" transform={`rotate(${a})`} />
          ))}
        </>
      )}
      <circle r="5.4" fill={METAL_D} stroke={INK} stroke-width="1" />
      <circle r="2" fill="#c4ced0" />
    </g>
  );
}

export function Exhaust({ kind }: { kind: ExhaustId }) {
  const pipe = { fill: 'none', stroke: '#9aa6a9', 'stroke-width': 4.6, 'stroke-linecap': 'round' as const, 'stroke-linejoin': 'round' as const };
  const pot = (d: string, w: number) => (
    <>
      <path d={d} {...pipe} stroke={INK} stroke-width={w + 2.4} />
      <path d={d} {...pipe} stroke="#76848a" stroke-width={w} />
      <path d={d} {...pipe} stroke="#b9c4c6" stroke-width={w * 0.28} transform="translate(0 -1.8)" />
    </>
  );
  return (
    <g>
      <path d="M12 -8 Q26 -2 20 10 Q12 20 -8 14 L-22 -4" {...pipe} stroke={INK} stroke-width="6.8" />
      <path d="M12 -8 Q26 -2 20 10 Q12 20 -8 14 L-22 -4" {...pipe} />
      {kind === 'stock' && pot('M-26 -8 L-60 -25', 9)}
      {kind === 'twin' && (
        <>
          {pot('M-24 -12 L-62 -30', 6.6)}
          {pot('M-24 -2 L-62 -18', 6.6)}
        </>
      )}
      {kind === 'stack' && (
        <>
          {pot('M-24 -6 L-56 -12 L-57 -62', 7.6)}
          <path d="M-62 -66 L-51 -70" stroke="#b9c4c6" stroke-width="2.4" stroke-linecap="round" />
        </>
      )}
      {kind === 'horn' && (
        <>
          <path d="M-24 -4 Q-44 -10 -50 -22 L-78 -48 L-84 -22 L-52 -14 Z" fill="#c79a4a" stroke={INK} stroke-width="1.4" />
          <ellipse cx="-81" cy="-35" rx="5" ry="14" fill="#7c5a24" stroke="#e5c37c" stroke-width="2" transform="rotate(12 -81 -35)" />
        </>
      )}
    </g>
  );
}

const TANK: Record<BikeId, string> = {
  puce: 'M42 -43 Q30 -50 14 -45 Q4 -40 -8 -33 L-2 -26 L30 -26 Z',
  mistral: 'M44 -44 Q32 -56 14 -50 Q2 -44 -10 -34 L-4 -24 L20 -21 L36 -28 Z',
  mule: 'M46 -45 Q36 -62 14 -58 Q-2 -54 -12 -36 L-8 -22 L24 -18 L40 -28 Z',
};
const TAIL: Record<BikeId, string> = {
  puce: 'M-8 -33 L-40 -30 L-74 -42 L-76 -38 L-42 -23 L-4 -26 Z',
  mistral: 'M-10 -34 L-38 -31 L-72 -46 L-76 -41 L-46 -20 L-14 -16 L-4 -24 Z',
  mule: 'M-12 -36 L-44 -33 L-66 -42 L-72 -35 L-52 -15 L-16 -10 L-8 -22 Z',
};

/** Décalcomanie sur le réservoir : dessinée dans un repère centré sur le flanc. */
export function Decal({ kind, color, number }: { kind: DecalId; color: string; number: number }) {
  switch (kind) {
    case 'stripe':
      return <path d="M-26 5 L28 -7 L28 -1 L-26 11Z" fill={color} />;
    case 'bolt':
      return <path d="M4 -14 L-9 3 L-1 3 L-6 15 L10 -3 L2 -3 L9 -14Z" fill={color} />;
    case 'flames':
      return <path d="M24 -10 Q10 -13 -2 -6 Q4 -5 6 -3 Q-8 -4 -20 3 Q-10 3 -6 5 Q-16 6 -22 12 Q-2 12 10 8 Q22 4 26 6Z" fill={color} />;
    case 'checker':
      return (
        <g fill={color}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <rect key={i} x={-18 + i * 6} y={i % 2 ? -6 : 0} width="6" height="6" />
          ))}
        </g>
      );
    case 'number':
      return (
        <text y="9" text-anchor="middle" font-family="'Big Shoulders Stencil'" font-weight="900" font-size="25" fill={color}>
          {number}
        </text>
      );
    default:
      return null;
  }
}

export function BikeBody({ look }: { look: PlayerLook }) {
  const paint = paintHex(look.paint);
  const accent = paintHex(look.accent);
  const heavy = look.bike === 'mule';
  const light = look.bike === 'puce';
  return (
    <g>
      {/* bras oscillant et fourche */}
      <path d="M-4 10 L-66 27" stroke={INK} stroke-width="9" stroke-linecap="round" />
      <path d="M-4 10 L-66 27" stroke={METAL} stroke-width="5.6" stroke-linecap="round" />
      <path d="M-22 -22 L-40 18" stroke={INK} stroke-width="8" stroke-linecap="round" />
      <path d="M-22 -22 L-40 18" stroke="#c0532f" stroke-width="5" stroke-dasharray="2.4 1.6" />
      <path d="M70 27 L42 -52" stroke={INK} stroke-width={heavy ? 11 : 9} stroke-linecap="round" />
      <path d="M70 27 L54 -18" stroke="#a9b5b8" stroke-width={heavy ? 7 : 5.6} stroke-linecap="round" />
      <path d="M56 -12 L42 -52" stroke={METAL_D} stroke-width={heavy ? 8.4 : 6.6} stroke-linecap="round" />
      <Exhaust kind={look.exhaust} />
      {/* cadre et moteur */}
      <path d="M43 -44 L-30 -26 L-10 14 L22 18 L43 -44 M-30 -26 L10 -30" fill="none" stroke={INK} stroke-width={light ? 6 : 8} stroke-linejoin="round" />
      <path d="M43 -44 L-30 -26 L-10 14 L22 18 L43 -44" fill="none" stroke={METAL_D} stroke-width={light ? 3.4 : 5} stroke-linejoin="round" />
      <path d={heavy ? 'M-18 -4 L24 -8 L28 16 L-14 20Z' : 'M-14 0 L20 -3 L23 15 L-11 18Z'} fill="#4a565d" stroke={INK} stroke-width="1.6" />
      <circle cx="-2" cy="9" r={heavy ? 9.5 : 8} fill="#6d7a80" stroke={INK} stroke-width="1.4" />
      <circle cx="-2" cy="9" r="3" fill="#97a4a8" />
      <g transform="rotate(12 14 -12)">
        {[0, 1, 2, 3, 4].map((i) => (
          <rect key={i} x={heavy ? 0 : 4} y={-26 + i * 4.6} width={heavy ? 27 : 21} height="3" rx="1" fill="#7d8a90" stroke={INK} stroke-width=".6" />
        ))}
      </g>
      {/* carrosserie */}
      <path d={TAIL[look.bike]} fill={accent} stroke={INK} stroke-width="1.6" stroke-linejoin="round" />
      <path d={heavy ? 'M-6 -39 Q-30 -46 -58 -42 L-50 -33 L-10 -33Z' : 'M-4 -37 Q-26 -42 -52 -38 L-46 -31 L-8 -31Z'} fill="#20272c" stroke={INK} stroke-width="1" />
      <path d={TANK[look.bike]} fill={paint} stroke={INK} stroke-width="1.8" stroke-linejoin="round" />
      <path d={TANK[look.bike]} fill="none" stroke={shade(paint, 0.45)} stroke-width="1.6" clip-path="inset(0 0 60% 0)" transform="translate(0 1.6)" opacity=".8" />
      <g transform={`translate(${heavy ? 15 : 16} ${heavy ? -36 : light ? -36 : -36}) scale(${light ? 0.6 : heavy ? 0.95 : 0.8})`}>
        <Decal kind={look.decal} color={accent} number={look.number} />
      </g>
      <path d="M40 -8 Q58 -26 88 -14 L90 -9 Q62 -16 46 0Z" fill={paint} stroke={INK} stroke-width="1.5" stroke-linejoin="round" />
      {/* plaque de numéro et guidon */}
      <path d="M46 -58 L58 -54 L54 -30 L45 -33Z" fill={accent} stroke={INK} stroke-width="1.4" stroke-linejoin="round" />
      <path d="M43 -50 L38 -58 L28 -60" fill="none" stroke={INK} stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M36 -58 L27 -60" stroke="#3a454b" stroke-width="4.4" stroke-linecap="round" />
      <path d="M-14 8 L-2 7" stroke={METAL} stroke-width="4" stroke-linecap="round" />
    </g>
  );
}

const FACES: { skin: string; brow: string; draw: ComponentChildren }[] = [
  { skin: '#e2ab84', brow: '#3b2a20', draw: <path d="M1 8 Q6 11 10 7" /> },
  { skin: '#c98a62', brow: '#231813', draw: <path d="M0 6 Q5 3.6 11 6 Q6 9.6 0 8.4Z" fill="#2b1c14" stroke="none" /> },
  { skin: '#8a5a3c', brow: '#1a1210', draw: <path d="M1 7 Q6 13 10.5 6.4 Q6 8 1 7Z" fill="#f3eee4" /> },
  { skin: '#f0c3a2', brow: '#b4552a', draw: <path d="M2 8 L10 7.6" /> },
  { skin: '#d9a074', brow: '#8b8f90', draw: <path d="M-6 4 Q-4 15 5 16 Q12 14 11 5 Q6 7.4 0 7Z" fill="#b9bfbf" stroke="none" /> },
  { skin: '#a9764f', brow: '#2a1c16', draw: <ellipse cx="6.6" cy="8" rx="2" ry="2.4" fill="#4a1f1a" /> },
];

/** Tête vue de trois quarts vers la droite, rayon ≈ 16. `photo` = visage webcam déjà détouré. */
export function Head({ face, helmet, color, trim, photo }: { face: number; helmet: HelmetId; color: string; trim: string; photo?: string }) {
  const f = FACES[face] ?? FACES[0];
  return (
    <g>
      {photo ? (
        <image href={photo} x="-15" y="-16.5" width="34" height="34" />
      ) : (
        <g>
          <path d="M-12 -4 Q-12 -16 2 -16 Q13 -15 14 -4 L16 2 L13.4 3.4 Q13 12 5 14 Q-6 14 -11 4Z" fill={f.skin} stroke={INK} stroke-width="1.2" />
          <g fill="none" stroke={INK} stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">
            {f.draw}
          </g>
          <ellipse cx="2.6" cy="-1.4" rx="2.4" ry="2.9" fill="#fbf7ee" />
          <ellipse cx="10.4" cy="-1.6" rx="2" ry="2.8" fill="#fbf7ee" />
          <circle cx="3.6" cy="-1.1" r="1.25" fill={INK} />
          <circle cx="11" cy="-1.3" r="1.2" fill={INK} />
          <path d="M-1 -6 L5.4 -6.4 M8.6 -6.4 L13 -5.6" stroke={f.brow} stroke-width="1.9" stroke-linecap="round" />
        </g>
      )}
      <Helmet kind={helmet} color={color} trim={trim} />
    </g>
  );
}

export function Helmet({ kind, color, trim }: { kind: HelmetId; color: string; trim: string }) {
  const line = { stroke: INK, 'stroke-width': 1.4, 'stroke-linejoin': 'round' as const };
  switch (kind) {
    case 'cross':
      return (
        <g {...line}>
          <path d="M-15 7 Q-21 -21 2 -22 Q14 -21 16 -9 L-1 -8.6 Q-5 -2 -2 7 L-4 14 Q-12 14 -15 7Z" fill={color} />
          <path d="M-3 9 L15 7 L20 11 L17 17 Q6 20 -4 15Z" fill={color} />
          <path d="M-4 -19 L12 -24 L29 -17 L15 -11 L0 -13Z" fill={trim} />
        </g>
      );
    case 'hardhat':
      return (
        <g {...line}>
          <path d="M-15 -7 Q-15 -23 1 -23.5 Q15 -23 16 -8Z" fill={color} />
          <path d="M-17 -7.6 L23 -9.6 L23 -6 L-17 -4Z" fill={shade(color, -0.2)} />
          <path d="M-2 -23.6 Q2 -26 6 -23 L7 -9 L-2 -8.6Z" fill={shade(color, 0.2)} />
          <rect x="13" y="-17" width="7" height="6" rx="1.6" fill="#fff3cf" />
          <path d="M-12 -5 Q-10 11 1 14" fill="none" stroke="#2a3035" />
        </g>
      );
    case 'welder':
      return (
        <g {...line}>
          <path d="M-15 1 Q-17 -20 0 -21 Q13 -20 14.6 -8 L-6 -7 Q-9 0 -7 6Z" fill="#7a5233" />
          <path d="M-6 -21 L4 -39 L24 -35 L19 -13 Q8 -9 -4 -13Z" fill="#4c585e" />
          <path d="M5 -33 L20 -30 L18.4 -22 L3 -25Z" fill="#1e3a2c" />
        </g>
      );
    case 'diver':
      return (
        <g {...line}>
          <path
            fill-rule="evenodd"
            d="M-20 0 A22 22 0 1 1 24 0 A22 22 0 1 1 -20 0Z M-7 0 A12.6 13.6 0 1 0 18 0 A12.6 13.6 0 1 0 -7 0Z"
            fill="#b98a48"
          />
          <ellipse cx="5.6" cy="0" rx="13.6" ry="14.6" fill="none" stroke="#e2bf80" stroke-width="2.4" />
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <circle key={a} cx="5.6" cy="-17.6" r="1.4" fill="#6a4a1f" stroke="none" transform={`rotate(${a} 5.6 0)`} />
          ))}
          <path d="M-14 19 L22 19 L25 25 L-18 25Z" fill="#9c7236" />
        </g>
      );
    default:
      return (
        <g {...line}>
          <path d="M-15.5 8 Q-21 -21 2 -22 Q15 -21 16 -8 L-3 -7.4 Q-7 0 -4.6 9 L-6 13 Q-13 13 -15.5 8Z" fill={color} />
          <path d="M-9 -20 Q2 -25 11 -18 L10 -12.4 Q2 -17 -8 -13.6Z" fill={trim} />
          <path d="M11 -12 L25 -10.4 L25 -7 L10 -7.8Z" fill={shade(color, -0.25)} />
        </g>
      );
  }
}

export function Accessory({ kind, color }: { kind: AccessoryId; color: string }) {
  const line = { stroke: INK, 'stroke-width': 1.5, 'stroke-linejoin': 'round' as const };
  switch (kind) {
    case 'scarf':
      return <path d="M4 -99 L-10 -103 Q-34 -112 -62 -100 L-56 -96 L-66 -88 Q-36 -98 -12 -91 L6 -90Z" fill={color} {...line} />;
    case 'cape':
      return <path d="M2 -98 L-12 -98 Q-52 -92 -88 -56 L-74 -56 L-78 -40 L-62 -46 L-58 -30 Q-34 -62 -8 -74Z" fill={color} {...line} />;
    case 'backpack':
      return (
        <g {...line}>
          <path d="M-16 -98 L-42 -90 L-52 -56 L-28 -48Z" fill={color} />
          <path d="M-24 -78 L-46 -72" fill="none" />
          <rect x="-50" y="-105" width="26" height="9" rx="4" fill="#a7885a" transform="rotate(-16 -37 -100)" />
        </g>
      );
    case 'duck':
      return (
        <g {...line} transform="translate(-60 -52)">
          <path d="M-16 0 Q-20 12 -2 12 Q16 12 15 0 Q8 4 4 -2 L-4 -3 Q-10 2 -16 0Z" fill="#f4d35a" />
          <circle cx="8" cy="-8" r="8" fill="#f4d35a" />
          <path d="M14 -9 L23 -7 L14 -4Z" fill="#dd7a2c" />
          <circle cx="10.6" cy="-10" r="1.3" fill={INK} stroke="none" />
        </g>
      );
    case 'antenna':
      return (
        <g>
          <path d="M-60 -38 Q-66 -92 -86 -128" fill="none" stroke={INK} stroke-width="2.6" />
          <path d="M-86 -128 L-122 -122 L-112 -112 L-120 -102 L-80 -110Z" fill={color} {...line} />
        </g>
      );
    default:
      return null;
  }
}

/** Articulation à deux segments : renvoie le genou ou le coude. side = ±1 choisit le pli. */
function joint(ax: number, ay: number, bx: number, by: number, l: number, side: 1 | -1): [number, number] {
  const dx = bx - ax;
  const dy = by - ay;
  const d = Math.min(Math.hypot(dx, dy), l * 2 - 0.1);
  const h = Math.sqrt(l * l - (d * d) / 4);
  return [(ax + bx) / 2 - (dy / d) * h * side, (ay + by) / 2 + (dx / d) * h * side];
}

export function Rider({ look, photo }: { look: PlayerLook; photo?: string }) {
  const suit = paintHex(look.suit);
  const trim = paintHex(look.suitAccent);
  const hip: [number, number] = [-31, -43];
  const sh: [number, number] = [-1, -91];
  const foot: [number, number] = [-9, 5];
  const hand: [number, number] = [32, -59];
  const knee = joint(...hip, ...foot, 42, -1);
  const elbow = joint(...sh, ...hand, 30, 1);
  const limb = (pts: number[][], color: string, w: number) => (
    <>
      <polyline points={pts.map((p) => p.join()).join(' ')} fill="none" stroke={INK} stroke-width={w + 3} stroke-linecap="round" stroke-linejoin="round" />
      <polyline points={pts.map((p) => p.join()).join(' ')} fill="none" stroke={color} stroke-width={w} stroke-linecap="round" stroke-linejoin="round" />
    </>
  );
  const boot = [knee[0] + (foot[0] - knee[0]) * 0.42, knee[1] + (foot[1] - knee[1]) * 0.42];
  return (
    <g>
      <Accessory kind={look.accessory === 'duck' || look.accessory === 'antenna' ? 'none' : look.accessory} color={trim} />
      {limb([hip, knee, foot], suit, 13)}
      {limb([boot, foot], '#2a3136', 13)}
      <path d={`M${foot[0] - 8} ${foot[1] + 1} l22 0 l3 6 l-25 0z`} fill="#20272c" stroke={INK} stroke-width="1.4" stroke-linejoin="round" />
      <circle cx={knee[0]} cy={knee[1]} r="6.4" fill={trim} stroke={INK} stroke-width="1.4" />
      <path d="M-43 -44 Q-40 -76 -14 -99 Q4 -104 12 -90 Q14 -70 -14 -36 Q-34 -30 -43 -44Z" fill={suit} stroke={INK} stroke-width="1.7" stroke-linejoin="round" />
      <path d="M-30 -66 L6 -80 L9 -74 L-32 -57Z" fill={trim} />
      {limb([sh, elbow, hand], shade(suit, -0.14), 10.5)}
      <circle cx={hand[0]} cy={hand[1]} r="6.4" fill="#2a3136" stroke={INK} stroke-width="1.4" />
      <g transform="translate(11 -114) rotate(4)">
        <Head face={look.face} helmet={look.helmet} color={suit} trim={trim} photo={photo} />
      </g>
    </g>
  );
}

/** La moto complète, pilote compris. flip = regarde à gauche. */
export function BikeArt({ look, rider = true, flip, photo, title }: { look: PlayerLook; rider?: boolean; flip?: boolean; photo?: string; title?: string }) {
  const top = rider ? -146 : -76;
  const box = `-104 ${top} 208 ${64 - top}`;
  return (
    <svg class="bike-art" viewBox={box} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <g transform={flip ? 'scale(-1 1)' : undefined}>
        <g transform="translate(-66 27)">
          <Wheel kind={look.wheels} />
        </g>
        <g transform="translate(70 27)">
          <Wheel kind={look.wheels} />
        </g>
        {(look.accessory === 'duck' || look.accessory === 'antenna') && <Accessory kind={look.accessory} color={paintHex(look.accent)} />}
        <BikeBody look={look} />
        {rider && <Rider look={look} photo={photo} />}
      </g>
    </svg>
  );
}

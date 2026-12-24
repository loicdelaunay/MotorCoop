import type { ComponentChildren } from 'preact';

/**
 * Icônes maison, tracées comme des pochoirs : aplats pleins, coupés par des ponts là où une plaque de métal
 * en aurait besoin pour tenir. Grille de 24, jamais de contour fin.
 */
const S = ({ children, ...p }: { children: ComponentChildren; class?: string }) => (
  <svg class={`ico ${p.class ?? ''}`} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {children}
  </svg>
);

export const IconBack = () => (
  <S>
    <path d="M11.2 3.4 2.6 12l8.6 8.6 2.3-2.4-4.6-4.5h1.7v-3.4H8.9l4.6-4.5zM12.6 10.3h8.8v3.4h-8.8z" />
  </S>
);
export const IconLock = () => (
  <S>
    <path d="M4.5 10.6h6.8v10.2H4.5zM12.7 10.6h6.8v10.2h-6.8zM6.8 9.2V7.4c0-2.7 1.9-4.7 4.5-5.1v2.8c-1.1.3-1.8 1.2-1.8 2.3v1.8zM17.2 9.2V7.4c0-2.7-1.9-4.7-4.5-5.1v2.8c1.1.3 1.8 1.2 1.8 2.3v1.8z" />
  </S>
);
export const IconGear = () => (
  <S>
    <path d="M10.2 1.8h3.6l.6 2.9 1.7.7 2.5-1.6 2.5 2.5-1.6 2.5.7 1.7 2.9.6h-7.2A4.2 4.2 0 0 0 7.9 11H.9v-.8l2.9-.6.7-1.7-1.6-2.5 2.5-2.5 2.5 1.6 1.7-.7zM.9 13h7a4.2 4.2 0 0 0 8.2 0h7v.8l-2.9.6-.7 1.7 1.6 2.5-2.5 2.5-2.5-1.6-1.7.7-.6 2.9h-3.6l-.6-2.9-1.7-.7-2.5 1.6-2.5-2.5 1.6-2.5-.7-1.7-2.9-.6z" />
  </S>
);
export const IconWrench = () => (
  <S>
    <path d="M14.6 2.3a6 6 0 0 1 5-.4l-3.5 3.6.6 2 2 .6 3.5-3.6a6 6 0 0 1-7.7 7.4l-1.3 1.3-3.4-3.4L11 8.6a6 6 0 0 1 3.6-6.3zM8.8 10.9l3.4 3.4-7 7a2.4 2.4 0 0 1-3.4-3.4z" />
  </S>
);
export const IconHelp = () => (
  <S>
    <path d="M6 8.6C6 4.9 8.5 2.4 11.3 2v3.3c-1.1.4-1.8 1.6-1.8 3.3zM12.7 2c3 .3 5.3 2.4 5.3 5.4 0 2.8-1.6 4-2.9 5-1 .8-1.6 1.4-1.6 2.7h-3.3c0-2.8 1.5-4 2.8-5 1-.8 1.6-1.3 1.6-2.6 0-1.1-.7-2-1.9-2.2zM10.2 17.4h3.4V21h-3.4z" />
  </S>
);
export const IconShare = () => (
  <S>
    <path d="M11 1.8 6.2 6.6l2 2 1.4-1.4v6.6h2.7V1.8zM13.7 3.1v10.7h.7V7.2l1.4 1.4 2-2zM4 11.4h3.6v2.8h-.9v4.9h4.6v2.7H4zM20 11.4h-3.6v2.8h.9v4.9h-4.6v2.7H20z" />
  </S>
);
export const IconCopy = () => (
  <S>
    <path d="M8.2 2h12.3v13.4h-3V5H8.2zM3.5 6.6h5.3v15.2H3.5zM10.2 6.6h5.3v15.2h-5.3z" />
  </S>
);
export const IconDice = () => (
  <S>
    <path
      fill-rule="evenodd"
      d="M3 3h8.2v18H3zm2.4 3.4a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 0 0-3.4 0zm0 11.2a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 0 0-3.4 0zM12.8 3H21v18h-8.2zm2.4 3.4a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 0 0-3.4 0zm0 11.2a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 0 0-3.4 0z"
    />
  </S>
);
export const IconFull = () => (
  <S>
    <path d="M3 3h7v3.2H6.2V10H3zM21 3h-7v3.2h3.8V10H21zM3 21h7v-3.2H6.2V14H3zM21 21h-7v-3.2h3.8V14H21z" />
  </S>
);
export const IconUnfull = () => (
  <S>
    <path d="M10 10H3V6.8h3.8V3H10zM14 10h7V6.8h-3.8V3H14zM10 14H3v3.2h3.8V21H10zM14 14h7v3.2h-3.8V21H14z" />
  </S>
);
export const IconCheck = () => (
  <S>
    <path d="m2.4 12.6 2.6-2.5 4 4v5zM10.4 14.1 19 5.2l2.6 2.5-11.2 11.4z" />
  </S>
);
export const IconCross = () => (
  <S>
    <path d="m4.4 6.8 2.4-2.4 4.4 4.4v2.4H8.8zM19.6 6.8l-2.4-2.4-4.4 4.4v2.4h2.4zM4.4 17.2l2.4 2.4 4.4-4.4v-2.4H8.8zM19.6 17.2l-2.4 2.4-4.4-4.4v-2.4h2.4z" />
  </S>
);
export const IconGhost = () => (
  <S>
    <path
      fill-rule="evenodd"
      d="M4 20.8V10.6A8 8 0 0 1 11.3 2.6v18.2l-2.2-2-2.5 2zM12.7 2.6A8 8 0 0 1 20 10.6v10.2h-2.6l-2.5-2-2.2 2zM7.1 11a1.6 1.9 0 1 0 3.2 0 1.6 1.9 0 0 0-3.2 0zm6.7 0a1.6 1.9 0 1 0 3.2 0 1.6 1.9 0 0 0-3.2 0z"
    />
  </S>
);

/** Les deux maillons en aplat, pour les boutons déjà verts. */
export const IconLink = () => (
  <svg class="riders" viewBox="0 0 32 24" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-width="4">
      <path d="M13 6H8.6a6 6 0 0 0 0 12H13M15 18h1.6a6 6 0 0 0 5.4-4" />
      <path d="M19 6h4.4a6 6 0 0 1 0 12H19M17 6h-1.6a6 6 0 0 0-5.4 4" />
    </g>
  </svg>
);

/** Course : deux roues qui se disputent la ligne, une par joueur. */
export const IconRace = () => (
  <svg class="ico ico-kind" viewBox="0 0 32 24" aria-hidden="true">
    <g fill="none" stroke-width="3.6">
      <path stroke="var(--p1)" d="M10.2 5.2a6.8 6.8 0 0 0 0 13.6M12.4 5.2a6.8 6.8 0 0 1 0 13.6" />
      <path stroke="var(--p2)" d="M20.2 5.2a6.8 6.8 0 0 0-1.4 1M21.8 5.2a6.8 6.8 0 0 1 0 13.6M19.6 18.8l-.9-.4" />
    </g>
  </svg>
);
/** Entraide : deux maillons pris l'un dans l'autre. */
export const IconCoop = () => (
  <svg class="ico ico-kind" viewBox="0 0 32 24" aria-hidden="true">
    <g fill="none" stroke="var(--duo)" stroke-width="3.6">
      <path d="M13 6.4H8.6a5.6 5.6 0 0 0 0 11.2H13M15 17.6h1.6a5.6 5.6 0 0 0 5.2-3.6" />
      <path d="M19 6.4h4.4a5.6 5.6 0 0 1 0 11.2H19M17 6.4h-1.6a5.6 5.6 0 0 0-5.2 3.6" />
    </g>
  </svg>
);
/** Final : les maillons, puis le damier d'arrivée. */
export const IconMixed = () => (
  <svg class="ico ico-kind" viewBox="0 0 32 24" aria-hidden="true">
    <path d="M12 6.4H7.6a5.6 5.6 0 0 0 0 11.2H12M10 12h5" fill="none" stroke="var(--duo)" stroke-width="3.6" />
    <path fill="currentColor" d="M18 4h2.6v18H18zM21.4 4h3v3.4h-3zM27.4 4h3v3.4h-3zM24.4 7.4h3v3.4h-3zM21.4 10.8h3v3.4h-3zM27.4 10.8h3v3.4h-3z" />
  </svg>
);

/** Médaille : un pignon usiné. Le nombre de trous dit la couleur même sans la voir (3 or, 2 argent, 1 bronze). */
export function Medal({ kind, size }: { kind: 'gold' | 'silver' | 'bronze' | null; size?: number | string }) {
  const teeth = 14;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const p = (r: number, da: number) => `${(24 + Math.cos(a + da) * r).toFixed(2)} ${(24 + Math.sin(a + da) * r).toFixed(2)}`;
    d += `${i ? 'L' : 'M'}${p(18.6, -0.2)}L${p(22.6, -0.09)}L${p(22.6, 0.09)}L${p(18.6, 0.2)}`;
  }
  d += 'Z';
  if (!kind)
    return (
      <svg class="medal medal-none" viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
        <path d={d} fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="5 3" opacity=".55" />
      </svg>
    );
  const holes = { gold: [-90, 30, 150], silver: [180, 0], bronze: [0] }[kind];
  const off = kind === 'bronze' ? 0 : 6.4;
  return (
    <svg class={`medal medal-${kind}`} viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id={`m-${kind}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" class="m-l" />
          <stop offset=".38" class="m-m" />
          <stop offset=".55" class="m-l" />
          <stop offset=".72" class="m-m" />
          <stop offset="1" class="m-d" />
        </linearGradient>
        <linearGradient id={`n-${kind}`} x1="1" y1="1" x2="0" y2="0">
          <stop offset="0" class="m-l" />
          <stop offset=".5" class="m-m" />
          <stop offset="1" class="m-d" />
        </linearGradient>
      </defs>
      <path class="m-edge" d={d} transform="translate(0 1.4)" />
      <path d={d} fill={`url(#m-${kind})`} />
      <circle cx="24" cy="24" r="15.6" fill={`url(#n-${kind})`} />
      <circle cx="24" cy="24" r="14" fill={`url(#m-${kind})`} />
      {holes.map((a) => {
        const r = (a * Math.PI) / 180;
        return <circle key={a} class="m-hole" cx={24 + Math.cos(r) * off} cy={24 + Math.sin(r) * off} r="3.2" />;
      })}
    </svg>
  );
}

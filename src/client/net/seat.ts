/**
 * Place gardée par cet onglet : après un rechargement de page, rejoindre le même code rend sa place au
 * joueur au lieu de lui répondre que le salon est complet.
 *
 * « Dupliquer l'onglet » copie aussi sessionStorage : la copie prendrait la place de l'original. Un
 * verrou, tenu tant que la page vit, permet de voir que la place est encore occupée.
 */
const KEY = 'mc.room';
/** un verrou par place : l'hôte et l'invité peuvent être deux onglets du même navigateur */
const lockName = (code: string, token: string): string => `mc.room.${code}.${token.slice(0, 8)}`;

let release: (() => void) | null = null;
let held = '';

export function keepSeat(code: string, token: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ code, token }));
  } catch {
    return; // stockage indisponible : on perd seulement la reprise après rechargement
  }
  // les verrous n'existent qu'en https ou sur localhost
  const name = lockName(code, token);
  if (held === name || !navigator.locks) return;
  leaveSeat();
  held = name;
  const done = new Promise<void>((r) => (release = r));
  void navigator.locks.request(name, { mode: 'shared' }, () => done);
}

/** Le salon est perdu, mais on pourra tenter d'y reprendre sa place. */
export function leaveSeat(): void {
  release?.();
  release = null;
  held = '';
}
/** Départ volontaire. */
export function forgetSeat(): void {
  leaveSeat();
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* rien à oublier */
  }
}

export async function seatToken(code: string): Promise<string | null> {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { code?: unknown; token?: unknown } | null;
    if (v?.code !== code || typeof v.token !== 'string') return null;
    if (navigator.locks) {
      const { held: locks = [] } = await navigator.locks.query();
      const name = lockName(code, v.token);
      return locks.some((l) => l.name === name) ? null : v.token;
    }
    const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return nav?.type === 'reload' ? v.token : null;
  } catch {
    return null;
  }
}

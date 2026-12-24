/** Bruits de la cabine, par le moteur audio du jeu. Muets s'il n'est pas là : jamais bloquants. */
export function clack(kind: 'tick' | 'shutter'): void {
  import('../audio/index').then((m) => m.audio.ui(kind === 'shutter' ? 'shutter' : 'move')).catch(() => undefined);
}

import { signal } from '@preact/signals';
import { t } from '../i18n';
import { IconFull, IconUnfull } from './icons';

/** L'iPhone n'offre pas cette API (seulement l'ajout à l'écran d'accueil) : le bouton n'y apparaît pas. */
export const canFullscreen = (): boolean => document.fullscreenEnabled === true && typeof document.documentElement.requestFullscreen === 'function';
const on = signal(false);
document.addEventListener('fullscreenchange', () => (on.value = document.fullscreenElement !== null));

type Lockable = ScreenOrientation & { lock?(o: 'landscape'): Promise<void> };

export async function enterFullscreen(): Promise<void> {
  if (!canFullscreen() || document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    // sur téléphone, le verrou n'est permis qu'en plein écran ; ailleurs il échoue sans gravité
    await (screen.orientation as Lockable).lock?.('landscape');
  } catch {
    /* refusé par le navigateur : on joue dans la page */
  }
}
/** Au lancement d'un niveau sur un téléphone, l'écran entier est à nous. */
export function fullscreenOnPhone(): void {
  if (matchMedia('(pointer: coarse) and (max-height: 600px), (pointer: coarse) and (max-width: 600px)').matches) void enterFullscreen();
}

export function FullscreenButton() {
  if (!canFullscreen()) return null;
  const label = t(on.value ? 'ui.exitFullscreen' : 'ui.fullscreen');
  return (
    <button type="button" class="btn icon-only bare" aria-label={label} title={label} onClick={() => (on.value ? void document.exitFullscreen() : void enterFullscreen())}>
      {on.value ? <IconUnfull /> : <IconFull />}
    </button>
  );
}

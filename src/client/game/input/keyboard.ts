/**
 * Clavier : touches tenues, plus un verrou par touche pour qu'un appui plus court qu'un tick
 * ne se perde jamais.
 */
export class Keyboard {
  private readonly down = new Set<string>();
  private readonly latched = new Set<string>();
  private muted = false;

  constructor(
    private readonly o: {
      /** true si la touche sert au jeu : son effet par défaut (défilement, clic…) est bloqué */
      wants(code: string): boolean;
      onPress(code: string): void;
      onEscape(): void;
    },
  ) {
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
  }

  /** Tenue, ou enfoncée puis relâchée depuis la dernière lecture. */
  take(code: string): boolean {
    const tapped = this.latched.delete(code);
    return tapped || this.down.has(code);
  }
  mute(on: boolean): void {
    this.muted = on;
    this.release();
  }
  release(): void {
    this.down.clear();
    this.latched.clear();
  }
  dispose(): void {
    window.removeEventListener('keydown', this.onDown);
    window.removeEventListener('keyup', this.onUp);
    this.release();
  }

  /** Modificateur actif qui n'est pas lui-même une touche de jeu. */
  private foreign(active: boolean, code: string, name: string): boolean {
    if (!active || code.startsWith(name)) return false;
    return !this.down.has(`${name}Left`) && !this.down.has(`${name}Right`);
  }
  private readonly onDown = (e: KeyboardEvent): void => {
    if (this.muted || e.isComposing || isTyping(e.target)) return;
    // Ctrl+R, Alt+Tab, Cmd+W… appartiennent au navigateur, sauf si le joueur a choisi ce modificateur
    if (this.foreign(e.ctrlKey, e.code, 'Control') || this.foreign(e.altKey, e.code, 'Alt') || e.metaKey) return;
    if (e.code === 'Escape') {
      if (!e.repeat) this.o.onEscape();
      return;
    }
    if (!this.o.wants(e.code)) return;
    e.preventDefault();
    // La répétition automatique ne compte pas : une touche tenue depuis le menu pause (Entrée sur
    // « Reprendre ») ne doit pas faire réapparaître la moto au retour en jeu.
    if (e.repeat || this.down.has(e.code)) return;
    this.down.add(e.code);
    this.latched.add(e.code);
    this.o.onPress(e.code);
  };
  private readonly onUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };
}

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

/** AZERTY : ce que montre la touche physique quand le navigateur ne sait pas donner la disposition. */
const AZERTY: Record<string, string> = { KeyQ: 'A', KeyW: 'Z', KeyA: 'Q', KeyZ: 'W', Semicolon: 'M', KeyM: ',' };
const NAMED: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
};
let layout: ReadonlyMap<string, string> | null = null;

/** Lit la disposition réelle (Chrome, Edge) : « W » s'affiche « Z » sur un clavier français. */
export async function loadKeyLayout(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?(): Promise<ReadonlyMap<string, string>> } }).keyboard;
  try {
    layout = (await kb?.getLayoutMap?.()) ?? null;
  } catch {
    layout = null;
  }
}

/** Nom court d'une touche (KeyboardEvent.code), ou clé de texte « hud.key.* » si le nom se traduit. */
export function keyLabel(code: string, translate: (key: string) => string, language = navigator.language): string {
  if (NAMED[code]) return NAMED[code];
  if (code === 'Enter' || code === 'NumpadEnter') return translate('hud.key.enter');
  if (code === 'Space') return translate('hud.key.space');
  if (code === 'Backspace') return translate('hud.key.backspace');
  if (code.startsWith('Shift')) return translate(code === 'ShiftRight' ? 'hud.key.shiftRight' : 'hud.key.shiftLeft');
  if (code.startsWith('Control')) return 'Ctrl';
  if (code.startsWith('Alt')) return 'Alt';
  const real = layout?.get(code);
  if (real) return real.toUpperCase();
  if (/^fr(-FR|-BE)?$/i.test(language) && AZERTY[code]) return AZERTY[code];
  return code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
}

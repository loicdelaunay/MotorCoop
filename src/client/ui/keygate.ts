/** Touches qui agissent dans les menus. Les autres (Tab, F5, lettres…) ne sont jamais retenues. */
const ACTS = /^(Enter|NumpadEnter|Space|Escape|Arrow(Up|Down|Left|Right))$/;

/**
 * Menus sourds un instant. En quittant une partie, les doigts sont encore sur les commandes : la touche Entrée
 * (« Repartir » du joueur 1) validerait le bouton qui vient d'apparaître sous le focus, avant que quiconque l'ait lu.
 */
export class KeyGate {
  private until = -Infinity;
  /** touches enfoncées depuis la réouverture : les seules dont la répétition et le relâchement comptent */
  private readonly live = new Set<string>();

  hush(now: number, ms: number): void {
    this.until = now + ms;
    this.live.clear();
  }
  quiet(now: number): boolean {
    return now < this.until;
  }
  /** Vrai si cet évènement ne doit rien déclencher. */
  drops(e: { type: string; code: string; repeat: boolean }, now: number): boolean {
    if (!ACTS.test(e.code)) return false;
    // Firefox active un bouton au relâchement d'Espace, même si l'appui a été retenu
    if (e.type === 'keyup') return !this.live.delete(e.code);
    if (this.quiet(now)) return true;
    if (e.repeat) return !this.live.has(e.code);
    this.live.add(e.code);
    return false;
  }
}

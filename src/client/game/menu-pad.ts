import { BTN, type PadLike } from './input/gamepad';
import { deadzone } from './input/assign';

export type MenuAction = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

const FIRST_REPEAT = 380;
const NEXT_REPEAT = 110;

/** Navigation d'un menu à la manette : fronts d'appui, répétition des directions tenues. */
export class MenuPad {
  /** ce qui est déjà tenu à l'ouverture (Start…) ne déclenche rien avant d'être relâché */
  private held: Set<MenuAction> | null = null;
  private repeatAt = 0;

  poll(pads: readonly PadLike[], now: number): MenuAction[] {
    const cur = new Set<MenuAction>();
    for (const p of pads) {
      const on = (i: number) => p.buttons[i]?.pressed === true;
      const x = deadzone(p.axes[0] ?? 0, 0.5);
      const y = deadzone(p.axes[1] ?? 0, 0.5);
      if (on(BTN.up) || y < 0) cur.add('up');
      if (on(BTN.down) || y > 0) cur.add('down');
      if (on(BTN.left) || x < 0) cur.add('left');
      if (on(BTN.right) || x > 0) cur.add('right');
      if (on(BTN.a)) cur.add('ok');
      if (on(BTN.b) || on(BTN.start)) cur.add('back');
    }
    const prev = this.held ?? cur;
    const out = [...cur].filter((a) => !prev.has(a));
    if (out.length > 0) this.repeatAt = now + FIRST_REPEAT;
    else if (now >= this.repeatAt) {
      const again = [...cur].filter((a) => a !== 'ok' && a !== 'back' && prev.has(a));
      if (again.length > 0 && this.held) {
        this.repeatAt = now + NEXT_REPEAT;
        out.push(...again);
      }
    }
    this.held = cur;
    return out;
  }
}

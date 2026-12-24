import { describe, expect, it } from 'vitest';
import { assignKeys, assignPads, deadzone, EmotePulse, LeanRamp } from '../src/client/game/input/assign';
import { padFamily, readPad, type PadLike } from '../src/client/game/input/gamepad';
import { pickControl, slideControl, wheelPick, WHEEL, type Box, type TouchControl } from '../src/client/game/input/touch';
import { MenuPad } from '../src/client/game/menu-pad';
import { EMOTES } from '../src/shared/input';

const none = new Map<number, number>();
const pad = (o: { axes?: number[]; on?: number[]; values?: Record<number, number> } = {}): PadLike => ({
  index: 0,
  id: '',
  connected: true,
  axes: o.axes ?? [0, 0],
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: o.on?.includes(i) ?? false, value: o.values?.[i] ?? (o.on?.includes(i) ? 1 : 0) })),
});

describe('affectation des périphériques', () => {
  it('seul : toutes les manettes et les deux schémas de touches pilotent le joueur', () => {
    expect([...assignPads(none, [0, 2, 3], 1).values()]).toEqual([0, 0, 0]);
    expect(assignKeys(1, assignPads(none, [0], 1), new Set([0]))).toEqual({ 0: 0, 1: 0 });
  });
  it('à deux au clavier : un schéma chacun', () => {
    expect(assignKeys(2, none, new Set())).toEqual({ 0: 0, 1: 1 });
  });
  it('à deux avec une manette : elle va au joueur 2, qui rend ses touches dès qu’il s’en sert', () => {
    const p = assignPads(none, [1], 2);
    expect(p.get(1)).toBe(1);
    expect(assignKeys(2, p, new Set())).toEqual({ 0: 0, 1: 1 });
    expect(assignKeys(2, p, new Set([1]))).toEqual({ 0: 0, 1: 0 });
  });
  it('à deux manettes : ordre de branchement, clavier partagé en secours', () => {
    const p = assignPads(none, [1, 0], 2);
    expect([p.get(0), p.get(1)]).toEqual([0, 1]);
    expect(assignKeys(2, p, new Set([0, 1]))).toEqual({ 0: 0, 1: 1 });
  });
  it('brancher une seconde manette n’échange jamais les joueurs en pleine course', () => {
    const first = assignPads(none, [3], 2);
    const both = assignPads(first, [0, 3], 2);
    expect(both.get(3)).toBe(1);
    expect(both.get(0)).toBe(0);
    expect(assignPads(both, [0], 2).get(0)).toBe(0); // et en débrancher une non plus
  });
});

describe('dosage', () => {
  it('le penché monte en moins de dix ticks et un appui bref reste partiel', () => {
    const r = new LeanRamp();
    expect(r.step(1)).toBeCloseTo(0.3);
    r.step(1);
    expect(r.step(1)).toBeLessThan(0.6);
    for (let k = 0; k < 6; k++) r.step(1);
    expect(r.value).toBe(1);
  });
  it('relâcher revient à zéro en trois ticks, inverser repart aussitôt de l’autre côté', () => {
    const r = new LeanRamp();
    for (let k = 0; k < 10; k++) r.step(-1);
    expect(r.step(1)).toBeCloseTo(0.3);
    for (let k = 0; k < 3; k++) r.step(0);
    expect(r.value).toBe(0);
  });
  it('zone morte sans saut, butée atteinte avant le bord', () => {
    expect(deadzone(0.17)).toBe(0);
    expect(deadzone(0.19)).toBeLessThan(0.05);
    expect(deadzone(-0.95)).toBe(-1);
    expect(deadzone(NaN)).toBe(0);
  });
  it('une émote dure quelques ticks puis rend la main au klaxon tenu', () => {
    const e = new EmotePulse();
    e.push(5);
    const seq = Array.from({ length: 6 }, () => e.next(true));
    expect(seq).toEqual([5, 5, 5, 5, 1, 1]);
    expect(e.next(false)).toBe(0);
  });
});

describe('manette', () => {
  it('gâchettes analogiques, A en gaz de secours, B et X pour repartir, Y pour le klaxon', () => {
    expect(readPad(pad({ values: { 7: 0.5, 6: 1 } }))).toMatchObject({ brake: 1, respawn: false });
    expect(readPad(pad({ values: { 7: 0.5 } })).throttle).toBeCloseTo(0.49, 1);
    expect(readPad(pad({ on: [0] })).throttle).toBe(1);
    expect(readPad(pad({ on: [1] })).respawn).toBe(true);
    expect(readPad(pad({ on: [2] })).respawn).toBe(true);
    expect(readPad(pad({ on: [3] })).horn).toBe(true);
  });
  it('la croix penche à gauche et à droite, et donne les six émotes en haut et en bas', () => {
    expect(readPad(pad({ on: [14] })).dpad).toBe(-1);
    expect(readPad(pad({ on: [15] })).dpad).toBe(1);
    const all = [[12], [13], [12, 4], [13, 4], [12, 5], [13, 5]].map((on) => readPad(pad({ on })).emote);
    expect([...all].sort()).toEqual([2, 3, 4, 5, 6, 7]);
  });
  it('un stick qui dérive un peu ne compte pas comme un usage', () => {
    expect(readPad(pad({ axes: [0.22, 0] })).active).toBe(false);
    expect(readPad(pad({ axes: [0.8, 0] })).active).toBe(true);
  });
  it('reconnaît la famille pour nommer les boutons', () => {
    expect(padFamily('DualSense Wireless Controller (Vendor: 054c Product: 0ce6)')).toBe('playstation');
    expect(padFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(padFamily('USB Gamepad')).toBe('generic');
  });
  it('dans un menu : ce qui est déjà tenu ne déclenche rien, une direction tenue se répète', () => {
    const m = new MenuPad();
    expect(m.poll([pad({ on: [9] })], 0)).toEqual([]);
    expect(m.poll([pad()], 16)).toEqual([]);
    expect(m.poll([pad({ on: [13] })], 32)).toEqual(['down']);
    expect(m.poll([pad({ on: [13] })], 200)).toEqual([]);
    expect(m.poll([pad({ on: [13] })], 420)).toEqual(['down']);
    expect(m.poll([pad({ on: [13] })], 440)).toEqual([]);
    expect(m.poll([pad()], 450)).toEqual([]);
    expect(m.poll([pad({ on: [0] })], 460)).toEqual(['ok']);
    expect(m.poll([pad({ on: [0] })], 2000)).toEqual([]);
    expect(m.poll([pad({ on: [1] })], 2016)).toEqual(['back']);
  });
});

describe('tactile', () => {
  // téléphone 844×390 : deux paires en bas, petits boutons au-dessus
  const boxes: Record<TouchControl, Box> = {
    back: { x: 17, y: 281, w: 97, h: 97 },
    forward: { x: 124, y: 281, w: 97, h: 97 },
    brake: { x: 605, y: 281, w: 97, h: 97 },
    gas: { x: 712, y: 263, w: 115, h: 115 },
    horn: { x: 17, y: 211, w: 54, h: 54 },
    respawn: { x: 773, y: 193, w: 54, h: 54 },
  };
  it('les pouces peuvent déborder des grands boutons', () => {
    expect(pickControl(2, 388, boxes, 844)).toBe('back');
    expect(pickControl(240, 330, boxes, 844)).toBe('forward');
    expect(pickControl(842, 300, boxes, 844)).toBe('gas');
    expect(pickControl(590, 380, boxes, 844)).toBe('brake');
  });
  it('les petits boutons passent avant, et le milieu de l’écran ne fait rien', () => {
    expect(pickControl(40, 240, boxes, 844)).toBe('horn');
    expect(pickControl(800, 215, boxes, 844)).toBe('respawn');
    expect(pickControl(420, 330, boxes, 844)).toBeNull();
    expect(pickControl(420, 60, boxes, 844)).toBeNull();
  });
  it('glisser change de bouton dans la même paire, sans clignoter à la frontière', () => {
    expect(slideControl(60, 'forward', boxes)).toBe('back');
    expect(slideControl(121, 'back', boxes)).toBe('back');
    expect(slideControl(121, 'forward', boxes)).toBe('forward');
    expect(slideControl(2000, 'back', boxes)).toBe('forward'); // jamais vers l'autre pouce
    expect(slideControl(700, 'horn', boxes)).toBe('horn');
  });
  it('la roue choisit par direction et annule au centre', () => {
    expect(wheelPick(5, 5)).toBe(-1);
    expect(WHEEL.map((_, i) => wheelPick(80 * Math.sin((i * Math.PI) / 3), -80 * Math.cos((i * Math.PI) / 3)))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(new Set(WHEEL.map((i) => EMOTES[i])).size).toBe(6);
    expect(WHEEL).not.toContain(1); // le klaxon a déjà son bouton
  });
});

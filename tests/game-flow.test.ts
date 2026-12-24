import { describe, expect, it } from 'vitest';
import { KeyGate } from '../src/client/ui/keygate';
import { keptTicks, winnerOf } from '../src/client/ui/verdict';
import type { PlayerResult } from '../src/shared/types';

const arrivals = (...ticks: number[]): PlayerResult[] => ticks.map((t) => ({ ticks: t, faults: 0 }));

describe('ce que vaut une partie, finie ou interrompue', () => {
  it('course en ligne : mon arrivée compte même si l’autre n’arrive jamais', () => {
    expect(keptTicks('race', [0], arrivals(1803, -1))).toBe(1803);
    expect(keptTicks('race', [1], arrivals(1803, -1))).toBe(-1);
    expect(winnerOf('race', arrivals(1803, -1))).toBe(0);
  });
  it('course sur le même écran : le meilleur des deux ; seul : le mien', () => {
    expect(keptTicks('race', [0, 1], arrivals(2000, 1900))).toBe(1900);
    expect(keptTicks('race', [0, 1], arrivals(-1, 1900))).toBe(1900);
    expect(keptTicks('race', [0], arrivals(1700))).toBe(1700);
  });
  it('entraide et final : il faut que les deux arrivent, au temps du dernier', () => {
    for (const kind of ['coop', 'mixed'] as const) {
      expect(keptTicks(kind, [0], arrivals(4000, -1))).toBe(-1);
      expect(keptTicks(kind, [0], arrivals(4000, 4100))).toBe(4100);
    }
    expect(winnerOf('coop', arrivals(4000, 4100))).toBeNull();
    expect(winnerOf('mixed', arrivals(4000, -1))).toBe(0);
  });
  it('ni vainqueur sans arrivée, ni duel à un seul pilote', () => {
    expect(winnerOf('race', arrivals(-1, -1))).toBeNull();
    expect(winnerOf('race', arrivals(1800))).toBeNull();
    expect(winnerOf('race', arrivals(1800, 1800))).toBe('tie');
  });
});

describe('menus sourds à la sortie d’une partie', () => {
  const down = (code: string, repeat = false) => ({ type: 'keydown', code, repeat });
  const up = (code: string) => ({ type: 'keyup', code, repeat: false });

  it('Entrée martelée pendant que les résultats arrivent ne valide rien', () => {
    const g = new KeyGate();
    expect(g.drops(down('Enter'), 0)).toBe(false);
    g.hush(100, 900);
    for (const t of [101, 400, 999]) {
      expect(g.drops(down('Enter'), t)).toBe(true);
      expect(g.drops(up('Enter'), t + 1)).toBe(true);
    }
    expect(g.drops(down('Enter'), 1000)).toBe(false);
  });
  it('une touche tenue depuis la partie reste muette jusqu’à ce qu’on la relâche', () => {
    const g = new KeyGate();
    g.drops(down('Enter'), 0);
    g.hush(100, 900);
    for (let t = 110; t < 5000; t += 33) expect(g.drops(down('Enter', true), t)).toBe(true);
    // Firefox validerait au relâchement d'Espace
    expect(g.drops(up('Space'), 5000)).toBe(true);
    g.drops(up('Enter'), 5000);
    expect(g.drops(down('Enter'), 5100)).toBe(false);
    expect(g.drops(down('Enter', true), 5600)).toBe(false);
    expect(g.drops(up('Enter'), 5700)).toBe(false);
  });
  it('ne retient jamais Tab, F5 ni les lettres', () => {
    const g = new KeyGate();
    g.hush(0, 900);
    for (const code of ['Tab', 'F5', 'F11', 'KeyA', '']) expect(g.drops(down(code), 10)).toBe(false);
  });
});

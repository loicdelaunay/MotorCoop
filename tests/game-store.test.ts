import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEVELS } from '../src/shared/levels';

/** Un navigateur réduit au nécessaire : un stockage commun, et l'évènement « storage » reçu par les AUTRES onglets. */
class Disk {
  data = new Map<string, string>();
  tabs: { listeners: ((e: { key: string | null }) => void)[] }[] = [];
  /** onglet endormi : ses évènements n'arrivent plus */
  asleep = new Set<object>();
  writes = 0;
  tell(from: object, key: string | null): void {
    for (const t of this.tabs) if (t !== from && !this.asleep.has(t)) t.listeners.forEach((f) => f({ key }));
  }
}
type Store = typeof import('../src/client/store');

describe('sauvegarde partagée entre deux onglets', () => {
  let disk: Disk;
  /** Fait agir cet onglet : le stockage simulé doit savoir d'où vient l'écriture. */
  const as = (tab: object, act: () => void = () => undefined): void => {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => disk.data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        disk.writes++;
        if (disk.data.get(k) === v) return;
        disk.data.set(k, v);
        disk.tell(tab, k);
      },
    });
    act();
  };
  /** Ouvre un onglet : le module est rechargé, avec sa propre fenêtre et le même stockage. */
  const open = async (): Promise<{ store: Store; tab: object }> => {
    const tab = { listeners: [] as ((e: { key: string | null }) => void)[] };
    disk.tabs.push(tab);
    vi.stubGlobal('window', { addEventListener: (t: string, f: (e: { key: string | null }) => void) => t === 'storage' && tab.listeners.push(f) });
    as(tab);
    vi.resetModules();
    return { store: await import('../src/client/store'), tab };
  };
  const saved = () => JSON.parse(disk.data.get('mc.progress') ?? '{}');
  beforeEach(() => {
    disk = new Disk();
  });
  afterAll(() => void vi.unstubAllGlobals());

  it('l’ancien onglet voit ce que le nouveau a gagné, et ne l’efface pas', async () => {
    const a = await open();
    const b = await open();
    as(b.tab, () => LEVELS.slice(0, 3).forEach((l) => b.store.recordResult(l, 1000)));
    expect(Object.keys(a.store.progress.value)).toHaveLength(3);
    as(a.tab, () => a.store.recordResult(LEVELS[0], 60 * LEVELS[0].medals.bronze));
    expect(saved()['docks-1']).toEqual({ best: 1000, medal: 'gold', done: true });
    expect(Object.keys(saved())).toEqual(['docks-1', 'docks-2', 'docks-3']);
  });
  it('même endormi, un onglet fusionne avant d’enregistrer', async () => {
    const a = await open();
    const b = await open();
    disk.asleep.add(a.tab);
    as(b.tab, () => LEVELS.slice(0, 2).forEach((l) => b.store.recordResult(l, 1000)));
    expect(a.store.progress.value).toEqual({});
    let r: ReturnType<Store['recordResult']> | null = null;
    as(a.tab, () => (r = a.store.recordResult(LEVELS[0], 1200)));
    expect(r).toMatchObject({ newBest: false, newMedal: false });
    expect(saved()['docks-1'].best).toBe(1000);
    expect(saved()['docks-2'].done).toBe(true);
  });
  it('effacer la progression l’efface partout', async () => {
    const a = await open();
    const b = await open();
    as(a.tab, () => a.store.recordResult(LEVELS[0], 1000));
    expect(b.store.progress.value['docks-1'].done).toBe(true);
    as(b.tab, () => void (b.store.progress.value = {}));
    expect(a.store.progress.value).toEqual({});
    as(a.tab, () => a.store.recordResult(LEVELS[1], 1000));
    expect(Object.keys(saved())).toEqual(['docks-2']);
  });
  it('recevoir ne réécrit rien : deux onglets ne se répondent pas sans fin', async () => {
    const a = await open();
    await open();
    disk.writes = 0;
    as(a.tab, () => void (a.store.settings.value = { ...a.store.settings.value, master: 0.3 }));
    expect(disk.writes).toBe(1);
  });
  it('dans un salon, chaque onglet garde son pilote', async () => {
    const a = await open();
    const b = await open();
    const rename = (s: Store, name: string) => s.setLook(0, { ...s.looks.value[0], name });
    as(b.tab, () => rename(b.store, 'Ana'));
    expect(a.store.looks.value[0].name).toBe('Ana');
    a.store.inRoom.value = true;
    as(b.tab, () => rename(b.store, 'Bo'));
    expect(a.store.looks.value[0].name).toBe('Ana');
  });

  it('klaxon du joueur 1 : l’ancienne touche Maj droite est déplacée une fois, un choix exprès reste', async () => {
    const old = { keys: [{ horn: 'ShiftRight', throttle: 'KeyI' }, {}] };
    disk.data.set('mc.settings', JSON.stringify(old));
    const a = await open();
    expect(a.store.settings.value.keys[0]).toMatchObject({ horn: 'Backspace', throttle: 'KeyI' });
    const keys: Store['DEFAULT_KEYS'] = [{ ...a.store.DEFAULT_KEYS[0], horn: 'ShiftRight' }, a.store.DEFAULT_KEYS[1]];
    as(a.tab, () => void (a.store.settings.value = { ...a.store.settings.value, keys }));
    expect((await open()).store.settings.value.keys[0].horn).toBe('ShiftRight');
    // touche déjà prise par le joueur : on ne crée pas de conflit
    disk.data.set('mc.settings', JSON.stringify({ keys: [{ horn: 'ShiftRight', brake: 'Backspace' }, {}] }));
    expect((await open()).store.settings.value.keys[0].horn).toBe('ShiftRight');
  });
  it('aucune touche d’origine n’est un modificateur', async () => {
    const { store } = await open();
    for (const m of store.DEFAULT_KEYS) for (const code of Object.values(m)) expect(code).not.toMatch(/Shift|Control|Alt|Meta/);
  });
});

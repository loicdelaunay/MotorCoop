import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mixer } from '../mixer';
import { findLoop, findLoopGently, Music } from '../music';

/** Piste factice : un coup toutes les demi-secondes, puis un fondu final. */
function track(seconds: number, rate = 8000): AudioBuffer {
  const n = seconds * rate;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = Math.sin(i * 0.21) * Math.exp(-((i / rate) % 0.5) * 6) * Math.min(1, (n - i) / rate / 6);
  return { sampleRate: rate, length: n, duration: seconds, numberOfChannels: 1, getChannelData: () => d } as unknown as AudioBuffer;
}
const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), setValueCurveAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
const node = () => {
  const n = { gain: param(), connect: vi.fn((x: unknown) => x), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), buffer: null, loop: false, onended: null };
  return n;
};

beforeEach(() => vi.stubGlobal('document', { hidden: false, baseURI: 'http://jeu.test/' }));
afterEach(() => vi.unstubAllGlobals());

describe('point de boucle', () => {
  it('par tranches ou d’un bloc : même résultat', async () => {
    const b = track(60);
    const whole = findLoop(b);
    expect(whole.overlap).toBe(2);
    expect(await findLoopGently(b)).toEqual(whole);
  });
  it('rend la main à l’affichage pendant le calcul', async () => {
    const pause = vi.spyOn(globalThis, 'setTimeout');
    let clock = 0;
    // une horloge qui avance de 1 ms par lecture : le résultat ne dépend pas de la machine
    vi.spyOn(performance, 'now').mockImplementation(() => ++clock);
    await findLoopGently(track(60));
    expect(pause.mock.calls.length).toBeGreaterThan(5);
    vi.restoreAllMocks();
  });
});

describe('changement de piste', () => {
  it('une piste abandonnée pendant son décodage ne reste pas en mémoire', async () => {
    const pending: ((b: AudioBuffer) => void)[] = [];
    const ctx = { currentTime: 0, createGain: node, createBufferSource: node, decodeAudioData: () => new Promise<AudioBuffer>((go) => pending.push(go)) };
    const bank = { load: vi.fn(), forget: vi.fn() };
    vi.stubGlobal('fetch', async (url: string) => ({
      ok: true,
      json: async () => ({ images: {}, music: { menu: { duration: 60, loop: true }, garage: { duration: 60, loop: true } } }),
      arrayBuffer: async () => url,
    }));
    const music = new Music({ ctx, music: node(), bank } as unknown as Mixer);
    const first = music.play('menu');
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const second = music.play('garage');
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    // la bonne piste arrive d'abord ; l'ancienne finit de se décoder ensuite
    pending[1](track(60));
    await second;
    pending[0](track(60));
    await first;
    const { cache } = music as unknown as { cache: Map<string, AudioBuffer> };
    expect([...cache.keys()]).toEqual(['garage']);
    // et l'abandon ne déclenche pas le calcul de la boucle de secours
    expect(bank.load).not.toHaveBeenCalled();
  });
});

import { assetRate, renderAsset, type AssetKey } from './render-asset';

type Waiter = (data: Float32Array[]) => void;

/**
 * Banque de sons : calcule à la demande dans un Worker, garde le résultat en mémoire.
 * Sans Worker (navigateur bridé), le calcul se fait ici, un son par tour de boucle d'événements.
 */
export class Bank {
  private readonly buffers = new Map<AssetKey, AudioBuffer[]>();
  private readonly waiting = new Map<AssetKey, Waiter[]>();
  private readonly queue: AssetKey[] = [];
  private worker: Worker | null = null;
  private timer = 0;
  private readonly sr: number;

  constructor(private readonly ctx: BaseAudioContext) {
    // au-delà de 48 kHz on paierait double pour des sons qu'aucune oreille ne distingue
    this.sr = Math.min(48000, ctx.sampleRate);
    try {
      this.worker = new Worker(new URL('./bank.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<{ key: AssetKey; data: Float32Array[] }>) => this.store(e.data.key, e.data.data);
      this.worker.onerror = (e) => {
        // le Worker n'a pas pu démarrer (politique de sécurité, vieux navigateur) : on reprend tout ici
        e.preventDefault();
        this.worker?.terminate();
        this.worker = null;
        this.queue.push(...this.waiting.keys());
        this.pump();
      };
    } catch {
      this.worker = null;
    }
  }

  /** Le son s'il est prêt, sinon null : le calcul est alors lancé pour la prochaine fois. */
  get(key: AssetKey): AudioBuffer | null {
    const b = this.buffers.get(key);
    if (b) return b[0];
    void this.load(key);
    return null;
  }

  load(key: AssetKey): Promise<AudioBuffer> {
    return this.loadAll(key).then((b) => b[0]);
  }

  /** Les sons « engine » contiennent plusieurs boucles, d'où le tableau. */
  loadAll(key: AssetKey): Promise<AudioBuffer[]> {
    const ready = this.buffers.get(key);
    if (ready) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const done: Waiter = () => resolve(this.buffers.get(key)!);
      const list = this.waiting.get(key);
      if (list) {
        list.push(done);
        return;
      }
      this.waiting.set(key, [done]);
      if (this.worker) this.worker.postMessage({ key, sr: this.sr });
      else {
        this.queue.push(key);
        this.pump();
      }
    });
  }

  /** Oublie un son volumineux dont on n'a plus besoin (musiques de secours). */
  forget(key: AssetKey): void {
    this.buffers.delete(key);
  }

  private pump(): void {
    if (this.timer || this.queue.length === 0) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      const key = this.queue.shift()!;
      this.store(key, renderAsset(key, this.sr));
      this.pump();
    }, 0);
  }

  private store(key: AssetKey, data: Float32Array[]): void {
    const rate = assetRate(key, this.sr);
    // un moteur de secours est une série de boucles mono ; le reste est mono ou stéréo
    const groups = key.startsWith('engine/') ? data.map((d) => [d]) : [data];
    this.buffers.set(
      key,
      groups.map((channels) => {
        const b = this.ctx.createBuffer(channels.length, channels[0].length, rate);
        channels.forEach((d, i) => b.getChannelData(i).set(d));
        return b;
      }),
    );
    const list = this.waiting.get(key) ?? [];
    this.waiting.delete(key);
    for (const w of list) w(data);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    clearTimeout(this.timer);
    this.queue.length = 0;
    this.waiting.clear();
    this.buffers.clear();
  }
}

/** Côté page : ouvre le worker, suit son chargement et lui confie les photos. */
import { signal } from '@preact/signals';
import { asset } from '../assets';
import { Developer } from './develop';
import type { FromWorker, Replies, Request, Shot, Shots } from './protocol';
import type { StyleId } from './styles';

export type EngineState = 'idle' | 'loading' | 'ready' | 'failed';

type Pending = { resolve(v: never): void; reject(e: Error): void };
export class Closed extends Error {}

export class FaceEngine {
  readonly state = signal<EngineState>('idle');
  /** 0..1 */
  readonly progress = signal(0);
  delegate: 'GPU' | 'CPU' | null = null;
  /** requêtes vers des tiers que la bibliothèque a tentées et que le worker a refusées */
  blocked = 0;
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private loading: Promise<boolean> | null = null;
  /** repli quand le worker ne démarre pas : même traitement, sur la page */
  private inline: Developer | null = null;
  private disposed = false;

  private start(): Worker | null {
    if (this.worker || this.inline) return this.worker;
    try {
      const w = new Worker(new URL('./face.worker.ts', import.meta.url), { type: 'module', name: 'face' });
      w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
      w.onerror = (e) => {
        e.preventDefault();
        this.fall(new Error(e.message || 'worker indisponible'));
      };
      this.worker = w;
    } catch (e) {
      this.fall(e instanceof Error ? e : new Error(String(e)));
    }
    return this.worker;
  }

  private fall(e: Error): void {
    this.worker?.terminate();
    this.worker = null;
    this.inline ??= new Developer();
    this.state.value = 'failed';
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  private receive(m: FromWorker): void {
    if ('type' in m) {
      if (m.type === 'progress') this.progress.value = Math.max(this.progress.value, m.value);
      else this.blocked++;
      return;
    }
    const p = this.pending.get(m.id);
    this.pending.delete(m.id);
    if (!p) return;
    if (m.ok) p.resolve(m.value as never);
    else p.reject(new Error(m.error));
  }

  private call<K extends Request['type']>(m: Extract<Request, { type: K }>, transfer: Transferable[] = []): Promise<Replies[K]> {
    if (this.disposed) return Promise.reject(new Closed());
    const w = this.start();
    if (!w) return Promise.reject(new Error('worker indisponible'));
    const id = ++this.seq;
    return new Promise<Replies[K]>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending['resolve'], reject });
      w.postMessage({ ...m, id }, transfer);
    });
  }

  /** Charge l'IA (une seule fois). Résout à false si elle est indisponible ; ne rejette jamais. */
  load(cpu = false): Promise<boolean> {
    if (this.state.value === 'failed') this.loading = null;
    this.loading ??= (async () => {
      this.state.value = 'loading';
      this.progress.value = 0;
      try {
        const r = await this.call<'load'>({ type: 'load', base: asset('face/'), cpu });
        this.delegate = r.delegate;
        this.state.value = 'ready';
        return true;
      } catch (e) {
        if (!(e instanceof Closed)) console.warn('[face] IA indisponible, placement manuel', e);
        this.state.value = 'failed';
        return false;
      }
    })();
    return this.loading;
  }

  /** Attend la fin du chargement en cours, sans le relancer s'il a échoué. */
  async settled(): Promise<boolean> {
    return this.loading ? this.loading : false;
  }

  /** Points du visage dans une image du flux ; l'image est consommée. */
  async track(frame: ImageBitmap, time: number): Promise<Float32Array | null> {
    return (await this.call<'track'>({ type: 'track', frame, time }, [frame])).points;
  }

  /** Cherche le visage dans une photo, sans la consommer. null = aucun visage ou IA absente. */
  async find(photo: ImageBitmap): Promise<Float32Array | null> {
    if (this.state.value !== 'ready') return null;
    const copy = await createImageBitmap(photo);
    return (await this.call<'find'>({ type: 'find', photo: copy }, [copy])).points;
  }

  /** Développe la photo neutre et les éventuelles vraies grimaces, sans les consommer. */
  async prepare(shots: Shots): Promise<Replies['prepare']> {
    if (!this.inline) {
      try {
        const copy = async (s: Shot): Promise<Shot> => ({ ...s, photo: await createImageBitmap(s.photo) });
        const [n, e, c] = shots;
        const copies = await Promise.all([copy(n), e ? copy(e) : null, c ? copy(c) : null]);
        return await this.call<'prepare'>({ type: 'prepare', shots: copies }, copies.flatMap((s) => (s ? [s.photo] : [])));
      } catch (e) {
        if (e instanceof Closed) throw e;
        // navigateur sans canevas 2D dans les workers, ou worker mort : on refait le travail ici
        this.inline = new Developer();
      }
    }
    return this.inline.prepare(shots);
  }

  async style(style: StyleId): Promise<Uint8ClampedArray<ArrayBuffer>[]> {
    if (this.inline) return this.inline.style(style);
    return (await this.call<'style'>({ type: 'style', style })).images;
  }

  /** Arrête tout : le worker emporte avec lui les modèles, la mémoire wasm et les photos. */
  dispose(): void {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    this.inline = null;
    for (const p of this.pending.values()) p.reject(new Closed());
    this.pending.clear();
  }
}

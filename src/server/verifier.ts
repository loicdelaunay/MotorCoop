import { Worker } from 'node:worker_threads';
import type { ReplayJob, ReplayResult } from './replay';

export type VerifyOutcome = ReplayResult | { ok: false; reason: 'busy' | 'crashed' };

export interface VerifierOptions {
  /** parties en attente au maximum, celle en cours non comprise */
  maxQueue?: number;
  /** temps de calcul accordé à une partie */
  budgetMs?: number;
  /** le worker est arrêté après ce temps sans travail, pour rendre sa mémoire au serveur */
  idleMs?: number;
}

interface Pending {
  job: ReplayJob;
  cost: number;
  resolve: (r: VerifyOutcome) => void;
}

/**
 * En production le worker est un fichier .js voisin, produit par tools/build-server.mjs.
 * En développement et dans les tests on part des sources : Node a alors besoin de tsx pour lire
 * le TypeScript (les « const enum » de la simulation dépassent son simple retrait des types).
 */
function spawnWorker(): Worker {
  const fromSources = import.meta.url.endsWith('.ts');
  return new Worker(new URL(fromSources ? './verify-worker.ts' : './verify-worker.js', import.meta.url), {
    execArgv: fromSources ? ['--import', 'tsx'] : [],
    resourceLimits: { maxOldGenerationSizeMb: 192 },
  });
}

/** Fait rejouer les parties une par une dans un unique worker, avec une file bornée. */
export class Verifier {
  private readonly maxQueue: number;
  private readonly budgetMs: number;
  private readonly idleMs: number;
  private worker: Worker | null = null;
  private current: Pending | null = null;
  private queue: Pending[] = [];
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(o: VerifierOptions = {}) {
    this.maxQueue = o.maxQueue ?? 16;
    // une demi-heure à deux demande 20 à 35 s sur une machine déjà occupée
    this.budgetMs = o.budgetMs ?? 60_000;
    this.idleMs = o.idleMs ?? 120_000;
  }

  /** parties en cours et en attente */
  get load(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  /**
   * `cost` : ce que ce visiteur a demandé récemment, cette partie comprise. La file sert d'abord ceux qui
   * demandent le moins, et refuse les plus gourmands quand elle est pleine : la remplir de parties
   * interminables ne ferme pas le classement aux autres. À égalité, le premier arrivé passe devant.
   */
  verify(job: Omit<ReplayJob, 'budgetMs'>, cost = 0): Promise<VerifyOutcome> {
    if (this.closed) return Promise.resolve({ ok: false, reason: 'busy' });
    if (this.queue.length >= this.maxQueue) {
      const last = this.queue.at(-1);
      if (!last || last.cost <= cost) return Promise.resolve({ ok: false, reason: 'busy' });
      this.queue.pop();
      last.resolve({ ok: false, reason: 'busy' });
    }
    return new Promise((resolve) => {
      const after = this.queue.findLastIndex((p) => p.cost <= cost);
      this.queue.splice(after + 1, 0, { job: { ...job, budgetMs: this.budgetMs }, cost, resolve });
      this.next();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const p of this.queue.splice(0)) p.resolve({ ok: false, reason: 'busy' });
    this.settle({ ok: false, reason: 'busy' });
    await this.stopWorker();
  }

  private next(): void {
    if (this.current || this.closed) return;
    const p = this.queue.shift();
    if (!p) {
      this.arm(this.idleMs, () => void this.stopWorker());
      return;
    }
    this.current = p;
    // Le worker surveille lui-même son budget. Ce délai plus large est le filet de sécurité :
    // une boucle infinie dans la physique ne rendrait jamais la main.
    this.arm(this.budgetMs + 5_000, () => this.fail('délai dépassé'));
    this.ensureWorker().postMessage(p.job);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = spawnWorker();
    // tous les évènements d'un worker déjà remplacé sont ignorés
    w.on('message', (r: ReplayResult) => {
      if (this.worker === w) this.settle(r);
    });
    w.on('error', (e: unknown) => {
      if (this.worker === w) this.fail(e instanceof Error ? e.message : String(e));
    });
    w.on('exit', (code) => {
      if (this.worker === w) this.fail(`arrêt inattendu (code ${code})`);
    });
    w.unref();
    this.worker = w;
    return w;
  }

  private fail(why: string): void {
    console.error('[scores] vérificateur relancé :', why);
    void this.stopWorker();
    this.settle({ ok: false, reason: 'crashed' });
  }

  private settle(r: VerifyOutcome): void {
    const p = this.current;
    this.current = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    p?.resolve(r);
    this.next();
  }

  private arm(ms: number, f: () => void): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(f, ms);
    this.timer.unref();
  }

  private async stopWorker(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    await w?.terminate();
  }
}

/** Worker de la cabine : IA et traitement d'image, sans jamais bloquer l'interface. */
import { Developer } from './develop';
import { Vision } from './vision';
import type { Envelope, FromWorker, Replies } from './protocol';

const post = (m: FromWorker) => self.postMessage(m);

/**
 * Les bibliothèques wasm écrivent leurs messages d'information sur la sortie d'erreur.
 * On ne garde que les vraies erreurs, sinon la console en est pleine à chaque photo.
 */
for (const level of ['log', 'info', 'warn', 'error'] as const) {
  const real = console[level].bind(console);
  console[level] = (...a: unknown[]) => {
    if (!/^(INFO:|[IW]\d{4} |Graph (successfully|finished)|OpenGL error checking)/.test(String(a[0]))) real(...a);
  };
}

let vision: Vision | null = null;
const developer = new Developer(async (image) => (vision ? vision.segment(image) : null));

async function handle(m: Envelope): Promise<Replies[keyof Replies]> {
  switch (m.type) {
    case 'load': {
      const v = new Vision(
        m.base,
        (value) => post({ id: 0, type: 'progress', value }),
        (url) => post({ id: 0, type: 'blocked', url }),
      );
      await v.load(m.cpu === true);
      vision = v;
      return { delegate: v.delegate };
    }
    case 'track': {
      const t0 = performance.now();
      try {
        return { points: vision ? await vision.track(m.frame, m.time) : null, ms: performance.now() - t0 };
      } finally {
        m.frame.close();
      }
    }
    case 'find':
      try {
        return { points: vision ? await vision.find(m.photo) : null };
      } finally {
        m.photo.close();
      }
    case 'prepare':
      try {
        return await developer.prepare(m.shots);
      } finally {
        for (const s of m.shots) s?.photo.close();
      }
    case 'style': {
      const t0 = performance.now();
      return { images: developer.style(m.style), ms: performance.now() - t0 };
    }
  }
}

// une demande à la fois : MediaPipe ne supporte pas deux inférences entrelacées
let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<Envelope>) => {
  const m = e.data;
  queue = queue.then(async () => {
    try {
      post({ id: m.id, ok: true, value: await handle(m) });
    } catch (err) {
      post({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
};

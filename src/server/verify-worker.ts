/** Fil séparé qui rejoue les parties : un calcul de plusieurs secondes ne doit jamais figer les salons. */
import { setPriority } from 'node:os';
import { parentPort } from 'node:worker_threads';
import { replay, type ReplayJob, type ReplayResult } from './replay';

const port = parentPort;
if (!port) throw new Error('verify-worker doit être lancé dans un worker_thread');

// Sous Linux, la priorité ne s'applique qu'à ce fil : vérifier un score passe après les salons
// et après les autres applications du serveur.
try {
  setPriority(10);
} catch {
  /* interdit par l'hébergement : on calcule à priorité normale */
}

port.on('message', (job: ReplayJob) => {
  replay(job).then(
    (result) => port.postMessage(result),
    (e: unknown) => {
      // une donnée hostile qui ferait échouer Rapier est une partie invalide, pas une panne
      console.error('[scores] rejeu impossible :', e instanceof Error ? e.message : e);
      port.postMessage({ ok: false, reason: 'invalid' } satisfies ReplayResult);
    },
  );
});

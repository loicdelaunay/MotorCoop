import { initPhysics } from '@shared/sim/sim';

/** Un worker chargé par URL reçoit sa propre politique de sécurité : on vérifie que le WebAssembly y passe. */
initPhysics().then(
  () => postMessage('Rapier chargé dans un worker'),
  (e: unknown) => postMessage(`échec : ${String(e)}`),
);

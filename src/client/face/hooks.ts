import type { ReadonlySignal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';

/** Lit un signal dans un composant, même si l'intégration automatique des signaux n'est pas chargée. */
export function useSignalValue<T>(s: ReadonlySignal<T>): T {
  const [v, set] = useState<T>(s.peek());
  useEffect(() => s.subscribe((n) => set(() => n)), [s]);
  return v;
}

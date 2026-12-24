/** Remplaçant du photomaton : une « photo » dessinée, sans webcam. */
import type { FaceSet } from '@shared/cosmetics';
const kept: (FaceSet | null)[] = [null, null];
export const loadFace = (s: 0 | 1) => kept[s];
export const saveFace = (s: 0 | 1, f: FaceSet | null) => void (kept[s] = f);
export function FaceBooth(p: { onDone(f: FaceSet): void; onCancel(): void }) {
  const url = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192"><ellipse cx="96" cy="96" rx="62" ry="84" fill="#d8a27c"/><circle cx="74" cy="80" r="7"/><circle cx="118" cy="80" r="7"/></svg>')}`;
  return (
    <div style={{ padding: '2rem', display: 'grid', gap: '1rem', justifyItems: 'start' }}>
      <button id="shoot" onClick={() => p.onDone({ neutral: url, effort: url, scream: url })}>photo</button>
      <button onClick={p.onCancel}>annuler</button>
    </div>
  );
}

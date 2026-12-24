/**
 * Démo de la cabine photo.
 *   face.html                 la cabine, comme dans le jeu ; le résultat s'affiche puis se recharge du stockage
 *   face.html?view=gallery    les trois expressions et les trois finitions en grand, sur des visages synthétiques
 *   face.html?lang=en         en anglais
 * Aucune photo de vraie personne : les visages viennent de face-synth.ts.
 */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { FaceSet } from '@shared/cosmetics';
import { setLang } from '../i18n';
import { FaceBooth, loadFace, saveFace } from '../face/index';
import { FaceEngine } from '../face/engine';
import { encodeFace } from '../face/faceset';
import { EXPRESSIONS } from '../face/protocol';
import { STYLES, type StyleId } from '../face/styles';
import { Helmeted } from '../face/helmet';
import { SYNTH_PEOPLE, renderFace, type SynthOptions } from './face-synth';

// styles et aplats du jeu s'ils sont là : la cabine doit aller avec eux, et marcher sans
import.meta.glob('../styles/{base,kit}.css', { eager: true });
const art = import.meta.glob<{ installPlates?: () => void }>('../ui/art/plates.ts');

const query = new URLSearchParams(location.search);
if (query.get('lang') === 'en') setLang('en');

function Demo() {
  const [open, setOpen] = useState(true);
  const [face, setFace] = useState<FaceSet | null>(loadFace(0));
  if (open)
    return (
      <div style="position:fixed;inset:0">
        <FaceBooth
          onDone={(f) => {
            saveFace(0, f);
            setFace(loadFace(0));
            setOpen(false);
          }}
          onCancel={() => setOpen(false)}
        />
      </div>
    );
  return (
    <main style="padding:2rem;display:grid;gap:1rem;justify-items:start">
      <h1>Visage enregistré (relu depuis le stockage)</h1>
      <div id="saved" style="display:flex;gap:1rem">
        {face ? EXPRESSIONS.map((e) => <img key={e} src={face[e]} width="192" height="192" alt={e} />) : 'aucun'}
      </div>
      {face && <p id="weights">{EXPRESSIONS.map((e) => `${e} : ${(face[e].length / 1000).toFixed(1)} k caractères, ${face[e].slice(5, 15)}`).join(' · ')}</p>}
      <button type="button" id="open" onClick={() => setOpen(true)}>
        Ouvrir la cabine
      </button>
      <button
        type="button"
        id="erase"
        onClick={() => {
          saveFace(0, null);
          setFace(loadFace(0));
        }}
      >
        Effacer le visage
      </button>
    </main>
  );
}

/** Chaque mannequin passe par la vraie chaîne : FaceLandmarker, détourage, expressions, finitions. */
function Gallery() {
  const [rows, setRows] = useState<{ name: string; sets: Partial<Record<StyleId, FaceSet>>; found: boolean; mask: string }[]>([]);
  useEffect(() => {
    const engine = new FaceEngine();
    const only = query.get('who')?.split(',');
    void (async () => {
      await engine.load(query.has('cpu'));
      for (const [name, o] of Object.entries(SYNTH_PEOPLE)) {
        if (only && !only.includes(name)) continue;
        const more: Partial<SynthOptions> = { roll: Number(query.get('roll') ?? 0), yaw: Number(query.get('yaw') ?? 0), gain: Number(query.get('gain') ?? 1) };
        const f = renderFace({ ...o, ...more });
        const photo = await createImageBitmap(new ImageData(f.data, f.width, f.height));
        const points = await engine.find(photo);
        const row = { name, sets: {} as Partial<Record<StyleId, FaceSet>>, found: points !== null, mask: '' };
        if (points) {
          row.mask = (await engine.prepare([{ photo, points }])).mask;
          for (const s of STYLES) {
            const [neutral, effort, scream] = (await engine.style(s)).map(encodeFace);
            row.sets[s] = { neutral, effort, scream };
          }
        }
        setRows((r) => [...r, row]);
      }
      document.documentElement.dataset.ready = '1';
      document.documentElement.dataset.blocked = String(engine.blocked);
    })();
    return () => engine.dispose();
  }, []);
  const size = Number(query.get('size') ?? 220);
  return (
    <main style="position:fixed;inset:0;overflow:auto;padding:1rem;display:grid;gap:1rem;background:#2C3F48">
      {rows.map((r) => (
        <section key={r.name}>
          <h2>
            {r.name} : {r.found ? 'visage trouvé' : 'AUCUN VISAGE'} ({r.mask})
          </h2>
          {STYLES.map((s) => (
            <div key={s} style="display:flex;gap:.5rem;align-items:center">
              {EXPRESSIONS.map((e) => (
                <img key={e} src={r.sets[s]?.[e]} width={size} height={size} alt="" />
              ))}
              {EXPRESSIONS.map((e) => (
                <span key={e} style={{ display: 'block', width: `${size * 0.75}px` }}>
                  <Helmeted src={r.sets[s]?.[e] ?? null} />
                </span>
              ))}
            </div>
          ))}
        </section>
      ))}
    </main>
  );
}

/** pour vérifier que la caméra s'éteint quand le composant disparaît en plein direct */
Object.assign(window, { unmountDemo: () => render(null, document.getElementById('app')!) });
const start = () => render(query.get('view') === 'gallery' ? <Gallery /> : <Demo />, document.getElementById('app')!);
void Promise.all(Object.values(art).map((f) => f().then((m) => m.installPlates?.()))).then(start, start);

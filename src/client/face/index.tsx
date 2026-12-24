/**
 * La cabine photo : webcam ou fichier → visage du pilote en trois expressions.
 * Tout le calcul se fait dans le navigateur. La caméra ne s'allume qu'au clic et s'éteint dès la photo prise.
 * Le composant remplit son conteneur ; l'IA ne se télécharge qu'au premier geste du joueur.
 */
import type { FaceSet } from '@shared/cosmetics';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import './texts';
import './face.css';
import { Cabin } from './cabin';
import { cameraProblem, openCamera, stopStream, type Camera } from './camera';
import { Closed, FaceEngine } from './engine';
import { encodeFace } from './faceset';
import { manualFrom } from './geometry';
import { useSignalValue } from './hooks';
import { Live, Progress } from './live';
import { Manual, defaultManual } from './manual';
import { PhotoError, readPhoto } from './photo';
import type { ManualFace, Shot } from './protocol';
import { Review } from './review';
import { STYLES, type StyleId } from './styles';

export { saveFace, loadFace, cleanFaceSet } from './faceset';

type Step =
  | { is: 'intro' }
  | { is: 'live'; camera: Camera }
  | { is: 'busy'; label: string }
  | { is: 'manual'; photo: ImageBitmap; start: ManualFace; why: string }
  /** photo et points gardés pour recadrer ; from = d'où vient la photo, pour « Reprendre » */
  | { is: 'review'; photo: ImageBitmap; points: Float32Array | null; manual: ManualFace | null; single: boolean; note: string };

export function FaceBooth(props: { onDone(face: FaceSet): void; onCancel(): void }) {
  const engine = useRef<FaceEngine | null>(null);
  engine.current ??= new FaceEngine();
  const ai = engine.current;
  const root = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>({ is: 'intro' });
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sets, setSets] = useState<Partial<Record<StyleId, FaceSet>>>({});
  const [style, setStyle] = useState<StyleId>('paint');
  const progress = useSignalValue(ai.progress);
  const state = useSignalValue(ai.state);

  /** change à chaque action : une réponse arrivée trop tard est jetée */
  const turn = useRef(0);
  const camera = useRef<Camera | null>(null);
  /** photos à libérer quand on n'en a plus besoin */
  const held = useRef<ImageBitmap[]>([]);

  const closeCamera = () => {
    stopStream(camera.current?.stream);
    camera.current = null;
  };
  const release = (keep?: ImageBitmap) => {
    for (const b of held.current) if (b !== keep) b.close();
    held.current = keep ? [keep] : [];
  };
  useEffect(
    () => () => {
      turn.current++;
      closeCamera();
      release();
      ai.dispose();
    },
    [],
  );
  // quitter la page ou verrouiller le téléphone coupe la caméra ; on revient au début, sans surprise
  useEffect(() => {
    const hide = () => {
      if (document.hidden && camera.current) toIntro();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', closeCamera);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', closeCamera);
    };
  }, []);
  // à chaque étape, le focus va sur l'action principale : clavier et manette ne se perdent pas.
  // L'anneau ne se montre qu'à ceux qui s'en servent, pas après un clic de souris ou un appui du doigt.
  const pointer = useRef(document.documentElement.dataset.input !== 'keys' && document.documentElement.dataset.input !== 'pad');
  useEffect(() => {
    const byPointer = () => void (pointer.current = true);
    const byKeys = () => void (pointer.current = false);
    window.addEventListener('pointerdown', byPointer, true);
    window.addEventListener('keydown', byKeys, true);
    return () => {
      window.removeEventListener('pointerdown', byPointer, true);
      window.removeEventListener('keydown', byKeys, true);
    };
  }, []);
  useEffect(() => {
    const options: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, focusVisible: !pointer.current };
    root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus(options);
  }, [step.is]);

  const toIntro = (why = '') => {
    turn.current++;
    closeCamera();
    release();
    setSets({});
    setAsking(false);
    setProblem(why);
    setStep({ is: 'intro' });
  };

  // ── Caméra ──
  const startCamera = async (id?: string) => {
    const mine = ++turn.current;
    setProblem('');
    setAsking(true);
    // l'ancienne caméra doit être rendue avant d'en ouvrir une autre : certains téléphones n'en prêtent qu'une
    closeCamera();
    void ai.load();
    try {
      const cam = await openCamera(id, () => mine === turn.current && !document.hidden);
      if (!cam) {
        // onglet quitté pendant l'ouverture : même règle que caméra allumée, on revient au début
        if (mine === turn.current) toIntro();
        return;
      }
      camera.current = cam;
      cam.stream.getVideoTracks()[0]?.addEventListener('ended', () => camera.current === cam && toIntro(t('face.err.lost')));
      setAsking(false);
      setStep({ is: 'live', camera: cam });
    } catch (e) {
      if (mine === turn.current) toIntro(t(`face.err.${cameraProblem(e)}`));
    }
  };

  // ── Fichier ──
  const takeFile = async (file: File | null | undefined) => {
    if (!file) return;
    const mine = ++turn.current;
    closeCamera();
    setProblem('');
    setStep({ is: 'busy', label: 'face.busy.find' });
    void ai.load();
    try {
      const photo = await readPhoto(file);
      if (mine !== turn.current) photo.close();
      else await develop([photo]);
    } catch (e) {
      if (mine === turn.current) toIntro(t(`face.err.${e instanceof PhotoError ? e.problem : 'unreadable'}`));
    }
  };

  // ── Développement ──
  const develop = async (photos: ImageBitmap[]) => {
    const mine = ++turn.current;
    // la photo est prise : la caméra n'a plus rien à faire allumée
    closeCamera();
    release();
    held.current = photos;
    setSets({});
    setStep({ is: 'busy', label: 'face.busy.find' });
    const ready = await ai.settled();
    if (mine !== turn.current) return;
    const [w, h] = [photos[0].width, photos[0].height];
    const points: (Float32Array | null)[] = [];
    for (const p of photos) points.push(ready ? await ai.find(p).catch(() => null) : null);
    if (mine !== turn.current) return;
    if (!points[0]) {
      release(photos[0]);
      setStep({ is: 'manual', photo: photos[0], start: defaultManual(w, h), why: t(ready ? 'face.manual.noface' : 'face.manual.noai') });
      return;
    }
    const shot = (i: number): Shot | null => (points[i] ? { photo: photos[i], points: points[i] } : null);
    const partial = photos.length > 1 && points.includes(null);
    await print(shot(0)!, photos.length > 1 ? [shot(1), shot(2)] : [], partial ? t('face.partial') : '');
  };

  /** Calcule les images d'une photo placée, dans les trois finitions, celle choisie d'abord. */
  const print = async (main: Shot, grimaces: (Shot | null)[], note: string) => {
    const mine = ++turn.current;
    setStep({ is: 'busy', label: 'face.busy' });
    setSets({});
    try {
      await ai.prepare([main, grimaces[0] ?? null, grimaces[1] ?? null]);
      for (const s of [style, ...STYLES.filter((x) => x !== style)]) {
        const images = await ai.style(s);
        if (mine !== turn.current) return;
        const [neutral, effort, scream] = images.map(encodeFace);
        setSets((old) => ({ ...old, [s]: { neutral, effort, scream } }));
        // dès la première finition prête, on montre le résultat ; les autres arrivent dans la foulée
        if (s === style) setStep({ is: 'review', photo: main.photo, points: main.points ?? null, manual: main.manual ?? null, single: grimaces.length === 0, note });
      }
    } catch (e) {
      if (e instanceof Closed || mine !== turn.current) return;
      console.warn('[face] développement impossible', e);
      toIntro(t('face.err.develop'));
    }
  };

  const cancel = () => {
    toIntro();
    props.onCancel();
  };

  const body = () => {
    switch (step.is) {
      case 'live':
        return <Live engine={ai} camera={step.camera} onSwitch={(id) => void startCamera(id)} onShots={(p) => void develop(p)} onBack={() => toIntro()} />;
      case 'busy':
        return (
          <div class="fb-split">
            <Cabin open={false} />
            <div class="fb-panel">
              <h2>
                <span role="status">{t(step.label)}</span>
              </h2>
              {state === 'loading' ? <Progress value={progress} label={t('face.loading')} /> : <i class="fb-wait is-wide" />}
              <div class="fb-actions">
                <button type="button" class="fb-btn" data-back="" data-autofocus="" onClick={() => toIntro()}>
                  {t('face.back')}
                </button>
              </div>
            </div>
          </div>
        );
      case 'manual':
        return <Manual photo={step.photo} start={step.start} why={step.why} onDone={(manual) => void print({ photo: step.photo, manual }, [], '')} onBack={() => toIntro()} />;
      case 'review':
        return (
          <Review
            sets={sets}
            style={style}
            note={step.note}
            onStyle={setStyle}
            onKeep={(f) => {
              toIntro();
              props.onDone(f);
            }}
            onRetake={() => toIntro()}
            onAdjust={
              step.single
                ? () => {
                    turn.current++;
                    const start = step.manual ?? (step.points ? manualFrom(step.points) : defaultManual(step.photo.width, step.photo.height));
                    setStep({ is: 'manual', photo: step.photo, start, why: '' });
                  }
                : undefined
            }
          />
        );
      default:
        return (
          <div class="fb-split">
            <Cabin open={false} />
            <div class="fb-panel">
              <h2>{t('face.title')}</h2>
              <p>{t('face.intro')}</p>
              <p class="fb-privacy">
                <Lock />
                {t('face.privacy')}
              </p>
              {problem && (
                <p class="fb-note is-bad" role="alert">
                  {problem}
                </p>
              )}
              {asking && (
                <p class="fb-note" role="status">
                  {t('face.asking')}
                </p>
              )}
              <div class="fb-actions">
                <button type="button" class="fb-btn is-main" data-autofocus="" disabled={asking} onClick={() => void startCamera()}>
                  {t('face.camera')}
                </button>
                <button type="button" class="fb-btn" onClick={() => picker.current?.click()}>
                  {t('face.file')}
                </button>
                <button type="button" class="fb-link" data-back="" onClick={cancel}>
                  {t('face.cancel')}
                </button>
              </div>
              <p class="fb-soft fb-weight">{t('face.weight')}</p>
            </div>
          </div>
        );
    }
  };

  return (
    <div
      ref={root}
      class="fb"
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void takeFile(e.dataTransfer?.files[0]);
      }}
    >
      <div class="fb-inner">{body()}</div>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          // vider le champ permet de rechoisir le même fichier après une erreur
          void takeFile(f);
          e.currentTarget.value = '';
        }}
      />
      {dragging && <p class="fb-drop">{t('face.drop')}</p>}
    </div>
  );
}

function Lock() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 10V7.500a5 5 0 0 1 10 0V10h1.500v10.500h-13V10zm2.200 0h5.600V7.500a2.800 2.800 0 0 0-5.600 0z" fill="currentColor" fill-rule="evenodd" />
    </svg>
  );
}

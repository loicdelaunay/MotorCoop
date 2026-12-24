/** Aperçu en direct : miroir, consignes de cadrage, retardateur et prise de vue. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useSignalValue } from './hooks';
import { t } from '../i18n';
import { Steady, assessFraming, at, type Framing, type Light } from './geometry';
import { BROW_L_TOP, BROW_R_TOP, EYE_L, EYE_R, LIPS_OUTER_LOWER, LIPS_OUTER_UPPER, OVAL } from './topology';
import { luma, percentile } from './filters';
import { makeCanvas } from './develop';
import { EXPRESSIONS } from './protocol';
import { clack } from './sound';
import type { Camera } from './camera';
import type { FaceEngine } from './engine';
import { Cabin } from './cabin';

/** côté de l'image donnée au suivi : assez pour 478 points, assez petit pour tenir la cadence */
const TRACK = 384;

interface Crop {
  x: number;
  y: number;
  s: number;
}
/** Le carré affiché : le centre de l'image de la caméra. */
const cropOf = (v: HTMLVideoElement): Crop => {
  const s = Math.min(v.videoWidth, v.videoHeight);
  return { x: (v.videoWidth - s) / 2, y: (v.videoHeight - s) / 2, s };
};

export function Live(props: {
  engine: FaceEngine;
  camera: Camera;
  onSwitch(id: string): void;
  /** une photo, ou trois si le joueur joue ses grimaces ; la caméra doit être coupée par l'appelant */
  onShots(photos: ImageBitmap[]): void;
  onBack(): void;
}) {
  const { engine, camera } = props;
  const video = useRef<HTMLVideoElement>(null);
  const chalk = useRef<HTMLCanvasElement>(null);
  const ai = useSignalValue(engine.state);
  const progress = useSignalValue(engine.progress);
  const [framing, setFraming] = useState<Framing>('none');
  const [real, setReal] = useState(false);
  /** pose en cours et secondes restantes ; null = on n'a pas lancé le retardateur */
  const [shoot, setShoot] = useState<{ pose: number; left: number } | null>(null);
  const [flash, setFlash] = useState(0);

  useEffect(() => {
    const v = video.current!;
    v.srcObject = camera.stream;
    void v.play().catch(() => undefined);
    return () => {
      v.srcObject = null;
    };
  }, [camera]);

  // ── Suivi en direct ──
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const steady = new Steady<Framing>('none', 280);
    const { canvas: tiny, g } = makeCanvas(48, 48);
    const light = (v: HTMLVideoElement, c: Crop): Light => {
      g.drawImage(v, c.x, c.y, c.s, c.s, 0, 0, tiny.width, tiny.height);
      const d = g.getImageData(0, 0, 48, 48).data;
      const all: number[] = [];
      const mid: number[] = [];
      for (let i = 0; i < d.length; i += 4) {
        const l = luma(d, i) / 255;
        all.push(l);
        const [x, y] = [(i / 4) % 48, Math.floor(i / 192)];
        if (x > 14 && x < 34 && y > 10 && y < 38) mid.push(l);
      }
      return { frame: percentile(all, 0.95), face: percentile(mid, 0.9) };
    };
    const tick = async () => {
      const v = video.current;
      if (!alive || !v) return;
      const t0 = performance.now();
      if (v.readyState >= 2 && v.videoWidth > 0 && !document.hidden) {
        const c = cropOf(v);
        let points: Float32Array | null = null;
        if (engine.state.peek() === 'ready') {
          try {
            const frame = await createImageBitmap(v, c.x, c.y, c.s, c.s, { resizeWidth: TRACK, resizeHeight: TRACK });
            points = await engine.track(frame, performance.now());
          } catch {
            // une image perdue pendant un changement de caméra : la suivante fera l'affaire
          }
          if (!alive) return;
          setFraming(steady.push(assessFraming(points, TRACK, TRACK, light(v, c)), performance.now()));
          drawChalk(chalk.current, points, steady.value === 'ok');
        }
      }
      if (alive) timer = window.setTimeout(() => void tick(), Math.max(8, 55 - (performance.now() - t0)));
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [camera, engine]);

  // ── Retardateur et prises de vue ──
  const shots = useRef<ImageBitmap[]>([]);
  useEffect(
    () => () => {
      for (const s of shots.current) s.close();
      shots.current = [];
    },
    [],
  );
  useEffect(() => {
    if (!shoot) return;
    let alive = true;
    if (shoot.left > 0) {
      clack('tick');
      const id = window.setTimeout(() => setShoot({ ...shoot, left: shoot.left - 1 }), 1000);
      return () => clearTimeout(id);
    }
    const v = video.current!;
    const c = cropOf(v);
    clack('shutter');
    setFlash((n) => n + 1);
    void createImageBitmap(v, c.x, c.y, c.s, c.s).then(
      (photo) => {
        if (!alive) {
          photo.close();
          return;
        }
        shots.current.push(photo);
        if (real && shots.current.length < 3) setShoot({ pose: shoot.pose + 1, left: 3 });
        else {
          const done = shots.current;
          shots.current = [];
          props.onShots(done);
        }
      },
      () => alive && setShoot(null),
    );
    return () => {
      alive = false;
    };
  }, [shoot]);

  const stop = () => {
    for (const s of shots.current) s.close();
    shots.current = [];
    setShoot(null);
  };
  useEffect(() => {
    if (!shoot) return;
    // Échap arrête d'abord le retardateur, et ne ferme la cabine qu'au second appui
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      stop();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [shoot !== null]);

  const pose = shoot && real ? EXPRESSIONS[shoot.pose] : 'neutral';
  const tip = shoot ? t(`face.pose.${pose}`) : ai === 'ready' ? t(`face.frame.${framing}`) : t(ai === 'loading' ? 'face.frame.wait' : 'face.frame.none');
  const good = ai === 'ready' && framing === 'ok';

  return (
    <div class="fb-split">
      <Cabin open bulbs={shoot ? 3 - shoot.left : 0}>
        <video ref={video} class={`fb-video${camera.mirror ? ' is-mirror' : ''}`} muted playsInline aria-label={t('face.preview')} />
        <canvas ref={chalk} class={`fb-chalk${camera.mirror ? ' is-mirror' : ''}`} width={512} height={512} aria-hidden="true" />
        <svg class={`fb-guide${good || shoot ? ' is-good' : ''}`} viewBox="0 0 100 100" aria-hidden="true">
          <path class="fb-guide-dim" fill-rule="evenodd" d="M0 0H100V100H0zM50 13C31 13 24 28 24.500 45 25 66 37 84 50 84S75 66 75.500 45C76 28 69 13 50 13z" />
          <path class="fb-guide-line" d="M50 13C31 13 24 28 24.500 45 25 66 37 84 50 84S75 66 75.500 45C76 28 69 13 50 13z" />
        </svg>
        {shoot && shoot.left > 0 && (
          <span key={`${shoot.pose}-${shoot.left}`} class="fb-count" role="timer" aria-label={t('face.count', { n: shoot.left })}>
            {shoot.left}
          </span>
        )}
        {flash > 0 && <span key={flash} class="fb-flash" />}
        <p class={`fb-tip${good || shoot ? ' is-good' : ''}`} role="status">
          {shoot && real && <b>{t('face.pose.step', { n: shoot.pose + 1 })}</b>}
          {tip}
        </p>
      </Cabin>

      <div class="fb-panel">
        <h2>{t('face.title')}</h2>
        {ai === 'loading' && <Progress value={progress} label={t('face.loading')} />}
        {ai === 'failed' && <p class="fb-note">{t('face.noai')}</p>}
        <label class="fb-check">
          <input type="checkbox" checked={real} disabled={shoot !== null || ai !== 'ready'} onChange={(e) => setReal(e.currentTarget.checked)} />
          <span>
            <b>{t('face.real')}</b>
            <small>{t('face.real.help')}</small>
          </span>
        </label>
        {camera.devices.length > 1 && (
          <label class="fb-field">
            <span>{t('face.which')}</span>
            <select value={camera.deviceId} disabled={shoot !== null} onChange={(e) => props.onSwitch(e.currentTarget.value)}>
              {camera.devices.map((d, i) => (
                <option key={d.id} value={d.id}>
                  {d.label || t('face.camera.n', { n: i + 1 })}
                </option>
              ))}
            </select>
          </label>
        )}
        <div class="fb-actions">
          {shoot ? (
            <button type="button" class="fb-btn is-main" data-autofocus="" onClick={stop}>
              {t('face.stop')}
            </button>
          ) : (
            <button type="button" class="fb-btn is-main" data-autofocus="" onClick={() => setShoot({ pose: 0, left: 3 })}>
              {t(real ? 'face.shoot3' : 'face.shoot')}
            </button>
          )}
          <button type="button" class="fb-btn" data-back="" onClick={props.onBack}>
            {t('face.back')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  const n = Math.round(value * 100);
  return (
    <div class="fb-progress">
      <p>
        <span>{label}</span>
        <b>{t('face.percent', { n })}</b>
      </p>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={n}>
        <i style={{ transform: `scaleX(${Math.max(0.02, value)})` }} />
      </div>
    </div>
  );
}

/** Le visage repéré, tracé à la craie : la preuve en direct que la cabine te voit. */
function drawChalk(c: HTMLCanvasElement | null, pts: Float32Array | null, good: boolean): void {
  const g = c?.getContext('2d');
  if (!c || !g) return;
  g.clearRect(0, 0, c.width, c.height);
  if (!pts) return;
  const k = c.width / TRACK;
  g.strokeStyle = '#dce4e0';
  g.lineJoin = g.lineCap = 'round';
  g.globalAlpha = good ? 0.85 : 0.45;
  const line = (ids: readonly number[], closed: boolean, w: number) => {
    g.lineWidth = w;
    g.beginPath();
    ids.forEach((i, n) => {
      const [x, y] = at(pts, i);
      if (n) g.lineTo(x * k, y * k);
      else g.moveTo(x * k, y * k);
    });
    if (closed) g.closePath();
    g.stroke();
  };
  line(OVAL, true, 2);
  for (const ring of [EYE_R, EYE_L]) line(ring, true, 2);
  for (const brow of [BROW_R_TOP, BROW_L_TOP]) line(brow, false, 2.5);
  line([...LIPS_OUTER_UPPER, ...[...LIPS_OUTER_LOWER].reverse()], true, 2);
  g.globalAlpha = 1;
}

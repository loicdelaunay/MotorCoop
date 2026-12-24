/** Placement à la main : un ovale avec des repères pour les yeux et la bouche, au doigt, à la souris ou au clavier. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import { MANUAL, clamp } from './geometry';
import { EYE_Y } from './topology';
import type { ManualFace } from './protocol';
import { Cabin } from './cabin';

/** Repères dans l'ovale, en fraction du demi-axe vertical (0 = centre, 1 = menton). */
const EYE = (EYE_Y - MANUAL.cy) / MANUAL.ry;
const MOUTH = (0.713 - MANUAL.cy) / MANUAL.ry;
const NOSE = (0.6 - MANUAL.cy) / MANUAL.ry;
/** écart d'un œil au milieu, en fraction du demi-axe horizontal */
const EYE_X = 0.136 / MANUAL.rx;

/** Ovale de départ quand on ne sait rien : là où la cabine demande de se placer. */
export const defaultManual = (w: number, h: number): ManualFace => {
  const s = Math.min(w, h);
  return { cx: w / 2, cy: h / 2 + s * 0.02, rx: s * 0.215, ry: s * 0.215 * (MANUAL.ry / MANUAL.rx), angle: 0 };
};

export function Manual(props: { photo: ImageBitmap; start: ManualFace; why: string; onDone(m: ManualFace): void; onBack(): void }) {
  const { photo } = props;
  const [m, setM] = useState(props.start);
  const canvas = useRef<HTMLCanvasElement>(null);
  const area = useRef<SVGSVGElement>(null);
  const [w, h] = [photo.width, photo.height];
  const side = Math.max(w, h);
  const unit = Math.min(w, h);
  // la photo entière tient dans la fenêtre carrée
  const [ox, oy] = [(side - w) / 2, (side - h) / 2];

  useEffect(() => {
    const c = canvas.current!;
    const k = Math.min(1, 1200 / side);
    c.width = c.height = Math.round(side * k);
    c.getContext('2d')!.drawImage(photo, ox * k, oy * k, w * k, h * k);
  }, [photo]);

  const limit = (n: ManualFace): ManualFace => {
    const rx = clamp(n.rx, unit * 0.05, unit * 0.75);
    const ratio = clamp(n.ry / n.rx, 0.95, 1.7);
    return { cx: clamp(n.cx, 0, w), cy: clamp(n.cy, 0, h), rx, ry: rx * ratio, angle: Math.atan2(Math.sin(n.angle), Math.cos(n.angle)) };
  };
  const edit = (f: (m: ManualFace) => ManualFace) => setM((v) => limit(f(v)));
  const scale = (k: number) => edit((v) => ({ ...v, rx: v.rx * k, ry: v.ry * k }));

  // ── Souris et doigts : un doigt déplace, deux agrandissent et tournent, la poignée fait les deux ──
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const mode = useRef<'move' | 'handle'>('move');
  const local = (e: PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * side - ox, y: ((e.clientY - r.top) / r.height) * side - oy };
  };
  const down = (e: PointerEvent, kind: 'move' | 'handle') => {
    e.preventDefault();
    e.stopPropagation();
    if (fingers.current.size === 0) mode.current = kind;
    fingers.current.set(e.pointerId, local(e));
    area.current!.setPointerCapture(e.pointerId);
    area.current!.focus({ preventScroll: true });
  };
  const moveTo = (e: PointerEvent) => {
    const old = fingers.current.get(e.pointerId);
    if (!old) return;
    const p = local(e);
    fingers.current.set(e.pointerId, p);
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other || mode.current === 'handle')
      edit((v) => {
        const c = other ?? { x: v.cx, y: v.cy };
        const [a, b] = [Math.hypot(old.x - c.x, old.y - c.y), Math.hypot(p.x - c.x, p.y - c.y)];
        const k = a > 1 ? b / a : 1;
        const turn = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(old.y - c.y, old.x - c.x);
        const mid = other ? { x: (p.x - old.x) / 2, y: (p.y - old.y) / 2 } : { x: 0, y: 0 };
        return { cx: v.cx + mid.x, cy: v.cy + mid.y, rx: v.rx * k, ry: v.ry * k, angle: v.angle + turn };
      });
    else edit((v) => ({ ...v, cx: v.cx + p.x - old.x, cy: v.cy + p.y - old.y }));
  };
  const up = (e: PointerEvent) => void fingers.current.delete(e.pointerId);

  const key = (e: KeyboardEvent) => {
    const step = unit * (e.shiftKey ? 0.03 : 0.008);
    const moves: Record<string, () => void> = {
      ArrowLeft: () => edit((v) => ({ ...v, cx: v.cx - step })),
      ArrowRight: () => edit((v) => ({ ...v, cx: v.cx + step })),
      ArrowUp: () => edit((v) => ({ ...v, cy: v.cy - step })),
      ArrowDown: () => edit((v) => ({ ...v, cy: v.cy + step })),
      '+': () => scale(1.03),
      '=': () => scale(1.03),
      '-': () => scale(1 / 1.03),
      '[': () => edit((v) => ({ ...v, angle: v.angle - 0.03 })),
      ']': () => edit((v) => ({ ...v, angle: v.angle + 0.03 })),
    };
    const f = moves[e.key];
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    f();
  };

  const deg = (m.angle * 180) / Math.PI;
  const thin = side / 260;
  return (
    <div class="fb-split">
      <Cabin open>
        <canvas ref={canvas} class="fb-photo" aria-hidden="true" />
        <svg
          ref={area}
          class="fb-place"
          viewBox={`${-ox} ${-oy} ${side} ${side}`}
          // en minuscules : sur du SVG, « tabIndex » serait un attribut inconnu et l'ovale ne prendrait jamais le focus
          tabindex={0}
          role="application"
          data-nav=""
          aria-label={t('face.manual.area')}
          onPointerDown={(e) => down(e, 'move')}
          onPointerMove={moveTo}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
          onWheel={(e) => {
            e.preventDefault();
            scale(Math.exp(-e.deltaY * 0.0012));
          }}
        >
          <g transform={`translate(${m.cx} ${m.cy}) rotate(${deg})`} fill="none" stroke-linecap="round">
            {/* double trait, sombre puis clair : lisible sur toutes les photos */}
            {(['#101a20', '#dce4e0'] as const).map((c, i) => (
              <g key={c} stroke={c} stroke-width={thin * (i ? 1.6 : 3.8)}>
                <ellipse rx={m.rx} ry={m.ry} />
                {[-1, 1].map((s) => (
                  <ellipse key={s} cx={s * EYE_X * m.rx} cy={EYE * m.ry} rx={m.rx * 0.2} ry={m.ry * 0.075} />
                ))}
                <path d={`M${-m.rx * 0.05} ${NOSE * m.ry}q${m.rx * 0.05} ${m.ry * 0.03} ${m.rx * 0.1} 0`} />
                <path d={`M${-m.rx * 0.34} ${MOUTH * m.ry}q${m.rx * 0.34} ${m.ry * 0.07} ${m.rx * 0.68} 0`} />
              </g>
            ))}
            <g class="fb-handle" transform={`translate(${m.rx * 0.76} ${m.ry * 0.76})`} onPointerDown={(e) => down(e, 'handle')}>
              <title>{t('face.manual.handle')}</title>
              <circle r={side * 0.05} fill="transparent" />
              <circle r={side * 0.024} fill="#dce4e0" stroke="#101a20" stroke-width={thin * 1.4} />
              <path d={`M${-side * 0.009} ${side * 0.009}L${side * 0.009} ${-side * 0.009}M${side * 0.001} ${-side * 0.009}h${side * 0.008}v${side * 0.008}M${-side * 0.001} ${side * 0.009}h${-side * 0.008}v${-side * 0.008}`} transform="rotate(90)" stroke="#101a20" stroke-width={thin * 1.2} />
            </g>
          </g>
        </svg>
      </Cabin>
      <div class="fb-panel">
        <h2>{t('face.manual')}</h2>
        {props.why && <p class="fb-note">{props.why}</p>}
        <p class="fb-soft">{t('face.manual.help')}</p>
        <div class="fb-sliders">
          <Range label={t('face.manual.size')} min={0.05} max={0.75} value={m.rx / unit} onInput={(v) => edit((o) => ({ ...o, rx: v * unit, ry: (v * unit * o.ry) / o.rx }))} />
          <Range label={t('face.manual.width')} min={0.59} max={1.05} value={m.rx / m.ry} onInput={(v) => edit((o) => ({ ...o, rx: o.ry * v }))} />
          <Range label={t('face.manual.angle')} min={-1.2} max={1.2} value={m.angle} onInput={(v) => edit((o) => ({ ...o, angle: v }))} />
        </div>
        <div class="fb-actions">
          <button type="button" class="fb-btn is-main" data-autofocus="" onClick={() => props.onDone(m)}>
            {t('face.manual.ok')}
          </button>
          <button type="button" class="fb-btn" data-back="" onClick={props.onBack}>
            {t('face.back')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Range({ label, min, max, value, onInput }: { label: string; min: number; max: number; value: number; onInput(v: number): void }) {
  return (
    <label class="fb-range">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={(max - min) / 100}
        value={value}
        style={{ '--fill': `${clamp((value - min) / (max - min)) * 100}%` }}
        onInput={(e) => onInput(Number(e.currentTarget.value))}
      />
    </label>
  );
}

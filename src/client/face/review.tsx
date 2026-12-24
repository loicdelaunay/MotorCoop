/** La bande de photomaton : trois expressions sous le casque, et le choix de la finition. */
import { t } from '../i18n';
import type { FaceSet } from '@shared/cosmetics';
import { EXPRESSIONS } from './protocol';
import { STYLES, type StyleId } from './styles';
import { Helmeted } from './helmet';

export function Review(props: {
  /** images par finition ; une finition absente est encore en cours de calcul */
  sets: Partial<Record<StyleId, FaceSet>>;
  style: StyleId;
  note: string;
  onStyle(s: StyleId): void;
  onKeep(f: FaceSet): void;
  onRetake(): void;
  /** absent quand les trois photos sont de vraies grimaces */
  onAdjust?: () => void;
}) {
  const { sets, style } = props;
  const face = sets[style] ?? null;
  const step = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const next = STYLES[(STYLES.indexOf(style) + d + STYLES.length) % STYLES.length];
    props.onStyle(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-style=${next}]`)?.focus();
  };
  return (
    <div class="fb-review">
      <header>
        <h2>{t('face.review')}</h2>
        <p class="fb-soft">{t('face.review.help')}</p>
      </header>
      <div class="fb-strip">
        {EXPRESSIONS.map((e) => (
          <figure key={e}>
            <span class={`fb-shot is-${e}`}>
              <Helmeted src={face && face[e]} alt={t(`face.${e}`)} />
            </span>
            <figcaption>{t(`face.${e}`)}</figcaption>
          </figure>
        ))}
      </div>
      <div class="fb-choices">
        <div class="fb-styles" role="radiogroup" aria-label={t('face.style')} onKeyDown={step}>
          {STYLES.map((s) => (
            <button key={s} type="button" role="radio" data-style={s} aria-checked={s === style} tabIndex={s === style ? 0 : -1} onClick={() => props.onStyle(s)}>
              <span class="fb-thumb">{sets[s] ? <img src={sets[s].neutral} alt="" /> : <i class="fb-wait" />}</span>
              {t(`face.style.${s}`)}
            </button>
          ))}
        </div>
        <div class="fb-tiny">
          <span>{t('face.size')}</span>
          <span class="fb-tiny-row">
            {EXPRESSIONS.map((e) => (
              <Helmeted key={e} src={face && face[e]} />
            ))}
          </span>
        </div>
      </div>
      {props.note && <p class="fb-note">{props.note}</p>}
      <div class="fb-actions">
        <button type="button" class="fb-btn is-main" data-autofocus="" disabled={!face} onClick={() => face && props.onKeep(face)}>
          {t('face.keep')}
        </button>
        <button type="button" class="fb-btn" onClick={props.onRetake}>
          {t('face.retake')}
        </button>
        {props.onAdjust && (
          <button type="button" class="fb-link" onClick={props.onAdjust}>
            {t('face.adjust')}
          </button>
        )}
      </div>
    </div>
  );
}

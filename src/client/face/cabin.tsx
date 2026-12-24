/** Façade de la cabine : une tôle de conteneur, une fenêtre carrée, trois ampoules qui servent de retardateur. */
import type { ComponentChildren } from 'preact';
import { t } from '../i18n';

export function Cabin({ children, open, bulbs = 0 }: { children?: ComponentChildren; open: boolean; /** nombre d'ampoules allumées */ bulbs?: number }) {
  return (
    <div class="fb-cabin">
      <span class="fb-sign" aria-hidden="true">
        {t('face.sign')}
      </span>
      <span class="fb-bulbs" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <i key={i} class={i < bulbs ? 'on' : ''} />
        ))}
      </span>
      <div class="fb-window">
        {children}
        <span class={`fb-curtain${open ? ' is-open' : ''}`} aria-hidden="true" />
      </div>
    </div>
  );
}

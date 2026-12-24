import { t } from '../../i18n';
import { Backdrop } from '../Backdrop';
import { Bar, Screen, Scroll } from '../kit';

const ROWS = ['sim', 'draw', 'face', 'fonts', 'images', 'music'] as const;

export function Credits() {
  return (
    <Screen name="credits" label={t('credits.title')}>
      <Backdrop dim={0.72} />
      <Bar title={t('credits.title')} />
      <Scroll class="sheet-page plate">
        <p class="lead">{t('credits.made')}</p>
        <dl class="credits">
          {ROWS.map((r) => (
            <div key={r}>
              <dt class="stencil">{t(`credits.${r}`)}</dt>
              <dd>{t(`credits.${r}.v`)}</dd>
            </div>
          ))}
        </dl>
      </Scroll>
    </Screen>
  );
}

import { useState } from 'preact/hooks';
import { looks } from '../../store';
import { t } from '../../i18n';
import { Helmet, shade } from '../art/BikeArt';
import { Scene, useImage, useNoImage } from '../Backdrop';
import { Bike, useFaces } from '../Bike';
import { ContainerSign } from '../ContainerSign';
import { TitleArt } from '../TitleArt';
import { FullscreenButton } from '../fullscreen';
import { IconGear, IconHelp, IconLink, IconWrench } from '../icons';
import { Btn, Screen } from '../kit';
import { go } from '../nav';
import { chooseMode } from '../flow';

/** Casque fermé, visière noire. */
const Lid = ({ color }: { color: string }) => (
  <g>
    <path d="M-4 -9H15L16 8L-2 9Z" fill="#141b20" />
    <path d="M2 -5L14 -6L14 -3L3 -1Z" fill="#5c7078" />
    <Helmet kind="cross" color={color} trim={shade(color, -0.3)} />
  </g>
);
/** Qui joue, dans sa couleur : un ou deux casques, ou les maillons de l'équipe pour le jeu en ligne. */
const Riders = ({ who }: { who: 'solo' | 'local' | 'net' }) =>
  who === 'net' ? (
    <IconLink />
  ) : (
    <svg class="riders" viewBox={who === 'local' ? '-24 -27 92 46' : '-24 -27 53 46'} aria-hidden="true">
      <Lid color="#f2b91d" />
      {who === 'local' && (
        <g transform="translate(43 0) scale(-1 1)">
          <Lid color="#3fa7d6" />
        </g>
      )}
    </svg>
  );

export function Title() {
  const art = useImage('ui/title');
  const [broken, setBroken] = useState(false);
  // tant que le manifeste n'a pas répondu, on n'affiche ni l'un ni l'autre : pas de décor qui change sous les yeux
  const known = useNoImage('ui/title') || broken;
  const [a, b] = looks.value;
  const [fa, fb] = useFaces([a, b]);
  return (
    <Screen name="title" label="MotorCoop">
      <div class="stage" aria-hidden="true">
        {art && !broken ? (
          <TitleArt src={art} text="MOTO-COOP" onFail={() => setBroken(true)} />
        ) : (
          known && (
            <>
              <Scene horizon={0.63} tall={0.44} />
              <div class="faceoff">
                <Bike look={a} face={fa} />
                <Bike look={b} face={fb} flip />
              </div>
              <ContainerSign text="MOTO-COOP" color="#8f3423" ink="#e3e6de" seed={41} ratio={3.7} size={0.6} marks={['MCOU 407312 6   45G1']} />
            </>
          )
        )}
        <div class="title-shade" />
      </div>
      <h1 class="sr">MotorCoop</h1>
      <nav class="title-menu" aria-label="MotorCoop">
        <Btn paint="steel" class="mode" autofocus onClick={() => chooseMode('solo')}>
          <Riders who="solo" />
          <span>
            <b>{t('title.solo')}</b>
            <small>{t('title.solo.tip')}</small>
          </span>
        </Btn>
        <Btn paint="steel" class="mode" onClick={() => chooseMode('local')}>
          <Riders who="local" />
          <span>
            <b>{t('title.local')}</b>
            <small>{t('title.local.tip')}</small>
          </span>
        </Btn>
        <Btn paint="duo" class="mode" onClick={() => chooseMode('net')}>
          <Riders who="net" />
          <span>
            <b>{t('title.net')}</b>
            <small>{t('title.net.tip')}</small>
          </span>
        </Btn>
        <div class="title-links">
          <button type="button" class="link" onClick={() => go('garage')}>
            <IconWrench />
            {t('title.garage')}
          </button>
          <button type="button" class="link" onClick={() => go('settings')}>
            <IconGear />
            {t('title.settings')}
          </button>
          <button type="button" class="link" onClick={() => go('help')}>
            <IconHelp />
            {t('title.help')}
          </button>
        </div>
      </nav>
      <div class="title-foot">
        <button type="button" class="link quiet" onClick={() => go('credits')}>
          {t('title.credits')}
        </button>
        <FullscreenButton />
      </div>
    </Screen>
  );
}

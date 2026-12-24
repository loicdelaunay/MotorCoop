import './styles/base.css';
import './styles/kit.css';
import './styles/title.css';
import './styles/lobby.css';
import './styles/map.css';
import './styles/garage.css';
import './styles/results.css';
import './styles/pages.css';
import './ui/texts';
import { render } from 'preact';
import { lang, setLang } from './i18n';
import { App } from './ui/App';
import { installPlates } from './ui/art/plates';
import { chooseMode, installFlow } from './ui/flow';
import { startMenuInput } from './ui/focus';
import { closers } from './ui/kit';
import { audio, loadGame } from './ui/modules';
import { back, route, startNav, type Route } from './ui/nav';
import { invitation } from './ui/roomflow';
import { garageTab } from './ui/screens/Garage';
import { helpTab } from './ui/screens/Help';
import { settingsTab } from './ui/screens/Settings';

const TABS: Partial<Record<Route, (step: -1 | 1) => void>> = { garage: garageTab, settings: settingsTab, help: helpTab };

setLang(lang.value);
installPlates();
startNav();
installFlow();
startMenuInput({
  active: () => route.value !== 'play',
  back: () => (closers.length ? closers[closers.length - 1]() : back()),
  tab: (step) => TABS[route.value]?.(step),
  sound: audio.ui,
});
render(<App />, document.getElementById('app')!);

// lien d'invitation : on passe directement au salon, le titre reste derrière pour le bouton Retour
if (invitation.code) chooseMode('net');

// Le titre est affiché : le reste peut arriver sans gêner personne.
audio.start();
const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 600));
idle(() => void loadGame().catch(() => undefined));

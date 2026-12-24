import type { ComponentType } from 'preact';
import { useEffect } from 'preact/hooks';
import { Toast } from './kit';
import { route, type Route } from './nav';
import { BoardScreen } from './screens/Board';
import { Campaign } from './screens/Campaign';
import { Credits } from './screens/Credits';
import { Garage } from './screens/Garage';
import { Help } from './screens/Help';
import { Lobby } from './screens/Lobby';
import { Play } from './screens/Play';
import { Results } from './screens/Results';
import { Settings } from './screens/Settings';
import { Title } from './screens/Title';

const SCREENS: Record<Route, ComponentType> = {
  title: Title,
  lobby: Lobby,
  map: Campaign,
  board: BoardScreen,
  garage: Garage,
  play: Play,
  results: Results,
  settings: Settings,
  help: Help,
  credits: Credits,
};

export function App() {
  const r = route.value;
  const Current = SCREENS[r];
  useEffect(() => {
    document.documentElement.dataset.route = r;
  }, [r]);
  return (
    <>
      <Current key={r} />
      <Toast />
    </>
  );
}

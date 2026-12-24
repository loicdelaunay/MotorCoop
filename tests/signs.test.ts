import { expect, it } from 'vitest';
import { setLang } from '../src/client/i18n';
import { signText, translated } from '../src/client/render/world/signs';
import { LEVELS } from '../src/shared/levels';

it('tout panneau d’un niveau a sa traduction : certains donnent une consigne', () => {
  const missing = LEVELS.flatMap((l) => l.decor.filter((d) => d.kind === 'sign' && d.text && !translated(d.text)).map((d) => `${l.id} : ${d.text}`));
  expect(missing).toEqual([]);
});
it('un panneau suit la langue du jeu', () => {
  Object.assign(globalThis, { document: { documentElement: {} } });
  setLang('en');
  expect(signText('Attends la grue')).toBe('WAIT FOR THE CRANE');
  setLang('fr');
  expect(signText('Attends la grue')).toBe('ATTENDS LA GRUE');
});

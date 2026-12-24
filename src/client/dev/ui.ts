/**
 * Démo des écrans avec des données factices : campagne complète même si des niveaux manquent encore,
 * progression, classement. Paramètres d'URL :
 *   ?p=0|some|all   progression      &lang=en      &scores=0|1|fail|live
 *   &easy=1         premier niveau ramené à une ligne droite : on va au bout en tenant l'accélérateur
 */
import { LEVELS } from '@shared/levels';
import type { ScoreList } from '@shared/api';
import type { LevelDef, LevelKind, WorldId } from '@shared/types';

const q = new URLSearchParams(location.search);
const NAMES: Record<WorldId, [string, string][]> = {
  docks: [['Premier quai', 'First quay'], ['Marée basse', 'Low tide'], ['Levage en duo', 'Tandem lift'], ['Le grand portique', 'The big gantry']],
  foundry: [['Coulée continue', 'Continuous casting'], ['Haut fourneau', 'Blast furnace'], ['À quatre mains', 'Four hands'], ['Point de fusion', 'Melting point']],
  skyline: [['Vingtième étage', 'Twentieth floor'], ['Poutre maîtresse', 'Main beam'], ['Contrepoids', 'Counterweight'], ['Dernier étage', 'Top floor']],
};
const KINDS: LevelKind[] = ['race', 'race', 'coop', 'mixed'];

/** Terrain plausible, tiré d'une suite fixe : seul le profil sur la carte s'en sert. */
function fake(world: WorldId, index: number): LevelDef {
  const pts: number[] = [-14, -14, -14, 0];
  let x = 10;
  let y = 0;
  let s = index * 37 + world.length * 11;
  const r = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  while (x < 150) {
    pts.push(x, y);
    x += 3 + r() * 9;
    y = Math.max(-3, Math.min(12, y + (r() - 0.45) * 5));
    if (r() < 0.2) {
      pts.push(x, y, x + 0.2, -14, x + 5, -14);
      x += 5.2;
    }
  }
  pts.push(x, y, x + 20, y, x + 20, -14);
  const kind = KINDS[index - 1];
  return {
    id: `${world}-${index}`,
    world,
    index,
    kind,
    name: { fr: NAMES[world][index - 1][0], en: NAMES[world][index - 1][1] },
    hint: { fr: 'L’un tient la plaque, l’autre passe. Puis on échange.', en: 'One holds the plate, the other rides through. Then swap.' },
    spawn: [0, 0],
    solids: [{ pts, skin: 'concrete' }],
    mechs: kind === 'race' ? [] : [{ id: 'a', kind: 'seesaw', x: 60, y: 6, len: 12 }, { id: 'b', kind: 'plate', x: 30, y: 3, w: 4, signal: 's' }],
    props: [],
    checkpoints: [],
    finish: { x: x + 10, y: 0, w: 4, h: 6 },
    killY: -12,
    kills: [],
    decor: [],
    medals: { gold: 32 + index * 5, silver: 40 + index * 6, bronze: 58 + index * 7 },
    bounds: { x0: -14, x1: x + 20, y0: -14, y1: 24 },
  };
}
if (q.get('fake') !== '0')
  for (const w of ['docks', 'foundry', 'skyline'] as const)
    for (let i = 1; i <= 4; i++)
      if (!LEVELS.some((l) => l.world === w && l.index === i)) LEVELS.push(fake(w, i));
const ORDER = ['docks', 'foundry', 'skyline'];
LEVELS.sort((a, b) => ORDER.indexOf(a.world) - ORDER.indexOf(b.world) || a.index - b.index);

if (q.get('easy')) {
  const l = LEVELS[0];
  l.solids = [{ pts: [-20, -8, -20, 0, 70, 0, 70, -8], skin: 'asphalt' }];
  Object.assign(l, { mechs: [], props: [], checkpoints: [], kills: [], decor: [], spawn: [0, 0], spawnB: undefined, finish: { x: 22, y: 0, w: 4, h: 6 }, killY: -10, medals: { gold: 30, silver: 40, bronze: 60 } });
}

const p = q.get('p');
if (p !== null) {
  const n = p === 'all' ? 12 : p === 'some' ? 6 : 0;
  const medals = ['gold', 'silver', 'bronze', 'silver', null, 'bronze'];
  localStorage.setItem('mc.progress', JSON.stringify(Object.fromEntries(LEVELS.slice(0, n).map((l, i) => [l.id, { best: 1800 + i * 377, medal: medals[i % 6], done: true }]))));
}
if (q.get('lang')) localStorage.setItem('mc.lang', q.get('lang')!);

const scores = q.get('scores') ?? '1';
if (scores !== 'live') {
  const real = window.fetch.bind(window);
  const names = ['Margot', 'Sacha', 'Bastien', 'Inès', 'Tom', 'Yasmine', 'Le Grand Raoul', 'Zoé', 'Marius', 'Jeanne', 'Paul', 'Noé'];
  window.fetch = async (input, init) => {
    const url = String(input);
    if (!url.includes('/api/')) return real(input, init);
    await new Promise((r) => setTimeout(r, 250));
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (scores === 'fail') return json({ error: 'server' }, 500);
    if (url.includes('api/ghost')) return json({ id: 'x1', names: ['Margot'], bikes: ['puce'], tracks: ['AQA'], ticks: 1712 });
    if (init?.method === 'POST') return json({ id: 'me', rank: 4, ticks: 1900, faults: 1 });
    const duo = url.includes('mode=duo');
    const list: ScoreList = {
      level: '',
      hash: '',
      mode: duo ? 'duo' : 'solo',
      entries: scores === '0' ? [] : names.map((n, i) => ({ id: `x${i}`, names: duo ? [n, names[(i + 5) % 12]] : [n], bikes: duo ? ['mule', 'puce'] : [(['puce', 'mistral', 'mule'] as const)[i % 3]], ticks: 1712 + i * 61, faults: i % 4, at: '2026-12-01T10:00:00Z' })),
    };
    return json(list);
  };
}
void import('../main');

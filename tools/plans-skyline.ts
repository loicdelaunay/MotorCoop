import type { Goal } from './lib/solver';
import type { LevelDef, MechDef, WorldView } from '../src/shared/types';
import { mk } from '../src/shared/input';
import { skyline } from '../src/shared/levels/skyline';

/**
 * Plans de coopération du chantier. Chaque section est une fonction (a, b) : a est la moto de devant, b celle de
 * derrière. Les rôles dépendent de la place, jamais du numéro du joueur : on peut donc les échanger librement.
 */

/** But du plan ; stopAt et idle servent au pilote moyen de tools/dev/human-skyline.ts. */
export interface Step extends Goal {
  /** endroit où s'arrêter */
  stopAt?: number;
  /** rester sur les freins */
  idle?: boolean;
}
type Section = (a: number, b: number) => Step[];

const HOLD = mk(0, 0, 0.4);
const GAS = mk(1, 0.6);
const J = (p: number) => `J${p + 1}`;
const levels = skyline();

/** Accès aux mécanismes par identifiant, pour que les plans suivent les retouches du niveau. */
export function find(id: string) {
  const l: LevelDef = levels.find((x) => x.id === id)!;
  const idx = (m: string) => {
    const k = l.mechs.findIndex((d) => d.id === m);
    if (k < 0) throw new Error(`mécanisme inconnu : ${m}`);
    return k;
  };
  const xOf = (m: string): number => {
    const d: MechDef = l.mechs[idx(m)];
    if (d.kind === 'mover') return d.path[0][0];
    if (d.kind === 'balance') return d.a[0];
    if (d.kind === 'bridge') return d.from[0];
    return d.x;
  };
  const cpX = (k: number) => l.checkpoints[k].x;
  const cpY = (k: number) => l.checkpoints[k].y;
  return { l, idx, xOf, cpX, cpY };
}

/** En selle, au sol et à peu près à plat : sans cette condition le bot « réussit » une phase en pleine chute. */
export const steady = (v: WorldView, k: number) => v.bikes[k].status === 'riding' && v.bikes[k].airTicks < 5 && Math.cos(v.bikes[k].chassis.a) > 0.9;

/** Se garer à x (à 1 m près), à l'arrêt ; ok remplace la condition de position ; free = x avant lequel on roule librement. */
export const park = (player: number, x: number, name: string, { free = -1e9, ok, ...o }: Partial<Step> & { ok?: (v: WorldView) => boolean; free?: number } = {}): Step => ({
  player,
  name: `${J(player)} ${name}`,
  settle: true,
  stopAt: x,
  // on récompense une approche freinable : sinon le faisceau ne garde que des motos lancées
  score: (v) => {
    const b = v.bikes[player];
    const d = Math.abs(b.chassis.x - x);
    if (b.chassis.x < free) return -d;
    return -d - 1.2 * Math.max(0, Math.abs(b.speed) - Math.sqrt(3.5 * d)) - Math.abs(Math.sin(b.chassis.a));
  },
  other: HOLD,
  maxTicks: 60 * 25,
  ...o,
  done: (v) => steady(v, player) && (ok ? ok(v) : Math.abs(v.bikes[player].chassis.x - x) < 1),
});
/** Attendre sur place qu'une condition soit remplie. */
export const wait = (player: number, x: number, ok: (v: WorldView) => boolean, name: string, o: Partial<Step> = {}): Step => ({
  player,
  name,
  idle: true,
  done: ok,
  score: (v) => -Math.abs(v.bikes[player].chassis.x - x) - Math.abs(v.bikes[player].speed),
  other: HOLD,
  maxTicks: 60 * 20,
  ...o,
});
/** S'arrêter la roue arrière entre les rouleaux de la dynamo d'abscisse x, et y rester. */
const onRollers = (player: number, x: number, name: string): Step =>
  park(player, x + 0.62, name, {
    ok: (v) => Math.abs(v.bikes[player].chassis.x - x - 0.62) < 0.25,
    // arriver à 3-4 m/s sur la cale : trop lent, la roue avant reste entre les rouleaux
    score: (v) => {
      const b = v.bikes[player];
      return -Math.abs(b.chassis.x - x - 0.62) - 1.2 * Math.max(0, Math.abs(b.speed) - 3.8) - Math.abs(Math.sin(b.chassis.a));
    },
  });
/** Celui de derrière pousse l'autre, qui pousse le bloc, jusqu'à la chute dans la fosse (sol à l'altitude y, bord à x). */
const push = (a: number, x: number, y: number): Step => ({
  player: a,
  name: `${J(a)} et ${J(1 - a)} poussent le bloc`,
  // on lâche les gaz dès que le bloc bascule, comme un joueur
  other: (v) => (v.props[0].x > x - 0.3 ? HOLD : mk(1, -0.3)),
  maxTicks: 60 * 40,
  score: (v) => v.props[0].x * 3 + v.bikes[a].chassis.x * 0.2 - 2 * Math.max(0, v.bikes[a].speed - 2.6) - Math.abs(Math.sin(v.bikes[a].chassis.a)),
  done: (v) => v.props[0].y < y - 0.4 && steady(v, a),
});
/** Les deux au checkpoint : le premier se range un peu plus loin pour laisser la place. */
const arrive = (first: number, x: number, y: number): Step[] => [
  // roue libre jusqu'à 8 m du checkpoint : les murs raides demandent tout l'élan
  park(first, x + 3.6, 'au checkpoint', { free: x - 8 }),
  park(1 - first, x + 0.4, 'au checkpoint', { free: x - 8, ok: (v) => v.bikes[1 - first].chassis.x > x - 1.1 && v.bikes[1 - first].chassis.y > y }),
];
/** Même chose quand le bloc est juste devant : les deux s'arrêtent dans la zone du checkpoint, l'un derrière l'autre. */
const arriveTight = (first: number, x: number, y: number): Step[] => [
  park(first, x + 2, 'devant le bloc', { free: x - 9, ok: (v) => v.bikes[first].chassis.x > x + 1.3 && v.bikes[first].chassis.y > y }),
  park(1 - first, x - 0.7, 'juste derrière', { free: x - 9, ok: (v) => v.bikes[1 - first].chassis.x > x - 1.1 && v.bikes[1 - first].chassis.y > y }),
];
const finish = (player: number, name: string): Step => ({ player, name: `${J(player)} ${name}`, done: (v) => v.bikes[player].status === 'finished', other: HOLD, maxTicks: 60 * 40 });

// ───────────────────────── skyline-3 ─────────────────────────
function shaftSections(): Section[] {
  const { idx, xOf, cpX, cpY } = find('skyline-3');
  const nac = idx('nacelles');
  const beam = idx('poutre');
  const lift = idx('monte-charge');
  const elev = idx('ascenseur');
  const see = idx('bascule');
  const pont2 = idx('pont-2');
  return [
    // 1. b fait contrepoids, a traverse puis appelle la poutre pour b
    (a, b) => [
      park(a, xOf('nacelles') + 9, 'au bord de la fosse'),
      park(b, xOf('nacelles'), 'sur la nacelle'),
      wait(a, xOf('nacelles') + 9, (v) => v.mechs[nac].pose2!.y > -0.15, 'la nacelle remonte'),
      park(a, xOf('p-poutre'), 'traverse et se gare sur la plaque'),
      wait(b, xOf('nacelles'), (v) => v.mechs[beam].value > 0.97, 'la poutre descend'),
      park(b, xOf('poutre') + 5.8, 'traverse'),
      ...arrive(a, cpX(0), cpY(0)),
    ],
    // 2. b sert de lest au bout de la bascule, a monte et commande le monte-charge ; b ressort devant
    (a, b) => [
      park(a, xOf('bascule') - 2.2, 'avance sur la bascule'),
      park(b, xOf('bascule') - 9.2, 'en lest au bout'),
      park(a, xOf('p-monte-a') - 4.5, 'grimpe', {
        free: xOf('bascule') + 8,
        ok: (v) => v.bikes[a].chassis.x > xOf('p-monte-a') - 8.6 && v.bikes[a].chassis.x < xOf('p-monte-a') - 2.4 && v.bikes[a].chassis.y > cpY(0) + 3.6,
      }),
      park(b, xOf('bascule') + 2.5, 'fait basculer la poutre', { ok: (v) => v.mechs[see].pose.a < -0.15 }),
      park(b, xOf('monte-charge') - 8, 'descend sous la mezzanine'),
      park(b, xOf('monte-charge'), 'avance jusqu’au monte-charge'),
      park(a, xOf('p-monte-a'), 'sur la plaque du monte-charge'),
      wait(b, xOf('monte-charge'), (v) => v.mechs[lift].value > 0.99 && v.bikes[b].chassis.y > cpY(0) + 4, 'le monte-charge monte'),
      ...arrive(b, cpX(1), cpY(1)),
    ],
    // 3. b tient la dynamo, a monte ; puis a libère b et actionne le treuil
    (a, b) => [
      park(a, xOf('ascenseur'), 'dans l’ascenseur'),
      onRollers(b, xOf('dynamo'), 'sur les rouleaux'),
      wait(a, xOf('ascenseur'), (v) => v.mechs[elev].value > 0.99 && v.bikes[a].chassis.y > cpY(1) + 4.6, `la dynamo monte ${J(a)}`, { other: GAS }),
      park(a, xOf('p-libre'), 'libère la dynamo', { other: GAS }),
      wait(a, xOf('p-libre'), (v) => v.mechs[elev].value < 0.01, 'l’ascenseur redescend'),
      park(b, xOf('ascenseur') - 5, 'quitte la dynamo', { ok: (v) => v.bikes[b].chassis.x > xOf('dynamo') + 3 }),
      park(b, xOf('ascenseur'), 'dans l’ascenseur'),
      park(a, xOf('p-treuil'), 'sur la plaque du treuil'),
      wait(b, xOf('ascenseur'), (v) => v.mechs[elev].value > 0.99 && v.bikes[b].chassis.y > cpY(1) + 4.6, `le treuil monte ${J(b)}`),
      park(b, xOf('ascenseur') + 5, 'sort en haut'),
      ...arrive(a, cpX(2), cpY(2)),
    ],
    // 4. les deux sur la plaque, a file tenir la plaque d'en face
    (a, b) => [
      park(a, xOf('p-ponts') + 1.4, 'sur la plaque double'),
      park(b, xOf('p-ponts') - 1.4, 'sur la plaque double'),
      wait(a, xOf('p-ponts') + 1.4, (v) => v.mechs[pont2].value > 0.98, 'les ponts descendent'),
      park(a, xOf('p-ponts-b') + 0.6, 'traverse les ponts'),
      park(b, xOf('p-ponts-b') - 2.6, 'traverse les ponts'),
      ...arriveTight(a, cpX(3), cpY(3)),
    ],
    // 5. le bloc à deux
    (a) => [push(a, cpX(3) + 8.5, cpY(3)), ...arrive(a, cpX(4), cpY(4))],
    // 6. le toit, chacun pour soi
    (a, b) => [finish(a, 'arrive'), finish(b, 'arrive')],
  ];
}

// ───────────────────────── skyline-4 ─────────────────────────
function summitSections(): Section[] {
  const { idx, xOf, cpX, cpY } = find('skyline-4');
  const crane = idx('grue');
  const bridge = idx('pont');
  const lift = idx('monte-charge');
  const gate = idx('barriere');
  return [
    // 1. la grue : b envoie a, puis a fait venir b
    (a, b) => [
      park(a, xOf('grue'), 'sur la poutre'),
      park(b, xOf('p-grue-a'), 'sur sa plaque'),
      wait(a, xOf('grue') + 12, (v) => v.mechs[crane].value > 0.99, `la grue traverse avec ${J(a)}`),
      park(a, xOf('p-grue-b') - 4.2, 'débarque'),
      wait(b, xOf('p-grue-a') + 3, (v) => v.mechs[crane].value < 0.01, 'la grue revient', { idle: false, stopAt: xOf('p-grue-a') + 3 }),
      park(b, xOf('grue'), 'sur la poutre'),
      park(a, xOf('p-grue-b'), 'sur sa plaque'),
      wait(b, xOf('grue') + 12, (v) => v.mechs[crane].value > 0.99, `la grue traverse avec ${J(b)}`),
      park(b, xOf('p-grue-b') - 5.5, 'débarque'),
      ...arrive(a, cpX(0), cpY(0)),
    ],
    // 2. deux dynamos, un pont-levis
    (a, b) => [
      park(a, xOf('pont') - 3, 'devant le pont'),
      onRollers(b, xOf('dynamo-a'), 'sur sa dynamo'),
      wait(a, xOf('pont') - 3, (v) => v.mechs[bridge].value > 0.98, 'le pont s’abaisse', { other: GAS }),
      park(a, xOf('p-libre'), `passe et libère ${J(b)}`, { other: GAS }),
      park(b, xOf('pont') - 3, 'devant le pont'),
      onRollers(a, xOf('dynamo-b'), 'prend l’autre dynamo'),
      wait(b, xOf('pont') - 3, (v) => v.mechs[bridge].value > 0.98, `le pont s’abaisse pour ${J(b)}`, { other: GAS }),
      park(b, xOf('p-libre'), `passe et libère ${J(a)}`, { other: GAS }),
      ...arriveTight(a, cpX(1), cpY(1)),
    ],
    // 3. le bloc, puis le monte-charge à deux
    (a, b) => [
      push(a, cpX(1) + 8.5, cpY(1)),
      park(a, xOf('monte-charge') + 1.9, 'au fond du monte-charge'),
      park(b, xOf('monte-charge') - 1.4, 'le rejoint', { ok: (v) => v.signals.monte > 0 && v.bikes[b].chassis.x > xOf('monte-charge') - 2.5 }),
      wait(a, xOf('monte-charge') + 1.9, (v) => v.mechs[lift].value > 0.99, 'le monte-charge monte les deux'),
      park(a, xOf('monte-charge') + 11, 'sort en haut'),
      park(b, xOf('monte-charge') + 6.5, 'sort en haut'),
      ...arrive(a, cpX(2), cpY(2)),
    ],
    // 4. la barrière, puis le sprint chacun pour soi
    (a, b) => [
      wait(a, cpX(2) + 1.5, (v) => v.mechs[gate].value > 0.98, 'la barrière s’ouvre', { other: mk(0) }),
      finish(a, 'sprinte'),
      finish(b, 'sprinte'),
    ],
  ];
}

const shaft = shaftSections();
const summit = summitSections();
/** Sections isolées, J1 devant comme après une remise en place : pour le laboratoire et le pilote moyen. */
export const skylineSections: Record<string, Step[][]> = { 'skyline-3': shaft.map((f) => f(0, 1)), 'skyline-4': summit.map((f) => f(0, 1)) };
/** Mêmes sections avec J2 devant, pour vérifier que chaque joueur peut tenir chaque rôle. */
export const skylineSwapped: Record<string, Step[][]> = { 'skyline-3': shaft.map((f) => f(1, 0)), 'skyline-4': summit.map((f) => f(1, 0)) };
/** Niveaux entiers. Dans le puits, la bascule fait ressortir J2 devant : les rôles s'inversent pour la suite. */
export const skylinePlans: Record<string, Goal[]> = {
  'skyline-3': shaft.flatMap((f, k) => (k < 2 ? f(0, 1) : f(1, 0))),
  'skyline-4': summit.flatMap((f) => f(0, 1)),
};

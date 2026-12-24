/**
 * Démo de l'écran de jeu, sans menu ni serveur. Paramètres d'URL :
 *   mode=solo|local|net   kind=race|coop|mixed   level=foundry-2 (campagne)   bot=1 (les motos roulent seules)
 *   skip=600 (ticks simulés avant l'affichage)   ghost=1   engine=render,sound (vrais modules)
 *   net : rtt=30 relay=1 stall=1|away guest=1         lang=en        touch=1.2 (taille des boutons)
 */
import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { GhostData } from '@shared/api';
import { defaultLook, type PlayerLook } from '@shared/cosmetics';
import { decodeTrack, mk, NEUTRAL, type InputBits } from '@shared/input';
import { levelById } from '@shared/levels/index';
import { initPhysics } from '@shared/sim/sim';
import type { LevelKind, SimEvent } from '@shared/types';
import type { Engine } from '../game/engine';
import { GameView } from '../game/GameView';
import { liveInput } from '../game/input';
import { createLocalSession, type GameSession, type InputSource } from '../game/session';
import { setLang } from '../i18n';
import { settings } from '../store';
import { CanvasRenderer, silentAudio } from './game-canvas';
import { coopLevel, raceLevel } from './game-levels';
import tapesFile from './game-tapes.json';

const q = new URLSearchParams(location.search);
const mode = (q.get('mode') ?? 'solo') as 'solo' | 'local' | 'net';
const kind = (q.get('kind') ?? 'race') as LevelKind;
if (q.has('lang')) setLang(q.get('lang') as 'fr' | 'en');
if (q.has('touch')) settings.value = { ...settings.peek(), touchSize: Number(q.get('touch')) };

const level = q.has('level') ? (levelById(q.get('level')!) ?? raceLevel()) : kind === 'race' ? raceLevel() : coopLevel(kind);
const looks: PlayerLook[] = [{ ...defaultLook(0), name: 'Loïc' }];
if (mode !== 'solo') looks.push({ ...defaultLook(1), name: 'Amandine', bike: 'mule' });

const runs = tapesFile.runs as Record<string, { ticks: number; tracks: string[] }>;
const tapes = [decodeTrack(runs.mistral.tracks[0]), decodeTrack(runs.mule.tracks[0])];

/** Pilote automatique : pistes enregistrées pour la course, gaz prudents ailleurs. */
function bot(): InputSource {
  const t = [0, 0];
  return (p) => {
    const k = t[p]++;
    if (kind === 'race') return tapes[p][k] ?? NEUTRAL;
    const lag = p === 0 ? 0 : 150;
    return k > 180 + lag ? mk(0.6, 0.15) : NEUTRAL;
  };
}

function openSession(): GameSession {
  const input: InputSource = q.has('bot') ? bot() : liveInput;
  const s = createLocalSession({ level, looks, faces: looks.map(() => null), input });
  for (let k = Number(q.get('skip') ?? 0); k > 0; k--) s.update(1000 / 60);
  s.drainEvents();
  const drain = s.drainEvents.bind(s);
  s.drainEvents = () => [...drain(), ...demo.inject.splice(0)];
  if (mode !== 'net') return s;
  // Fausse partie réseau : la vraie simulation locale, avec un état de connexion choisi dans l'URL.
  const me = q.has('guest') ? 1 : 0;
  const net = { kind: q.has('relay') ? ('relay' as const) : ('p2p' as const), rttMs: Number(q.get('rtt') ?? 24), rollback: 2, stalled: q.has('stall') };
  return {
    level,
    looks,
    faces: s.faces,
    local: [me],
    net,
    waiting: q.get('stall') === 'away' ? { reason: 'away', left: 18 } : null,
    get prev() { return s.prev; },
    get cur() { return s.cur; },
    get alpha() { return s.alpha; },
    get over() { return s.over; },
    update: (dt) => (net.stalled ? undefined : s.update(dt)),
    drainEvents: () => s.drainEvents(),
    tracks: (): InputBits[][] => s.tracks(),
    results: () => s.results(),
    dispose: () => s.dispose(),
  };
}

const audio = silentAudio();
// import.meta.glob : la démo tourne même si ces modules n'existent pas encore
const renderers = import.meta.glob<{ GameRenderer: { create: Engine['createRenderer'] } }>('../render/index.ts');
const sounds = import.meta.glob<{ audio: Engine['audio'] }>('../audio/index.ts');
async function pickEngine(): Promise<Engine> {
  const real = q.get('engine')?.split(',') ?? [];
  const loadRender = real.includes('render') ? Object.values(renderers)[0] : undefined;
  const loadSound = real.includes('sound') ? Object.values(sounds)[0] : undefined;
  const r = await loadRender?.();
  return {
    createRenderer: r ? (h, o) => r.GameRenderer.create(h, o) : async (h) => new CanvasRenderer(h),
    audio: loadSound ? (await loadSound()).audio : audio,
  };
}

const ghost: GhostData | null = q.has('ghost') ? { id: 'demo', names: ['Bot'], bikes: ['puce'], tracks: runs.puce.tracks, ticks: runs.puce.ticks } : null;
/** `inject` : évènements ajoutés à la main pour regarder une annonce sans la provoquer en jeu. */
const demo = { inject: [] as SimEvent[], session: null as GameSession | null, done: [] as unknown[], quit: 0, restarts: 0, calls: audio.calls };
declare global {
  interface Window {
    demo: typeof demo;
  }
}
window.demo = demo;

function Demo({ engine }: { engine: Engine }) {
  const [session, setSession] = useState(openSession);
  const [gone, setGone] = useState(false);
  demo.session = session;
  if (gone) return <p style="color:#dce4e0;font:20px sans-serif;padding:2em">Partie quittée</p>;
  return (
    <GameView
      engine={engine}
      session={session}
      mode={mode}
      ghost={ghost}
      onQuit={() => {
        demo.quit++;
        setGone(true);
        session.dispose();
      }}
      onRestart={() => {
        demo.restarts++;
        session.dispose();
        setSession(openSession());
      }}
      onDone={(r) => demo.done.push({ results: r.results, lengths: r.tracks.map((t) => t.length) })}
    />
  );
}

await initPhysics();
render(<Demo engine={await pickEngine()} />, document.getElementById('app')!);

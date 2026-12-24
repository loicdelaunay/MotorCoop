import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import type { GhostData } from '@shared/api';
import { defaultLook, type PlayerLook } from '@shared/cosmetics';
import type { InputBits } from '@shared/input';
import type { PlayerResult } from '@shared/types';
import { t, tr } from '../i18n';
import { progress, settings } from '../store';
import { guardAudio, type Engine, type RendererLike } from './engine';
import { openGhost } from './ghost';
import { Hud } from './hud/Hud';
import { HudModel } from './hud/model';
import { wornMask } from './hud/paint';
import { teaches } from './hud/tips';
import { bindLiveInput, createInput, type GameInput } from './input';
import { PauseMenu } from './PauseMenu';
import { Runner, startQuality } from './runner';
import type { GameSession } from './session';
import './texts';
import './game.css';

export interface GameScreenProps {
  session: GameSession;
  mode: 'solo' | 'local' | 'net';
  ghost?: GhostData | null;
  /** abandon depuis le menu pause */
  onQuit(): void;
  /** recommencer le niveau (absent en réseau pour l'invité) */
  onRestart?: () => void;
  /** appelé une fois, ~1,5 s après la fin du niveau */
  onDone(r: { results: PlayerResult[]; tracks: InputBits[][] }): void;
}

/** Au-delà, l'image a sauté (onglet, mise en veille) : inutile de rattraper. */
const MAX_FRAME = 250;

/** Le fantôme porte la moto du chrono, et la tenue neutre d'un inconnu. */
const ghostLook = (g: GhostData): PlayerLook => ({ ...defaultLook(0), bike: g.bikes[0], name: g.names[0] ?? '', paint: 4, accent: 5, suit: 4, suitAccent: 5 });

function useMedia(query: string): boolean {
  const list = useMemo(() => matchMedia(query), [query]);
  const [on, set] = useState(list.matches);
  useEffect(() => {
    const f = () => set(list.matches);
    f();
    list.addEventListener('change', f);
    return () => list.removeEventListener('change', f);
  }, [list]);
  return on;
}

/** Écran de jeu, avec rendu et son injectés. `GameScreen` (index.tsx) lui donne les vrais. */
export function GameView(props: GameScreenProps & { engine: Engine }) {
  const { session, mode, engine } = props;
  const audio = useMemo(() => guardAudio(engine.audio), [engine]);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [renderer, setRenderer] = useState<RendererLike | null>(null);
  const [failed, setFailed] = useState(false);
  const [input, setInput] = useState<GameInput | null>(null);
  const [loaded, setLoaded] = useState<GameSession | null>(null);
  const [menu, setMenu] = useState(false);
  const net = mode === 'net';
  const portrait = useMedia('(orientation: portrait) and (pointer: coarse)');
  const calm = useMedia('(prefers-reduced-motion: reduce)') || !settings.value.shake;

  const worn = useMemo(wornMask, []);
  const latest = useRef(props);
  latest.current = props;
  const inputRef = useRef<GameInput | null>(null);
  /** ce que le rendu montre en ce moment */
  const stagedRef = useRef<{ renderer: RendererLike; session: GameSession } | null>(null);

  // ── rendu : une seule instance pour toute la durée de l'écran, même quand on recommence ──
  useEffect(() => {
    let gone = false;
    let made: RendererLike | null = null;
    engine
      .createRenderer(stage.current!, { quality: startQuality(settings.peek().quality) })
      .then((r) => {
        if (gone) return r.destroy();
        made = r;
        setRenderer(r);
      })
      .catch((e: unknown) => {
        console.warn('[jeu] rendu indisponible', e);
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      made?.destroy();
    };
  }, [engine]);

  // ── contexte graphique repris par le système (téléphone à court de mémoire) ──
  // Pixi le restaure et redessine tout seul ; en attendant l'écran est noir : seul, on met en pause. S'il ne revient
  // pas, on le dit. Ces évènements ne remontent pas l'arbre : il faut les prendre à la descente.
  useEffect(() => {
    const el = stage.current!;
    let timer = 0;
    const lost = () => {
      if (!net) setMenu(true);
      clearTimeout(timer);
      timer = window.setTimeout(() => setFailed(true), 5000);
    };
    const back = () => clearTimeout(timer);
    el.addEventListener('webglcontextlost', lost, true);
    el.addEventListener('webglcontextrestored', back, true);
    return () => {
      clearTimeout(timer);
      el.removeEventListener('webglcontextlost', lost, true);
      el.removeEventListener('webglcontextrestored', back, true);
    };
  }, [net]);

  // ── entrée ──
  const localKey = session.local.join();
  useLayoutEffect(() => {
    const i = createInput({ players: session.local, host: root.current! });
    const unbind = bindLiveInput(i.source);
    i.onMenu = () => setMenu(true);
    inputRef.current = i;
    setInput(i);
    return () => {
      unbind();
      i.dispose();
      inputRef.current = null;
    };
  }, [localKey]);

  // ── une partie : fantôme, HUD, boucle ──
  const ghost = useMemo(() => (net ? null : openGhost(session.level, props.ghost)), [session, props.ghost, net]);
  useEffect(() => () => ghost?.dispose(), [ghost]);
  const model = useMemo(
    () =>
      new HudModel(
        session.level,
        session.looks.map((l) => l.name),
        session.local,
        ghost,
        (p) => inputRef.current?.respawnHeld(p) ?? 0,
      ),
    [session, ghost],
  );
  const runner = useMemo(
    () => input && new Runner({ session, input, audio, model, ghost, onDone: (r) => latest.current.onDone(r) }),
    [session, input, audio, model, ghost],
  );

  useEffect(() => {
    if (!runner) return;
    let last = -1;
    const pump = (draw: boolean) => {
      const now = performance.now();
      const dt = last < 0 ? 0 : Math.min(MAX_FRAME, now - last);
      last = now;
      runner.step(dt, draw);
    };
    let raf = requestAnimationFrame(function loop() {
      raf = requestAnimationFrame(loop);
      pump(true);
    });
    let ticker: Worker | null = null;
    const onVisibility = () => {
      ticker?.terminate();
      ticker = null;
      if (document.hidden) {
        if (net) {
          ticker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
          ticker.onmessage = () => pump(false);
        } else setMenu(true);
      } else runner.settle();
    };
    // une autre fenêtre prend le clavier sans cacher le jeu (second écran, alerte du système) : la moto roulerait seule
    const onBlur = () => {
      if (!net && !session.over) setMenu(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(raf);
      ticker?.terminate();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [runner, net]);

  // ── chargement du niveau dans le rendu ──
  // useLayoutEffect : quand on recommence, l'écran de chargement n'a pas le temps d'apparaître
  useLayoutEffect(() => {
    if (!renderer || !runner) return;
    let gone = false;
    const { level, looks, faces, local } = session;
    const begin = () => {
      if (gone) return;
      stagedRef.current = { renderer, session };
      runner.renderer = renderer;
      runner.setQuality(settings.peek().quality);
      audio.startLevel(level, looks, local);
      audio.music(level.kind === 'coop' ? 'coop' : level.world);
      setLoaded(session);
      // l'onglet a pu être caché pendant le chargement : on ne lance pas la course sans le joueur
      if (document.hidden && !net) setMenu(true);
    };
    const old = stagedRef.current;
    const again = old?.renderer === renderer && old.session.level === level && JSON.stringify(old.session.looks) === JSON.stringify(looks);
    // Recommencer doit être instantané : le décor est déjà là, seule la caméra repart du départ
    // (la détacher puis la rattacher la replace d'un coup).
    if (again) renderer.setView({ follow: [], split: 'never' });
    renderer.setView({ follow: local, split: local.length > 1 ? 'auto' : 'never', local });
    renderer.setGhost(ghost && props.ghost ? ghostLook(props.ghost) : null);
    if (again) {
      faces.forEach((f, i) => f !== old.session.faces[i] && renderer.setFace(i, f));
      begin();
    } else
      renderer.setLevel(level, looks, faces).then(begin, (e: unknown) => {
        console.warn('[jeu] niveau impossible à afficher', e);
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      runner.renderer = null;
      audio.stopLevel();
    };
  }, [renderer, runner]);
  // La simulation occupe de la mémoire WebAssembly que le ramasse-miettes ne voit pas. En réseau, elle
  // appartient au salon ; ici, dispose() garde les résultats et les pistes lisibles.
  useEffect(() => () => void (net || session.dispose()), [session, net]);

  // ── taille, réglages, déverrouillage du son ──
  useEffect(() => {
    if (!renderer || !runner) return;
    const ro = new ResizeObserver(() => {
      renderer.resize();
      runner.settle();
    });
    ro.observe(stage.current!);
    return () => ro.disconnect();
  }, [renderer, runner]);
  useEffect(() => {
    let q = settings.peek().quality;
    return effect(() => {
      const s = settings.value;
      audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx });
      if (s.quality !== q) runner?.setQuality((q = s.quality));
    });
  }, [audio, runner]);
  useEffect(() => {
    // les navigateurs n'autorisent le son qu'après un geste ; sans effet s'il est déjà ouvert
    const unlock = () => void audio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [audio]);

  // ── pause ──
  const ready = loaded === session;
  useEffect(() => setMenu(false), [session]);
  useEffect(() => {
    // tourner le téléphone en pleine course met en pause ; pendant le compte à rebours, on attend juste
    if (portrait && !net && ready && session.cur.countdown === 0) setMenu(true);
  }, [portrait]);
  const held = menu || portrait || failed;
  useLayoutEffect(() => {
    input?.suspend(held);
    if (!runner) return;
    runner.paused = held;
    if (!held) runner.settle();
  }, [held, input, runner]);
  useEffect(() => {
    // en réseau la partie s'entend encore derrière le menu ; seul, moteurs et bruitages se taisent
    if (!held || net) return;
    audio.suspend();
    return () => audio.resume();
  }, [held, net, audio]);

  const mate = session.looks[1 - session.local[0]]?.name ?? '';
  // figé au départ : la fin d'un niveau ne doit pas changer l'écran sous les yeux
  const teach = useMemo(() => teaches(session.level, progress.peek()), [session]);
  return (
    <div
      ref={root}
      class={`mg-game${calm ? ' mg-calm' : ''}${input?.devices.value.touch ? ' mg-has-touch' : ''}${menu ? ' mg-is-paused' : ''}${model.help.value ? ' mg-early' : ''}`}
      style={{ '--mg-worn': worn }}
    >
      <div class="mg-stage" ref={stage} />
      {/* monté avec le niveau, pas avant : ses animations (le grand « 3 ») se joueraient sous l'écran de chargement */}
      {input && runner && ready && (
        <Hud key={runner} model={model} looks={session.looks} devices={input.devices.value} net={runner.net.value} mate={mate} teach={teach} />
      )}
      {!menu && !failed && (
        <button type="button" class="mg-pause-btn" aria-label={t(net ? 'hud.menu' : 'hud.pause.open')} onClick={() => setMenu(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
          </svg>
        </button>
      )}
      {!ready && !failed && (
        <div class="mg-loading" role="status">
          <h2>{tr(session.level.name)}</h2>
          <p>{t('hud.loading')}</p>
        </div>
      )}
      {menu && !failed && !portrait && (
        <PauseMenu
          level={session.level}
          net={net}
          audio={audio}
          devices={input?.devices.value ?? { players: [], touch: false }}
          onResume={() => setMenu(false)}
          onRestart={props.onRestart}
          onQuit={props.onQuit}
          onSwap={session.local.length > 1 ? () => input?.swap() : undefined}
        />
      )}
      {failed && (
        <div class="mg-cover" role="alert">
          <h1>{t('hud.error')}</h1>
          <p>{t('hud.errorTip')}</p>
          <button type="button" class="mg-btn" onClick={props.onQuit}>
            {t('hud.quit')}
          </button>
        </div>
      )}
      {portrait && !failed && <Rotate />}
    </div>
  );
}

/** Le jeu se tient à l'horizontale. Sur Android, un geste suffit : plein écran et orientation bloquée. */
function Rotate() {
  const can = document.fullscreenEnabled === true;
  const go = async () => {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape');
    } catch {
      // iPhone ou refus : il reste la rotation à la main, déjà demandée à l'écran
    }
  };
  return (
    <div class="mg-cover mg-rotate" role="alert">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <rect x="38" y="16" width="44" height="80" rx="6" />
        <path d="M54 24h12" />
      </svg>
      <h1>{t('hud.rotate')}</h1>
      <p>{t('hud.rotateTip')}</p>
      {can && (
        <button type="button" class="mg-btn" onClick={go}>
          {t('hud.fullscreen')}
        </button>
      )}
    </div>
  );
}

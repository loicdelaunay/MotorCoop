import type { PlayerLook } from '@shared/cosmetics';
import { EMOTES } from '@shared/input';
import type { LevelDef, SimEvent, WorldView } from '@shared/types';
import { lang } from '../i18n';
import { Bank } from './bank';
import { Ear } from './ear';
import { EngineVoice } from './engine-voice';
import { AmbienceLayer, BikeLayer, GROUND, MechLayer, mechLoops, PropLayer } from './layers';
import { Mixer } from './mixer';
import { Music, type JingleId, type TrackId } from './music';
import type { AssetKey } from './render-asset';
import { SHOTS, type ShotId } from './shots';

export type UiSound = 'move' | 'select' | 'back' | 'error' | 'unlock' | 'medal' | 'shutter';

/** Tout ce qui n'existe que pendant un niveau. */
interface Stage {
  level: LevelDef;
  looks: PlayerLook[];
  local: number[];
  ear: Ear;
  engines: EngineVoice[];
  bikes: BikeLayer[];
  mechs: MechLayer;
  props: PropLayer;
  ambience: AmbienceLayer;
  tick: number;
  /** vitesse d'enfoncement vers le sol (m/s) pendant le dernier vol de chaque moto */
  fall: number[];
  last: Map<string, number>;
  crowd: number;
}

/** Bruitages communs à tous les niveaux. */
const ESSENTIAL: ShotId[] = ['count', 'go', 'land.soft', 'land.hard', 'shift', 'crash', 'respawn', 'cp.0', 'cp.1', 'cp.team', 'oof', 'bump', 'flip', 'finish'];

/** Un même événement peut revenir plusieurs fois (rebonds, retour arrière du réseau) : délai minimal en secondes. */
const COOLDOWN: Partial<Record<SimEvent['type'], number>> = {
  land: 0.09, crash: 0.7, respawn: 0.3, checkpoint: 0.5, flip: 0.3, plateOn: 0.12, plateOff: 0.12, moveStart: 0.5, moveStop: 0.5,
  impact: 0.08, bump: 0.18, emote: 0.4, reset: 1, count: 0.5, go: 2, finish: 2, over: 2,
};

/**
 * Le moteur audio, lié à un contexte. Il ne sait pas s'il joue en direct ou dans un OfflineAudioContext :
 * c'est ce qui permet de rendre une partie entière dans un fichier pour la contrôler.
 */
export class AudioCore {
  readonly bank: Bank;
  readonly mix: Mixer;
  readonly music: Music;
  /** résolu quand le worklet est chargé (ou définitivement absent) */
  readonly ready: Promise<void>;
  /** null = chargement en cours */
  private worklet: boolean | null = null;
  private stage: Stage | null = null;
  private wanted: { level: LevelDef; looks: PlayerLook[]; local: number[] } | null = null;
  private revSrc: AudioBufferSourceNode | null = null;

  constructor(readonly ctx: BaseAudioContext) {
    this.bank = new Bank(ctx);
    this.mix = new Mixer(ctx, this.bank);
    this.music = new Music(this.mix);
    this.ready = this.loadWorklet();
    // l'interface d'abord, puis ce que tout niveau utilise : le « 3, 2, 1 » tombe dès la première image
    void this.preload(['ui.move', 'ui.select', 'ui.back', 'ui.error', 'ui.unlock', 'ui.medal', 'ui.shutter', ...ESSENTIAL]);
  }

  private async loadWorklet(): Promise<void> {
    try {
      // absent hors contexte sécurisé : une partie en http:// sur le réseau local utilisera les boucles
      await this.ctx.audioWorklet.addModule(new URL('./engine.worklet.js', import.meta.url));
      this.worklet = true;
    } catch {
      this.worklet = false;
    }
    const w = this.wanted;
    if (w) this.startLevel(w.level, w.looks, w.local);
  }

  private keys(ids: ShotId[]): AssetKey[] {
    return ids.flatMap((id) => Array.from({ length: SHOTS[id].variants }, (_, v) => `shot/${id}/${v}` as const));
  }
  preload(ids: ShotId[]): Promise<unknown> {
    return Promise.all(this.keys(ids).map((k) => this.bank.load(k)));
  }

  /** Prépare tout ce que ce niveau peut faire entendre, le plus urgent d'abord. */
  preloadLevel(level: LevelDef, looks: PlayerLook[]): Promise<unknown> {
    const shots = new Set<ShotId>(ESSENTIAL);
    const loops = new Set<AssetKey>(['loop/roll.stone', 'loop/wind', 'loop/skid.hard', 'loop/skid.loose', 'loop/scrape']);
    for (const s of level.solids) {
      if (s.ghost) continue;
      const g = GROUND[s.skin];
      loops.add(`loop/roll.${g}`);
      shots.add(`hit.${g}`);
    }
    for (const l of looks) shots.add(hornOf(l));
    for (const e of EMOTES) if (e !== 'none' && e !== 'horn') shots.add(`say.${e}.${lang.value}`);
    for (const m of level.mechs) {
      for (const id of mechLoops(m)) loops.add(`loop/${id}`);
      if (m.kind === 'plate') shots.add('plate.on').add('plate.off');
      else if (m.kind === 'mover' || m.kind === 'rotor') {
        loops.add('loop/roll.metal');
        shots.add('mech.start').add('mech.stop').add(`hit.${GROUND[m.skin]}`);
      } else if (m.kind === 'dyno') shots.add('plate.on');
      else if (m.kind === 'hazard') shots.add(m.look === 'steam' ? 'puff' : m.look === 'electric' ? 'zap' : 'ignite');
      else if (m.kind === 'bridge' || m.kind === 'seesaw') loops.add('loop/roll.wood');
    }
    for (const p of level.props) shots.add(p.kind === 'ball' ? 'prop.block' : `prop.${p.kind}`);
    if (level.kind !== 'race') shots.add('reset');
    for (const id of AmbienceLayer.loops(level)) loops.add(`loop/${id}`);
    const late = new Set<ShotId>(level.world === 'docks' ? ['gull', 'shiphorn', 'clank'] : level.world === 'foundry' ? ['forge', 'puff'] : ['clank']);
    if (level.weather === 'storm') late.add('thunder');
    late.add('crowd');
    return Promise.all([...this.keys(ESSENTIAL), ...loops, ...this.keys([...shots].slice(ESSENTIAL.length)), ...this.keys([...late])].map((k) => this.bank.load(k)));
  }

  startLevel(level: LevelDef, looks: PlayerLook[], local: number[]): void {
    this.stopLevel();
    this.wanted = { level, looks, local };
    this.mix.setRoom(level.world);
    this.mix.setGameLevel(1);
    this.music.setRest(1);
    void this.preloadLevel(level, looks);
    // tant qu'on ignore si le worklet existe, on ne sait pas quel moteur monter : loadWorklet() nous rappellera
    if (this.worklet === null) return;
    const { mix, worklet } = this;
    this.stage = {
      level,
      looks,
      local,
      ear: new Ear(),
      engines: looks.map((l, i) => new EngineVoice(mix, l, 11 + i * 17, worklet)),
      bikes: looks.map(() => new BikeLayer(mix)),
      mechs: new MechLayer(mix, level),
      props: new PropLayer(mix, level),
      ambience: new AmbienceLayer(mix, level),
      tick: -1,
      fall: looks.map(() => 0),
      last: new Map(),
      crowd: 0,
    };
  }

  stopLevel(): void {
    this.wanted = null;
    const s = this.stage;
    if (!s) return;
    this.stage = null;
    for (const e of s.engines) e.dispose();
    for (const b of s.bikes) b.dispose();
    s.mechs.dispose();
    s.props.dispose();
    s.ambience.dispose();
    this.mix.setRoom('menu');
  }

  get playing(): boolean {
    return this.stage !== null;
  }

  frame(cur: WorldView, dt: number): void {
    const s = this.stage;
    if (!s) return;
    // après un gel de l'onglet, dt peut valoir plusieurs secondes
    const real = Math.min(0.1, Math.max(0, dt));
    s.ear.update(cur, s.local);
    const ticks = cur.tick - s.tick;
    // resynchronisation réseau ou onglet gelé : -1 demande aux machines d'oublier leurs anciennes positions
    const simDt = s.tick < 0 || ticks < 0 || ticks > 20 ? -1 : ticks / 60;
    s.tick = cur.tick;
    cur.bikes.forEach((b, i) => {
      if (!s.engines[i]) return;
      // l'événement « land » ne mesure que le premier soixantième de seconde du choc, déjà amorti par la
      // suspension : on garde donc la vitesse d'arrivée, projetée sur l'axe vertical de la moto
      if (b.airTicks > 1) s.fall[i] = Math.max(0, b.vx * Math.sin(b.chassis.a) - b.vy * Math.cos(b.chassis.a));
      const local = s.local.includes(i);
      const at = s.ear.place(b.chassis.x, b.chassis.y, 10);
      s.engines[i].update(b, cur.countdown > 0, real, at, local);
      s.bikes[i].update(b, at, local, real);
    });
    s.mechs.update(cur, s.ear, simDt);
    s.props.update(cur, s.ear, simDt);
    s.ambience.update(real);
  }

  onEvents(events: SimEvent[], cur: WorldView): void {
    const s = this.stage;
    if (!s || events.length === 0) return;
    s.ear.update(cur, s.local);
    const now = this.ctx.currentTime;
    for (const e of events) {
      const key = `${e.type}:${e.player ?? ''}:${e.id ?? ''}`;
      const last = s.last.get(key);
      if (last !== undefined && now - last < (COOLDOWN[e.type] ?? 0)) continue;
      s.last.set(key, now);
      this.event(s, e, cur, now);
    }
  }

  private event(s: Stage, e: SimEvent, cur: WorldView, now: number): void {
    const { mix } = this;
    const mine = e.player !== undefined && s.local.includes(e.player);
    const at = s.ear.place(e.x, e.y, 10);
    // ce qui arrive au joueur local reste au premier plan
    const gain = mine ? 1 : at.gain;
    const pan = mine ? at.pan * 0.5 : at.pan;
    const near = { gain, pan, cutoff: mine ? undefined : at.cutoff };
    const value = e.value ?? 0;
    switch (e.type) {
      case 'count':
        mix.play('count', { gain: 0.9, send: 0.25 });
        break;
      case 'go':
        mix.play('go', { send: 0.3 });
        break;
      case 'land': {
        const impact = Math.max(value, e.player !== undefined ? (s.fall[e.player] ?? 0) : 0);
        // en dessous de 1,5 m/s, la suspension avale tout ; vers 8 m/s (2 m de haut), elle talonne
        const force = Math.min(1, Math.max(0, (impact - 1.5) / 10));
        if (force <= 0) break;
        const hard = impact > 8;
        mix.play(hard ? 'land.hard' : 'land.soft', { ...near, gain: gain * (0.35 + 0.65 * force), rate: hard ? 1.08 - force * 0.14 : 1.15 - force * 0.2 });
        const b = e.player !== undefined ? cur.bikes[e.player] : undefined;
        const skin = b?.rearGround ?? b?.frontGround;
        if (skin) mix.play(`hit.${GROUND[skin]}`, { ...near, gain: gain * (0.3 + 0.7 * force), send: 0.3 });
        break;
      }
      case 'crash': {
        const force = Math.min(1, 0.55 + value / 26);
        mix.play('crash', { ...near, gain: gain * force, send: 0.3 });
        if (e.player !== undefined) {
          s.engines[e.player]?.pop(0.9);
          mix.play('oof', { ...near, gain: gain * 0.9, variant: Math.floor(Math.random() * 3) + (e.player === 1 ? 3 : 0), delay: 0.16 });
        }
        // le public ne réagit qu'aux belles chutes, et pas deux fois de suite
        if (value > 8 && now - s.crowd > 9) {
          s.crowd = now;
          mix.play('crowd', { gain: 0.6 + 0.4 * force, delay: 0.32, send: 0.35 });
        }
        if (mine) this.music.dip(0.5, 1.1);
        break;
      }
      case 'respawn':
        mix.play('respawn', near);
        break;
      case 'checkpoint':
        // un premier jalon posé sur la ligne de départ sonnerait en même temps que le GO
        if (cur.tick < 210) break;
        if (e.id === 'team') mix.play('cp.team', { send: 0.3 });
        else mix.play(e.player === 1 ? 'cp.1' : 'cp.0', { gain: mine ? 1 : Math.max(0.45, at.gain), pan: s.local.length > 1 ? (e.player === 1 ? 0.25 : -0.25) : 0, send: 0.25 });
        break;
      case 'finish':
        mix.play('finish', { gain: mine ? 1 : 0.55, rate: e.player === 1 ? 0.944 : 1, send: 0.3 });
        break;
      case 'flip':
        mix.play('flip', { ...near, rate: 1 + 0.12 * (Math.min(4, Math.abs(value)) - 1), send: 0.25 });
        break;
      case 'plateOn':
      case 'plateOff':
        mix.play(e.type === 'plateOn' ? 'plate.on' : 'plate.off', { gain: Math.max(0.35, at.gain), pan: at.pan, cutoff: at.cutoff, send: 0.25 });
        break;
      case 'moveStart':
      case 'moveStop':
        // un pont qui s'ouvre au loin est une information : on l'entend toujours un peu
        mix.play(e.type === 'moveStart' ? 'mech.start' : 'mech.stop', { gain: Math.max(0.3, at.gain), pan: at.pan, cutoff: Math.max(1800, at.cutoff), send: 0.35 });
        break;
      case 'impact':
        if (!s.props.impact(e.id, value, at)) mix.play('prop.block', { gain: at.gain * Math.min(1, value / 7), pan: at.pan, cutoff: at.cutoff });
        break;
      case 'bump':
        mix.play('bump', { gain: Math.max(0.3, Math.min(1, value / 7)) * at.gain, pan: at.pan });
        break;
      case 'emote': {
        const word = EMOTES[value] ?? 'none';
        if (word === 'none' || e.player === undefined) break;
        const id: ShotId = word === 'horn' ? hornOf(s.looks[e.player]) : `say.${word}.${lang.value}`;
        // un message au coéquipier doit passer même de loin
        mix.play(id, { gain: mine ? 0.9 : Math.max(0.6, at.gain), pan, variant: e.player === 1 ? 1 : 0, send: 0.25 });
        break;
      }
      case 'reset':
        mix.play('reset', { send: 0.3 });
        break;
      case 'over':
        // le résultat s'annonce avec jingle(), au moment choisi par l'écran de jeu
        break;
    }
  }

  ui(name: UiSound): void {
    this.mix.play(`ui.${name}`, { ui: true });
  }

  /** Essai du moteur au garage. */
  async rev(look: PlayerLook): Promise<void> {
    const b = await this.bank.load(`rev/${look.bike}/${look.exhaust}`);
    this.revSrc?.stop();
    this.revSrc = this.mix.fire(b, 0.85, { ui: true });
  }

  thunder(): void {
    this.stage?.ambience.thunder(0.9);
  }

  play(track: TrackId | null): void {
    void this.music.play(track);
  }
  jingle(name: JingleId): void {
    void this.music.jingle(name);
  }

  /** Pause : le monde se tait, la musique baisse. */
  setPaused(on: boolean): void {
    this.mix.setGameLevel(on ? 0 : 1);
    this.music.setRest(on ? 0.5 : 1);
  }

  dispose(): void {
    this.stopLevel();
    this.music.dispose();
    this.mix.dispose();
    this.bank.dispose();
  }
}

/** Le pot « pavillon » est une corne de brume ; sinon chaque moto a son avertisseur. */
export const hornOf = (l: PlayerLook): ShotId => (l.exhaust === 'horn' ? 'horn.fog' : `horn.${l.bike}`);

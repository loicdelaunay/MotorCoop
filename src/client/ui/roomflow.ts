import { batch, computed, effect, signal, untracked } from '@preact/signals';
import type { PlayerLook } from '@shared/cosmetics';
import { LEVELS } from '@shared/levels';
import type { NetErrorType, Room, RoomPlayer, RoomState } from '../net/index';
import type { GameSession } from '../game/session';
import { t } from '../i18n';
import { inRoom, looks } from '../store';
import { fullscreenOnPhone } from './fullscreen';
import { toast } from './kit';
import { loadFaces, loadNet } from './modules';
import { backTo, go, route } from './nav';

/** Le salon en ligne, vu des écrans : création, arrivée, présence du coéquipier, choix du niveau partagé. */
export const room = signal<Room | null>(null);
export const roomView = computed<RoomState | null>(() => room.value?.state.value ?? null);
export const roomGuest = computed(() => roomView.value?.me === 1);
export const rider = (i: 0 | 1): RoomPlayer | null => roomView.value?.players[i] ?? null;
export const mate = computed<RoomPlayer | null>(() => (roomView.value ? roomView.value.players[1 - roomView.value.me] : null));

export type Joining = { what: 'create' } | { what: 'join'; code: string } | null;
export const joining = signal<Joining>(null);
/** Pourquoi il n'y a pas (ou plus) de salon ; affiché sur l'écran du salon, avec quoi faire. */
/** erreurs du réseau, plus « updated » : cet onglet date d'avant la dernière mise à jour du jeu */
export type RoomErrorType = NetErrorType | 'updated';
export const roomError = signal<{ type: RoomErrorType; code: string } | null>(null);

/**
 * Jaune = joueur 1, bleu = joueur 2 : cette règle prime sur le garage quand un pilote porterait
 * entièrement la couleur de l'autre. Tout autre choix est respecté.
 */
export function dressFor(look: PlayerLook, me: 0 | 1): PlayerLook {
  const other = 1 - me;
  const name = look.name === t('garage.defaultName', { n: other + 1 }) ? t('garage.defaultName', { n: me + 1 }) : look.name;
  if (look.paint !== other || look.suit !== other) return { ...look, name };
  return { ...look, name, paint: me, suit: me, face: look.face === other ? me : look.face };
}

interface Hooks {
  /** une partie commence */
  start(s: GameSession): void;
  /** niveau montré sur ma carte */
  selected(): string;
  select(id: string): void;
  /** l'autre a quitté la partie en cours */
  mateGone(): void;
}
let hooks: Hooks;
/** Numéro d'essai : une réponse qui arrive après une annulation est refermée aussitôt. */
let attempt = 0;

async function enter(what: NonNullable<Joining>): Promise<void> {
  const n = ++attempt;
  room.peek()?.close();
  batch(() => {
    room.value = null;
    roomError.value = null;
    joining.value = what;
  });
  try {
    const net = await loadNet().catch(async () => {
      // fichier disparu alors que le serveur répond : le jeu a été mis à jour depuis l'ouverture de cet onglet
      const alive = await fetch(document.baseURI, { cache: 'no-store' }).then((r) => r.ok, () => false);
      throw Object.assign(new Error('réseau'), { type: alive ? 'updated' : 'offline' });
    });
    const mine = looks.peek()[0];
    const r = what.what === 'create' ? await net.Room.create(dressFor(mine, 0)) : await net.Room.join(what.code, dressFor(mine, 1));
    if (n !== attempt) return r.close();
    r.onStart((s) => hooks.start(s));
    room.value = r;
  } catch (e) {
    if (n !== attempt) return;
    const type = (e as { type?: RoomErrorType }).type ?? 'offline';
    roomError.value = { type, code: what.what === 'join' ? what.code : '' };
  } finally {
    if (n === attempt) joining.value = null;
  }
}
export const createRoom = (): Promise<void> => enter({ what: 'create' });
export const joinRoom = (code: string): Promise<void> => enter({ what: 'join', code });
export function closeRoom(): void {
  attempt++;
  room.peek()?.close();
  batch(() => {
    room.value = null;
    joining.value = null;
    roomError.value = null;
  });
}
export const roomLeaveLevel = (): void => room.peek()?.leaveLevel();
export const roomRestart = (): void => room.peek()?.restart();
export function setReady(on: boolean): void {
  // le départ viendra du réseau, sans geste : c'est maintenant qu'un téléphone accepte le plein écran
  if (on) fullscreenOnPhone();
  room.peek()?.setReady(on);
}

/** Lien à envoyer : la page du jeu, plus le code. */
export function inviteUrl(code: string): string {
  const u = new URL(location.href);
  u.search = `?salon=${code}`;
  u.hash = '';
  return u.href;
}
const codeInUrl = (): string | null => new URLSearchParams(location.search).get('salon');
/** Code du lien par lequel on est arrivé ; lu tout de suite, car l'adresse suit ensuite le salon ouvert. */
export const invitation = { code: codeInUrl() };

/** Textes d'erreur du réseau : enregistrés par le module net, donc absents si c'est lui qui n'a pas pu se charger. */
export function netErrorText(type: RoomErrorType): string {
  if (type === 'updated') return t('lobby.err.updated');
  const key = `net.error.${type}`;
  const s = t(key);
  return s === key ? t('lobby.err.offline') : s;
}

export function installRoom(h: Hooks): void {
  hooks = h;

  effect(() => {
    inRoom.value = room.value !== null;
  });

  // mon look et mon visage suivent le garage, même salon ouvert
  effect(() => {
    const r = room.value;
    const look = looks.value[0];
    if (!r) return;
    void loadFaces([look]).then(([face]) => {
      if (room.peek() === r) r.setLook(dressFor(look, r.me), face);
    });
  });

  // l'hôte montre sa sélection en direct ; l'invité la suit
  effect(() => {
    const r = room.value;
    const id = h.selected();
    if (r && r.me === 0 && ['map', 'board', 'results'].includes(route.value)) r.selectLevel(id);
  });
  effect(() => {
    const v = roomView.value;
    if (v?.me === 1 && v.levelId && LEVELS.some((l) => l.id === v.levelId)) h.select(v.levelId);
  });

  // l'adresse porte le code tant que le salon vit : recharger la page y ramène
  effect(() => {
    const code = roomView.value?.step === 'closed' ? null : (roomView.value?.code ?? null);
    void route.value;
    if ((codeInUrl() ?? '') === (code ?? '')) return;
    if (!code && joining.value) return;
    const u = new URL(location.href);
    u.search = code ? `?salon=${code}` : '';
    history.replaceState(history.state, '', u);
  });

  // ce qui arrive à l'autre nous déplace : niveau quitté, salon fermé, départ
  let before: RoomState | null = null;
  effect(() => {
    const v = roomView.value;
    const was = before;
    before = v;
    if (!v || v === was) return;
    const inGame = route.peek() === 'play';
    if (v.step === 'closed') {
      const name = was?.players[1 - was.me]?.look.name;
      batch(() => {
        roomError.value = v.error && { type: v.error.type, code: v.code };
        room.value = null;
      });
      if (name && v.error) toast(netErrorText(v.error.type), true);
      if (route.peek() !== 'garage' && route.peek() !== 'settings') backTo('lobby');
      return;
    }
    if (!was) return;
    const old = was.players[1 - was.me];
    if (v.error && v.error !== was.error) toast(netErrorText(v.error.type), true);
    // « loading » : une relance était en cours quand l'autre est parti
    if (inGame && (was.step === 'playing' || was.step === 'loading') && (v.step === 'lobby' || v.step === 'waiting')) {
      if (!v.error && old) toast(t('play.mateQuit', { name: old.look.name }));
      // sans suivi : la clôture d'une partie lit une foule de signaux qui ne regardent pas le salon
      untracked(hooks.mateGone);
    }
    // l'hôte ouvre la carte : l'invité qui attendait au salon la voit s'ouvrir aussi
    if (v.me === 1 && v.levelId && !was.levelId && route.peek() === 'lobby') go('map');
  });
}

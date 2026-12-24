# MotorCoop : document de design et contrats

Jeu de moto 2D façon Trials dans le navigateur, pour 2 joueurs (en ligne / LAN / même écran) et en solo.
Ce document fait foi pour tous les modules. Code et commentaires : identifiants en anglais, commentaires en français.

## 1. Décisions produit

| Sujet | Décision |
|---|---|
| Joueurs | 2, plus solo sur les courses (contre un fantôme) |
| Connexion | Code de salon à 4 lettres. WebRTC direct (LAN ou internet), relais WebSocket en secours. Mode même écran. |
| Appareils | PC clavier, manettes, téléphone et tablette en paysage (tactile) |
| Style | Industriel façon Trials : port, fonderie, chantier de gratte-ciel. Lumière dramatique, semi-réaliste. |
| Conduite | Trials accessible |
| Campagne | 3 mondes × 4 niveaux : 2 courses, 1 entraide, 1 final mixte (on coopère, puis on se tire la bourre) |
| Contact | Les motos sont solides entre elles partout, sauf juste après un départ ou une réapparition |
| Personnalisation | 3 motos au caractère différent ; tout le reste est cosmétique, une partie se débloque avec les médailles |
| Visage | Webcam traitée 100 % dans le navigateur (MediaPipe auto-hébergé). Aucune image n'est stockée sur le serveur ; elle n'est envoyée qu'au coéquipier pendant la partie. |
| Sauvegarde | localStorage, plus classement serveur (pseudo + fantôme) |
| Langues | français par défaut, anglais |
| Hébergement | https://loicdelaunay.com/moto-coop : Node derrière nginx, pm2 ou systemd |

## 2. Identité visuelle

**Idée directrice : le chantier est peint à la main.** Le titre est peint au pochoir sur un conteneur suspendu à une grue ; l'interface emprunte au marquage industriel (pochoir, peinture écaillée, plaques), jamais au tableau de bord SaaS.

**Le code couleur est une règle de jeu, pas une décoration :**

| Rôle | Nom | Hex |
|---|---|---|
| Joueur 1 | jaune grue | `#F2B91D` |
| Joueur 2 | bleu bâche | `#3FA7D6` |
| Tout ce qui se fait À DEUX (plaques, signaux, checkpoints d'équipe, bouton coop) | vert signal (= jaune + bleu) | `#5FAE6B` |
| Danger | rouge minium | `#A63D2A` |
| Fond | nuit de quai | `#16232B` |
| Panneau | tôle | `#2C3F48` |
| Texte | brume | `#DCE4E0` |

Ne jamais utiliser jaune ou bleu pour autre chose qu'un joueur dans l'interface de jeu.

**Typographie** (auto-hébergée, `public/fonts/`) : *Big Shoulders Stencil* (700-900) pour le titre, les noms de niveaux et les grands chiffres ; *Sofia Sans Semi Condensed* (400-800) pour tout le reste. Chiffres tabulaires pour les chronos. Pas de petites capitales espacées au-dessus des titres, pas de « A · B · C », pas de flèche au bout des boutons.

**Rédaction** : phrases courtes, verbes d'action, casse de phrase, tutoiement. Un bouton dit ce qu'il fait (« Créer un salon », pas « Valider »). Les erreurs disent quoi faire.

## 3. Architecture

```
src/shared/      code pur (navigateur + Node) : simulation, niveaux, contrats. Aucun DOM.
  types.ts         tous les contrats de données (À LIRE EN PREMIER)
  input.ts         entrée d'un joueur = un entier de 17 bits ; replays compressés
  bikes.ts         3 motos + GEO, la géométrie commune à la sim et au dessin
  sim/sim.ts       la simulation Rapier déterministe
  levels/          builder.ts (crayon de piste), docks.ts, foundry.ts, skyline.ts, index.ts
  cosmetics.ts     PlayerLook, FaceSet, catalogue, déblocages
  progress.ts      médailles, ouverture des niveaux, formatTicks
  api.ts           contrats HTTP du classement
  net/             protocole réseau (messages, codecs)
src/client/
  main.tsx         point d'entrée
  ui/              écrans Preact, i18n, styles
  game/            boucle de jeu, sessions (solo, même écran, réseau), entrées, HUD
  render/          rendu PixiJS
  audio/           moteur synthétisé, bruitages, musique
  net/             salons, WebRTC, relais, rollback
  face/            webcam et IA locale
src/server/      HTTP statique, salons WebSocket, classement vérifié
tools/           bot solveur, mesure de difficulté, aperçus, film, génération des assets, scripts de build
tests/           vitest
```

### Simulation (`Sim`)
- 60 ticks/s, 2 sous-pas. `await initPhysics()` une fois, puis `new Sim(level, setups)`, `step([bitsJ1, bitsJ2])`, `events`, `view()`, `save()/load()`, `hash()`, `results()`, `free()`.
- **Bit à bit déterministe**, y compris après `load()`. Interdits dans `src/shared/sim` : `Math.sin/cos/tan/atan2/pow/exp`, `Math.random`, `Date`, l'ordre d'itération d'objets non garantis. Utiliser `detmath.ts`.
- Les niveaux (`levels/`) peuvent utiliser `Math.sin/cos` à la construction **uniquement si le résultat est arrondi** (le crayon arrondit au millimètre ; `box` et `disc` aussi).
- Les 180 premiers ticks sont le compte à rebours. `raceTicks` compte depuis le GO.
- `R` / bouton Réapparaître : appui bref = retour au checkpoint (compte une faute) ; en coop, maintien de 1,2 s = remise en place de toute la section. Dans le sprint d'un final (après le dernier checkpoint), la remise en place est coupée : le retardataire ramènerait celui qui mène.
- Après le premier arrivé, le second a 25 s pour finir, 60 s dans un final, dont le sprint n'a pas de checkpoint.
- Se frotter à l'autre moto ne fait pas tomber. Il faut un choc à 7 m/s d'écart ou plus.
- En coop (`kind !== 'race'` et 2 joueurs), un checkpoint s'allume quand les DEUX sont passés ; l'arrivée exige tous les checkpoints.
- L'événement `checkpoint` porte `player` quand un joueur passe, et `id: 'team'` sans `player` quand l'équipe valide.

### Repères de conception

Mesurés avec le bot, puis corrigés en construisant et en prouvant les douze niveaux.

| Obstacle | Limite |
|---|---|
| Vitesse de pointe | puce 16, mistral 18, mule 20 m/s ; 10 m/s après 6 m, 13 m/s après 14 m |
| Marche verticale nette | ≤ 0,4 m facile, 0,6 m technique, 0,8 m difficile, 1,1 m expert |
| Trou, tremplin 25°, 18 m d'élan, réception 0,4 m plus bas | 6 m toutes motos, 9 m Mistral, 12 m Mule |
| Rampe | 45° facile avec élan, 65° avec beaucoup d'élan |
| Rotation en l'air | ~5 rad/s : un salto demande ~1,4 s de vol |
| Bloc à pousser à deux | `mass` 85 à 100 avec `friction: 1`, ou 180 avec `friction: 0.3`. 165 avec `friction: 1`, la première valeur retenue, s'est révélé trop lourd. Viser 1,05 m de haut ; les deux blocs du chantier font 1,20 m, et le bot les passe |
| Dynamo | la roue arrière entre les rouleaux (x = centre moto − 0,62), une cale de 0,42 m devant la roue avant. On n'en sort pas en marche arrière : la cale doit s'effacer, ou un plancher relever la roue |
| Moto | 2 m de long, 1,9 m de haut pilote compris ; garder 2,6 m de hauteur libre |
| Après l'arrivée | 10 à 16 m de sol, pour que le premier arrivé ne tombe pas dans le vide |
| Sprint d'un final | aucun checkpoint : un checkpoint d'équipe obligerait à attendre l'autre |

## 4. Contrats entre modules client

```ts
// render/index.ts
export class GameRenderer {
  static create(host: HTMLElement, opts?: { quality?: 'low' | 'medium' | 'high' }): Promise<GameRenderer>;
  /** charge décor et motos ; faces[i] = null → visage dessiné look.face */
  setLevel(level: LevelDef, looks: PlayerLook[], faces: (FaceSet | null)[]): Promise<void>;
  setFace(player: number, face: FaceSet | null): void;
  /** interpole entre deux vues de la sim ; dt en secondes réelles */
  frame(prev: WorldView, cur: WorldView, alpha: number, dt: number): void;
  onEvents(events: SimEvent[], cur: WorldView): void;
  /** joueurs à suivre : [0], [1] ou [0,1] (caméra commune, puis écran partagé si trop éloignés) */
  setView(v: { follow: number[]; split: 'auto' | 'never' }): void;
  /** moto fantôme translucide, sans collision ; null pour retirer */
  setGhost(look: PlayerLook | null): void;
  updateGhost(prev: BikeView | null, cur: BikeView | null): void;
  setQuality(q: 'low' | 'medium' | 'high'): void;
  /** monde → pixels CSS, pour placer noms et émotes */
  project(x: number, y: number, player: number): { x: number; y: number; visible: boolean };
  resize(): void;
  destroy(): void;
}
// render/bike.ts : dessin d'une moto et de son pilote, partagé entre le jeu et le garage
export class BikeSprite {
  readonly view: Container;
  static create(look: PlayerLook, face: FaceSet | null): Promise<BikeSprite>;
  setLook(look: PlayerLook): Promise<void>;
  setFace(face: FaceSet | null): Promise<void>;
  /** b en mètres, y vers le haut ; le conteneur parent applique l'échelle et l'inversion de y */
  update(b: BikeView, dt: number, tick: number): void;
  destroy(): void;
}
// render/showroom.ts : aperçu animé pour le garage
export class Showroom {
  static create(host: HTMLElement, look: PlayerLook, face: FaceSet | null): Promise<Showroom>;
  setLook(look: PlayerLook): Promise<void>; setFace(face: FaceSet | null): Promise<void>;
  rev(): void; resize(): void; destroy(): void;
}

// audio/index.ts
export const audio: {
  unlock(): Promise<void>;                       // au premier geste de l'utilisateur
  setVolumes(v: { master: number; music: number; sfx: number }): void;   // 0..1
  music(track: 'menu' | 'garage' | WorldId | 'coop' | null): void;       // fondu enchaîné
  startLevel(level: LevelDef, looks: PlayerLook[], local: number[]): void;
  frame(cur: WorldView, dt: number): void;       // moteurs, vent, roulement, mécanismes
  onEvents(events: SimEvent[], cur: WorldView): void;
  stopLevel(): void;
  ui(name: 'move' | 'select' | 'back' | 'error' | 'unlock' | 'medal' | 'shutter'): void;
  suspend(): void; resume(): void;
};

// game/session.ts
export interface GameSession {
  readonly level: LevelDef;
  readonly looks: PlayerLook[];
  readonly faces: (FaceSet | null)[];
  /** joueurs contrôlés sur cet appareil */
  readonly local: number[];
  readonly prev: WorldView; readonly cur: WorldView; readonly alpha: number;
  /** avance selon le temps réel ; lit les entrées locales via le callback fourni à la création */
  update(dtMs: number): void;
  drainEvents(): SimEvent[];
  /** pistes d'entrées confirmées, pour le classement */
  tracks(): InputBits[][];
  results(): PlayerResult[];
  readonly over: boolean;
  readonly net: null | { kind: 'p2p' | 'relay'; rttMs: number; rollback: number; stalled: boolean };
  dispose(): void;
}
export type InputSource = (player: number) => InputBits;   // appelé une fois par tick et par joueur local

// net/index.ts
export class Room {
  static create(look: PlayerLook): Promise<Room>;            // hôte = joueur 0
  static join(code: string, look: PlayerLook): Promise<Room>; // invité = joueur 1
  readonly code: string; readonly me: 0 | 1;
  /** signal Preact : tout ce que l'interface affiche */
  readonly state: Signal<RoomState>;
  setLook(look: PlayerLook, face: FaceSet | null): void;
  selectLevel(id: string): void;      // hôte
  setReady(ready: boolean): void;
  /** résolu quand les deux ont chargé le niveau : session prête à jouer */
  onStart(cb: (s: GameSession) => void): void;
  leaveLevel(): void;                 // retour au choix du niveau, pour les deux
  close(): void;
}

// face/index.tsx
export function FaceBooth(props: { onDone(face: FaceSet): void; onCancel(): void }): JSX.Element;
export function saveFace(slot: 0 | 1, f: FaceSet | null): void;  export function loadFace(slot: 0 | 1): FaceSet | null;
```

## 5. Assets

`src/client/assets.ts` expose `asset(path)` (URL relative au document, compatible `/moto-coop/`) et le manifeste `public/assets/manifest.json`.
Tout le rendu DOIT fonctionner sans les images : chaque sprite et texture a un repli dessiné par le code.
Les images générées ont été recadrées et optimisées par `tools/assets/process.mjs`.

## 6. Réseau

- Rollback à la GGPO : chaque machine simule tout, prédit l'entrée distante (= dernière connue), revient en arrière si elle s'est trompée. Délai d'entrée local 2 ticks, 10 ticks de prédiction max puis attente.
- Toutes les 60 ticks confirmés, comparaison de `hash()`. En cas d'écart : l'hôte envoie son état complet, l'invité le charge. Ça ne doit jamais arriver ; c'est un filet.
- Rapier étant en version « deterministic », les deux navigateurs calculent exactement la même chose.

## 7. Qualité attendue

- 60 images/s sur un portable moyen, 30 minimum sur un téléphone récent ; qualité ajustée automatiquement.
- Aucune requête vers un domaine tiers à l'exécution, sauf un serveur STUN pour les parties par internet.
- Clavier complet dans les menus, manette aussi ; focus visible ; `prefers-reduced-motion` respecté (secousses et flashs réduits).
- Textes accentués corrects partout.

## 8. Contrats ajoutés

```ts
// game/index.tsx : écran de jeu complet (rendu + audio + HUD + pause + tactile) autour d'une session
export function GameScreen(props: {
  session: GameSession;
  mode: 'solo' | 'local' | 'net';
  ghost?: GhostData | null;
  /** abandon depuis le menu pause */
  onQuit(): void;
  /** recommencer le niveau (absent en réseau pour l'invité) */
  onRestart?: () => void;
  /** appelé une fois, ~1,5 s après la fin du niveau */
  onDone(r: { results: PlayerResult[]; tracks: InputBits[][] }): void;
}): JSX.Element;
export function createLocalSession(o: { level: LevelDef; looks: PlayerLook[]; faces: (FaceSet | null)[]; input: InputSource }): GameSession;
/** clavier + manettes + tactile ; players = joueurs locaux (1 ou 2) */
export function createInput(o: { players: number[]; host: HTMLElement }): { source: InputSource; dispose(): void; /** appareils détectés, pour l'aide à l'écran */ devices: Signal<…> };

// i18n.ts, store.ts, assets.ts : déjà écrits, à utiliser tels quels
// server/rooms.ts : export function attachRooms(server: http.Server, o: { path: string; maxRooms?: number }): { close(): void; stats(): { rooms: number; clients: number } }
```

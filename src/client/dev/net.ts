/**
 * Banc d'essai du réseau. Sans paramètre : deux joueurs côte à côte dans la même page.
 *   ?solo           un seul joueur, à relier à un autre appareil avec le code
 *   ?ws=ws://…/ws   serveur de salons (défaut : port 8791 de cette machine, voir net-server.ts)
 *   ?relay          sans WebRTC
 *   ?bot            pilote automatique ; sinon flèches du clavier et R
 *   ?level=docks-1  niveau choisi d'office par l'hôte
 */
import { effect } from '@preact/signals';
import { BIKES, GEO } from '../../shared/bikes';
import { defaultLook, PAINTS } from '../../shared/cosmetics';
import { mk } from '../../shared/input';
import { LEVELS, levelById } from '../../shared/levels';
import { formatTicks } from '../../shared/progress';
import type { BikeView, LevelDef, Pose, WorldView } from '../../shared/types';
import type { GameSession } from '../game/session';
import { t, tr } from '../i18n';
import { filterCode, netConfig, NetError, Room, type RollbackSession } from '../net/index';
import { autopilot } from './net-bot';

const q = new URLSearchParams(location.search);
netConfig.url = q.get('ws') ?? `ws://${location.hostname}:8791/ws`;
netConfig.forceRelay = q.has('relay');

declare global {
  interface Window {
    /** poignée pour les tests automatiques (net-e2e.cjs) */
    netDemo?: { room: Room | null; session: RollbackSession | null; frames: number[] };
  }
}

if (q.has('solo')) solo();
else duo();

function duo(): void {
  const wrap = document.createElement('div');
  wrap.className = 'duo';
  document.body.append(wrap);
  const frame = (extra: Record<string, string>) => {
    const p = new URLSearchParams(q);
    p.set('solo', '');
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    const f = document.createElement('iframe');
    f.src = `?${p}`;
    f.allow = 'autoplay; gamepad';
    wrap.append(f);
  };
  frame({ auto: 'host' });
  window.addEventListener('message', (e: MessageEvent<{ code?: string }>) => {
    if (e.origin === location.origin && e.data.code && wrap.children.length < 2) frame({ auto: e.data.code });
  });
}

function solo(): void {
  const demo: NonNullable<Window['netDemo']> = { room: null, session: null, frames: [] };
  window.netDemo = demo;
  const root = document.createElement('div');
  root.className = 'solo';
  root.innerHTML = `
    <header>
      <span class="code" aria-label="Code du salon"></span>
      <span class="say" role="status"></span>
      <button id="create">Créer un salon</button>
      <input id="code" placeholder="CODE" maxlength="8" aria-label="Code du salon à rejoindre" autocomplete="off" />
      <button id="join">Rejoindre</button>
      <select id="level" aria-label="Niveau"></select>
      <button id="ready">Je suis prêt</button>
      <button id="leave">Retour au salon</button>
      <button id="quit">Quitter</button>
    </header>
    <div class="scene"><canvas></canvas><div class="wait" role="status"></div></div>
    <dl></dl>`;
  document.body.append(root);
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const say = (text: string, bad = false) => {
    $('.say').textContent = text;
    $('.say').classList.toggle('bad', bad);
  };
  const level = $<HTMLSelectElement>('#level');
  level.append(new Option('Choisir un niveau', ''), ...LEVELS.map((l) => new Option(`${tr(l.name)} (${l.id})`, l.id)));
  const canvas = $<HTMLCanvasElement>('canvas');
  const me = () => demo.room?.me ?? 0;

  // ── commandes ──
  const keys = new Set<string>();
  window.addEventListener('keydown', (e) => {
    if (/^Arrow|^KeyR$|^Space$/.test(e.code) && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
      keys.add(e.code);
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  let bot = autopilot(0);
  const input = () =>
    q.has('bot') && demo.session
      ? bot(demo.session.cur)
      : mk(keys.has('ArrowUp') ? 1 : 0, (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0), keys.has('ArrowDown') ? 1 : 0, keys.has('KeyR'), keys.has('Space') ? 1 : 0);

  // ── salon ──
  const enter = async (p: Promise<Room>) => {
    say('Connexion…');
    try {
      const room = await p;
      demo.room = room;
      room.setInput(input);
      room.onStart((s) => {
        demo.session = s as RollbackSession;
        bot = autopilot(room.me);
      });
      effect(() => {
        const s = room.state.value;
        root.style.setProperty('--who', s.me === 0 ? 'var(--p0)' : 'var(--p1)');
        $('.code').textContent = s.code;
        const other = s.players[1 - s.me];
        const mine = s.players[s.me];
        const l = s.levelId ? levelById(s.levelId) : undefined;
        if (s.error) say(t(`net.error.${s.error.type}`), true);
        else if (s.step === 'waiting') say('Donne ce code à ton coéquipier.');
        else if (s.step === 'loading') say('Chargement du niveau…');
        else if (s.step === 'playing') say(l ? tr(l.name) : '');
        else say(`${other?.look.name ?? ''} ${other?.ready ? 'est prêt' : 'est là'}. ${l ? tr(l.name) : s.me === 0 ? 'Choisis un niveau.' : 'L’hôte choisit le niveau.'}`);
        const lobby = s.step === 'lobby' || s.step === 'waiting';
        level.disabled = s.me !== 0 || s.step === 'closed';
        level.value = s.levelId ?? '';
        $<HTMLButtonElement>('#ready').disabled = !lobby;
        $('#ready').classList.toggle('on', mine?.ready ?? false);
        $<HTMLButtonElement>('#leave').disabled = s.step !== 'playing';
        for (const id of ['#create', '#code', '#join']) $(id).hidden = s.step !== 'closed';
        if (lobby) demo.session = null;
        $('.wait').textContent = s.waiting ? t(`net.wait.${s.waiting.reason}`, { n: s.waiting.left }) : '';
      });
      if (room.me === 0) {
        if (window.parent !== window) window.parent.postMessage({ code: room.code }, location.origin);
        const id = q.get('level');
        if (id) room.selectLevel(id);
      }
      if (q.has('bot')) room.setReady(true);
    } catch (e) {
      say(t(`net.error.${e instanceof NetError ? e.type : 'offline'}`), true);
      console.info('[démo] entrée refusée', e);
    }
  };
  const look = (p: 0 | 1) => ({ ...defaultLook(p), name: p === 0 ? 'Ana' : 'Bob', bike: p === 0 ? ('mistral' as const) : ('mule' as const) });
  $('#create').onclick = () => void enter(Room.create(look(0)));
  $('#join').onclick = () => void enter(Room.join($<HTMLInputElement>('#code').value, look(1)));
  $<HTMLInputElement>('#code').oninput = (e) => {
    const el = e.target as HTMLInputElement;
    el.value = filterCode(el.value);
  };
  $('#ready').onclick = () => demo.room?.setReady(!demo.room.state.value.players[me()]?.ready);
  $('#leave').onclick = () => demo.room?.leaveLevel();
  $('#quit').onclick = () => demo.room?.close();
  level.onchange = () => level.value && demo.room?.selectLevel(level.value);
  const auto = q.get('auto');
  if (auto === 'host') void enter(Room.create(look(0)));
  else if (auto) void enter(Room.join(auto, look(1)));

  // ── image et mesures ──
  const depths: number[] = [];
  let last = performance.now();
  let told = 0;
  const loop = (now: number) => {
    const s = demo.session;
    if (s) {
      const begin = performance.now();
      s.update(now - last);
      s.drainEvents();
      demo.frames.push(performance.now() - begin);
      if (demo.frames.length > 5000) demo.frames.shift();
      depths.push(s.net.rollback);
      if (depths.length > 90) depths.shift();
    }
    last = now;
    draw(canvas, s, me(), depths);
    if (now - told > 200) {
      told = now;
      report(s);
    }
    requestAnimationFrame(loop);
  };
  const report = (s: RollbackSession | null) => {
    const st = demo.room?.state.value;
    const rows: [string, string][] = [
      ['Chemin', { none: 'aucun', connecting: 'recherche…', p2p: 'direct', relay: 'relais' }[st?.transport ?? 'none']],
      ['Aller-retour', st?.rttMs ? `${st.rttMs} ms` : '…'],
      ['Délai d’entrée', s ? plural(s.stats.delay) : '…'],
      ['Retours en arrière', s ? `${s.stats.rollbacks}` : '…'],
      ['Pire retour', s ? plural(s.stats.deepest) : '…'],
      ['Avance', s ? `${s.stats.ahead.toFixed(1)} tick` : '…'],
      ['Calcul par image', s ? `${s.stats.cpuMs.toFixed(1)} ms` : '…'],
      ['Écarts', s ? `${s.stats.desyncs}` : '…'],
    ];
    $('dl').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  };
  requestAnimationFrame(loop);
}

const plural = (n: number) => `${n} tick${n > 1 ? 's' : ''}`;

// ───────────────────────── dessin minimal, sans le moteur de rendu du jeu ─────────────────────────
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const SHADES: Partial<Record<string, string>> = { hazard: '#a63d2a', wood: '#6b5a45', container: '#4a5a4f', steel: '#4f636d', dirt: '#4b4a3f' };

function draw(canvas: HTMLCanvasElement, s: GameSession | null, me: number, depths: number[]): void {
  const dpr = Math.min(2, devicePixelRatio);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#16232b');
  sky.addColorStop(1, '#35505c');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  if (!s) return;
  const { prev, cur, alpha, level } = s;
  const mix = (a: Pose, b: Pose): Pose =>
    Math.hypot(b.x - a.x, b.y - a.y) > 2 ? b : { x: a.x + (b.x - a.x) * alpha, y: a.y + (b.y - a.y) * alpha, a: a.a + (b.a - a.a) * alpha };
  const zoom = Math.max(16, Math.min(34, w / 26));
  const eye = mix(prev.bikes[me].chassis, cur.bikes[me].chassis);
  g.save();
  g.translate(w * 0.42 - eye.x * zoom, h * 0.62 + eye.y * zoom);
  g.scale(zoom, -zoom);
  scenery(g, level, prev, cur, mix, eye.x, w / zoom);
  for (const i of [1 - me, me]) bike(g, prev.bikes[i], cur.bikes[i], mix, hex(PAINTS[s.looks[i].paint].hex), BIKES[s.looks[i].bike].chassisMass / 72);
  g.restore();

  g.textAlign = 'center';
  g.font = "800 20px 'Sofia Sans Semi Condensed', sans-serif";
  cur.bikes.forEach((b, i) => {
    const p = mix(prev.bikes[i].chassis, b.chassis);
    const x = w * 0.42 + (p.x - eye.x) * zoom;
    const y = h * 0.62 - (p.y - eye.y) * zoom - zoom * 1.9;
    g.fillStyle = i === 0 ? '#f2b91d' : '#3fa7d6';
    g.fillText(s.looks[i].name, Math.max(30, Math.min(w - 30, x)), Math.max(74, y));
  });
  g.fillStyle = '#dce4e0';
  if (cur.countdown > 0) {
    g.font = "900 84px 'Big Shoulders Stencil', sans-serif";
    g.fillText(String(Math.ceil(cur.countdown / 60)), w / 2, h * 0.36);
  } else {
    g.textAlign = 'left';
    g.font = "800 30px 'Big Shoulders Stencil', sans-serif";
    const r = s.results();
    g.fillText(formatTicks(r[me].ticks >= 0 ? r[me].ticks : Math.max(0, cur.tick - 180)), 14, 38);
    if (s.over) {
      g.textAlign = 'center';
      g.font = "900 58px 'Big Shoulders Stencil', sans-serif";
      g.fillText('Terminé', w / 2, h * 0.3);
    }
  }
  // profondeur des retours en arrière, une barre par image
  g.fillStyle = '#5fae6b';
  depths.forEach((d, i) => g.fillRect(w - 14 - (depths.length - i) * 2, 14, 1.5, 1 + d * 5));
}

function scenery(g: CanvasRenderingContext2D, l: LevelDef, prev: WorldView, cur: WorldView, mix: (a: Pose, b: Pose) => Pose, x: number, span: number): void {
  const poly = (pts: ArrayLike<number>) => {
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
    g.fill();
  };
  const at = (p: Pose, f: () => void) => {
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.a);
    f();
    g.restore();
  };
  for (const s of l.solids) {
    let near = false;
    for (let i = 0; i < s.pts.length; i += 2) if (Math.abs(s.pts[i] - x) < span * 3) near = true;
    if (!near) continue;
    g.fillStyle = SHADES[s.skin] ?? '#3d4f58';
    g.globalAlpha = s.ghost ? 0.4 : 1;
    poly(s.pts);
    g.globalAlpha = 1;
  }
  g.fillStyle = '#5fae6b';
  for (const c of l.checkpoints) g.fillRect(c.x - 0.05, c.y, 0.1, 3.2);
  g.fillStyle = '#dce4e0';
  for (let i = 0; i < 8; i++) if (i % 2) g.fillRect(l.finish.x, l.finish.y + (i * l.finish.h) / 8, 0.25, l.finish.h / 8);
  l.mechs.forEach((m, i) => {
    const a = prev.mechs[i];
    const b = cur.mechs[i];
    g.fillStyle = m.kind === 'plate' || m.kind === 'dyno' ? '#5fae6b' : 'hazard' in m && m.hazard ? '#a63d2a' : '#8a6f3e';
    if (m.kind === 'mover' || m.kind === 'rotor') at(mix(a.pose, b.pose), () => poly(m.shape));
    else if (m.kind === 'plate') at(b.pose, () => g.fillRect(-m.w / 2, 0, m.w, 0.12 - b.value * 0.08));
    else if (m.kind === 'seesaw') at(mix(a.pose, b.pose), () => g.fillRect((m.offset ?? 0) * m.len - m.len / 2, -0.11, m.len, 0.22));
    else if (m.kind === 'balance') for (const p of [mix(a.pose, b.pose), mix(a.pose2!, b.pose2!)]) at(p, () => g.fillRect(-m.w / 2, -0.2, m.w, 0.2));
    else if (m.kind === 'bridge') b.links!.forEach((k, j) => at(mix(a.links![j], k), () => g.fillRect(-0.5, -0.08, 1, 0.13)));
    else if (m.kind === 'pendulum') at(mix(a.pose, b.pose), () => disc(g, 0, 0, m.r));
    else if (m.kind === 'dyno') for (const s of [-1, 1]) disc(g, m.x + s * 0.3, m.y - 0.16, 0.22);
    else if (m.kind === 'hazard') {
      g.globalAlpha = 0.15 + b.value * 0.6;
      g.fillStyle = '#a63d2a';
      g.fillRect(m.x, m.y, m.w, m.h);
      g.globalAlpha = 1;
    }
  });
  g.fillStyle = '#8a6f3e';
  l.props.forEach((p, i) => at(mix(prev.props[i], cur.props[i]), () => (p.kind === 'barrel' || p.kind === 'ball' ? disc(g, 0, 0, p.w / 2) : g.fillRect(-p.w / 2, -(p.h ?? p.w) / 2, p.w, p.h ?? p.w))));
}

function disc(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function bike(g: CanvasRenderingContext2D, a: BikeView, b: BikeView, mix: (a: Pose, b: Pose) => Pose, paint: string, size: number): void {
  const rear = mix(a.rear, b.rear);
  const front = mix(a.front, b.front);
  const c = mix(a.chassis, b.chassis);
  g.lineCap = g.lineJoin = 'round';
  for (const p of [rear, front]) {
    g.fillStyle = '#0f171c';
    disc(g, p.x, p.y, GEO.rearR);
    g.strokeStyle = '#8fa3a8';
    g.lineWidth = 0.04;
    g.beginPath();
    for (const k of [0, 1, 2]) {
      const t = p.a + (k * Math.PI) / 3;
      g.moveTo(p.x - Math.cos(t) * 0.24, p.y - Math.sin(t) * 0.24);
      g.lineTo(p.x + Math.cos(t) * 0.24, p.y + Math.sin(t) * 0.24);
    }
    g.stroke();
  }
  g.save();
  g.translate(c.x, c.y);
  g.rotate(c.a);
  g.strokeStyle = '#8fa3a8';
  g.lineWidth = 0.09;
  g.beginPath();
  g.moveTo(GEO.rear.x, GEO.rear.y);
  g.lineTo(-0.1, 0);
  g.moveTo(GEO.front.x, GEO.front.y);
  g.lineTo(GEO.bars.x + 0.05, GEO.bars.y);
  g.stroke();
  g.fillStyle = '#26343b';
  g.fillRect(-0.28, -0.2 * size, 0.58, 0.36 * size);
  g.fillStyle = paint;
  g.beginPath();
  for (const [x, y] of [[-0.72, 0.36], [-0.2, 0.28], [0.08, 0.42], [0.42, 0.46], [0.34, 0.16], [-0.24, 0.12]]) g.lineTo(x, y);
  g.closePath();
  g.fill();
  g.restore();

  const limb = (p: Pose, len: number, r: number, color: string) => {
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.a);
    g.strokeStyle = color;
    g.lineWidth = r * 2;
    g.beginPath();
    g.moveTo(0, -len);
    g.lineTo(0, len);
    g.stroke();
    g.restore();
  };
  if (b.status === 'crashed' && b.ragdoll.length === 6) {
    const parts = b.ragdoll.map((p, i) => (a.ragdoll[i] ? mix(a.ragdoll[i], p) : p));
    limb(parts[4], 0.15, 0.07, '#26343b');
    limb(parts[5], 0.15, 0.06, '#26343b');
    limb(parts[0], 0.2, 0.13, paint);
    limb(parts[2], 0.1, 0.05, '#dce4e0');
    limb(parts[3], 0.1, 0.045, '#dce4e0');
    g.fillStyle = '#e6dfcf';
    disc(g, parts[1].x, parts[1].y, GEO.rider.headR);
    return;
  }
  const r = mix(a.rider, b.rider);
  const R = GEO.rider;
  g.save();
  g.translate(r.x, r.y);
  g.rotate(r.a);
  g.strokeStyle = '#26343b';
  g.lineWidth = 0.13;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0.2, 0.36);
  g.lineTo(R.hip.x, R.hip.y);
  g.stroke();
  g.strokeStyle = paint;
  g.lineWidth = 0.24;
  g.beginPath();
  g.moveTo(R.hip.x, R.hip.y);
  g.lineTo(R.shoulder.x, R.shoulder.y);
  g.stroke();
  g.strokeStyle = '#dce4e0';
  g.lineWidth = 0.09;
  g.beginPath();
  g.moveTo(R.shoulder.x, R.shoulder.y - 0.05);
  g.lineTo(0.46, 0.62);
  g.stroke();
  g.fillStyle = '#e6dfcf';
  disc(g, R.head.x, R.head.y, R.headR);
  g.restore();
}

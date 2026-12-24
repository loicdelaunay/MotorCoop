/**
 * Essai réel : deux pages Chromium, le vrai serveur de salons, une partie jouée par le pilote automatique.
 *   node src/client/dev/net-e2e.cjs [direct|relay|blocked|lag|cut|reload|twin|phone] [niveau]
 * Demande : npx tsx src/client/dev/net-server.ts 8791  et  npx vite --config src/client/dev/net.vite.config.ts
 */
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const mode = process.argv[2] ?? 'direct';
const level = process.argv[3] ?? 'docks-1';
const out = join(__dirname, '../../../tools/out/net');
mkdirSync(out, { recursive: true });
const PAGE = 'http://localhost:5315/dev/net.html';
const problems = [];

const until = async (f, what, ms = 20_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`délai dépassé : ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};
const check = (ok, what) => {
  console.log(`${ok ? '  ok ' : 'RATÉ '} ${what}`);
  if (!ok) problems.push(what);
};

(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'] });
  const viewport = mode === 'phone' ? { width: 844, height: 390 } : { width: 960, height: 620 };
  let first = null;
  const open = async (name, params) => {
    // un contexte par joueur : rien de partagé, comme deux appareils ; sauf « twin » : deux onglets du
    // même navigateur, le second ouvert par le premier, donc avec une copie de son sessionStorage
    const ctx = mode === 'twin' && first ? first.context() : await browser.newContext({ viewport });
    if (mode === 'relay') await ctx.addInitScript(() => delete window.RTCPeerConnection);
    // WebRTC présent, mais aucun chemin ne s'ouvre (pare-feu d'entreprise) : le relais prend la main à l'échéance
    if (mode === 'blocked') await ctx.addInitScript(() => (RTCPeerConnection.prototype.addIceCandidate = () => Promise.resolve()));
    if (mode === 'lag')
      // réseau lointain : 60 à 85 ms par trajet et 8 % d'entrées perdues, en plus de la vraie connexion
      await ctx.addInitScript(() => {
        const send = RTCDataChannel.prototype.send;
        let last = 0;
        RTCDataChannel.prototype.send = function (data) {
          const fast = this.label === 'entrees';
          if (fast && Math.random() < 0.08) return;
          let wait = 60 + Math.random() * 25;
          if (!fast) last = Math.max(last, performance.now() + wait);
          if (!fast) wait = last - performance.now();
          setTimeout(() => this.readyState === 'open' && send.call(this, data), wait);
        };
      });
    const page = mode === 'twin' && first
      ? (await Promise.all([ctx.waitForEvent('page'), first.evaluate(() => void window.open('about:blank'))]))[0]
      : await ctx.newPage();
    first ??= page;
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`console ${name} : ${m.text()}`));
    page.on('pageerror', (e) => problems.push(`exception ${name} : ${e.message}`));
    await page.goto(`${PAGE}?solo&bot&${params}`);
    return page;
  };
  const state = (p) =>
    p.evaluate(() => {
      const { room, session, frames } = window.netDemo;
      if (!room) return null;
      const s = room.state.value;
      const sorted = [...frames].sort((a, b) => a - b);
      return {
        step: s.step, code: s.code, me: s.me, transport: s.transport, rtt: s.rttMs, online: s.online, waiting: s.waiting, error: s.error,
        names: s.players.map((x) => x?.look.name ?? null),
        game: session && {
          tick: session.cur.tick, over: session.over, ended: session.ended, net: session.net, stats: session.stats,
          results: session.results(), tracks: session.tracks(), xs: session.cur.bikes.map((b) => b.chassis.x),
        },
        cpu: { mean: frames.reduce((a, b) => a + b, 0) / (frames.length || 1), p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0, max: sorted.at(-1) ?? 0 },
      };
    });

  try {
    const a = await open('hôte', `auto=host&level=${level}`);
    const { code } = await until(async () => ((await state(a))?.code ? state(a) : null), 'création du salon');
    console.log(`salon ${code}, mode ${mode}, niveau ${level}`);
    await a.screenshot({ path: join(out, `${mode}-attente.png`) });
    const t0 = Date.now();
    const b = await open('invité', `auto=${code}`);
    const pages = [a, b];
    const both = () => Promise.all(pages.map(state));
    await until(async () => (await both()).every((s) => s?.step === 'playing' && s.game), 'départ de la partie');
    console.log(`partie lancée ${Date.now() - t0} ms après l’ouverture de la page de l’invité`);
    const want = mode === 'relay' || mode === 'blocked' ? 'relay' : 'p2p';
    await until(async () => (await both()).every((s) => s.transport === want), `chemin ${want}`, 8000);
    check(true, `chemin ${want} des deux côtés`);

    await until(async () => (await both()).every((s) => s.game.tick > 480), 'cinq secondes de course', 40_000);
    await a.screenshot({ path: join(out, `${mode}-course-hote.png`) });
    await b.screenshot({ path: join(out, `${mode}-course-invite.png`) });

    if (mode === 'cut') {
      // le direct meurt sans prévenir : plus rien ne passe, mais aucun évènement « fermé »
      await Promise.all(pages.map((p) => p.evaluate(() => {
        const d = window.netDemo.room.direct;
        const { fast, ctl } = d.cur;
        for (const ch of [fast, ctl]) {
          ch.onmessage = null;
          ch.send = () => undefined;
        }
      })));
      const at = (await state(a)).game.tick;
      const t1 = Date.now();
      await until(async () => (await both()).every((s) => s.transport === 'relay'), 'bascule vers le relais');
      const now = await both();
      console.log(`bascule vue en ${Date.now() - t1} ms ; ${now[0].game.tick - at} ticks joués entre-temps`);
      check(now.every((s) => !s.game.ended), 'la partie survit à la perte du direct');
      const ws = await a.evaluate(() => (window.netDemo.room.sig.ws.close(), true));
      check(ws, 'coupure de la liaison au serveur chez l’hôte');
      const t2 = (await state(b)).game.tick;
      await until(async () => (await both()).every((s) => s.online && s.game.tick > t2 + 120), 'reprise après reconnexion');
      check(true, 'la partie reprend après reconnexion');
    }
    if (mode === 'reload' || mode === 'twin') {
      check((await state(a)).me === 0 && (await state(b)).me === 1, 'chacun sa place');
      await b.reload();
      await until(async () => (await state(a)).step !== 'playing' || (await state(a)).game === null || (await state(a)).game.ended, 'l’hôte apprend le départ');
      await until(async () => (await both()).every((s) => s && ['lobby', 'loading', 'playing'].includes(s.step)), 'retour de l’invité dans le même salon', 25_000);
      check((await state(b)).code === code && (await state(b)).me === 1, 'même salon, même place après rechargement');
      return;
    }

    if (level === 'docks-1') {
      await until(async () => (await both()).every((s) => s.game?.over), 'arrivée', 150_000);
      await a.waitForTimeout(700);
    } else await a.waitForTimeout(20_000);
    const [sa, sb] = await both();
    await a.screenshot({ path: join(out, `${mode}-fin-hote.png`) });
    await b.screenshot({ path: join(out, `${mode}-fin-invite.png`) });

    const n = Math.min(sa.game.tracks[0].length, sb.game.tracks[0].length);
    const cut = (s) => JSON.stringify(s.game.tracks.map((t) => t.slice(0, n)));
    check(n > 400 && cut(sa) === cut(sb), `mêmes entrées confirmées des deux côtés (${n} ticks)`);
    if (level === 'docks-1') check(JSON.stringify(sa.game.results) === JSON.stringify(sb.game.results), `mêmes résultats : ${JSON.stringify(sa.game.results)}`);
    check(sa.game.stats.desyncs + sb.game.stats.desyncs === 0, 'aucune empreinte divergente');
    for (const [name, s] of [['hôte', sa], ['invité', sb]]) {
      const { stats } = s.game;
      console.log(
        `  ${name} : ${s.transport}, aller-retour ${s.rtt} ms, délai ${stats.delay}, ${stats.ticks} ticks, ${stats.rollbacks} retours en arrière ` +
          `(${stats.replayed} ticks rejoués, ${stats.deepest} au pire), attente ${stats.stalledMs.toFixed(0)} ms, ` +
          `calcul par image ${s.cpu.mean.toFixed(2)} ms en moyenne, ${s.cpu.p95.toFixed(2)} ms au 95e centile, ${s.cpu.max.toFixed(1)} ms au pire`,
      );
    }
  } catch (e) {
    problems.push(e.message);
    for (const p of browser.contexts().flatMap((c) => c.pages())) {
      const s = await state(p).catch(() => null);
      console.log('  état :', JSON.stringify(s && { ...s, game: s.game && { tick: s.game.tick, ended: s.game.ended } }), await p.locator('.say').textContent().catch(() => ''));
    }
  } finally {
    await browser.close();
  }
  for (const p of problems) console.log(`PROBLÈME ${p}`);
  process.exit(problems.length ? 1 : 0);
})();

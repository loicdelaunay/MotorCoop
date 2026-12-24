/**
 * Plans d'interface, image par image : l'horloge de la page est simulée, donc animations CSS et JavaScript
 * avancent exactement d'une image à chaque capture.  node tools/film/ui.cjs <plan> [--still s…]
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const OUT = 'tools/out/film/';
const BASE = process.env.FILM_BASE ?? 'http://127.0.0.1:8793/moto-coop/';
const FPS = 60;
mkdirSync(OUT, { recursive: true });
const PLANS = {
  titre: {
    seconds: 5,
    css: '.title-menu, .title-foot, .title-shade { visibility: hidden !important }',
    zoom: [1.0, 1.05, '66% 36%'],
  },
  garage: {
    seconds: 6.2,
    gl: true,
    // tout débloqué, et le hasard fixé pour retrouver les mêmes tenues à chaque prise
    storage: { 'mc.progress': JSON.stringify(Object.fromEntries(['docks', 'foundry', 'skyline'].flatMap((w) => [1, 2, 3, 4].map((i) => [`${w}-${i}`, { best: 900, done: true, medal: 'gold' }])))) },
    open: async (page, tick) => { await page.getByRole('button', { name: /Garage/ }).click(); for (let i = 0; i < 60; i++) { await tick(50); await new Promise((r) => setTimeout(r, 60)); } },
    at: { 0.7: /Au hasard/, 1.5: /Au hasard/, 2.3: /Au hasard/, 3.1: /Au hasard/, 3.9: /Au hasard/, 4.7: /Au hasard/, 5.3: /Coup de gaz/ },
    caption: 'Ta moto, ta tenue, ton casque.',
    css: '.cap { position: fixed; left: 52px; bottom: 9.5vh; z-index: 99 } .cap span { font: 800 5.6vh/1.05 "Big Shoulders Stencil", sans-serif; color: #dce4e0; padding: .22em .62em .26em; background: #16232be8 }',
    zoom: [1, 1, '50% 50%'],
  },
  fin: {
    seconds: 7,
    css: '.title-menu, .title-foot { visibility: hidden !important } .film-fin { position: absolute; left: 5.2vw; top: 30vh; width: 38vw; color: #dce4e0; font-family: "Sofia Sans Semi Condensed", sans-serif } .film-fin h2 { font: 900 9.4vh/0.98 "Big Shoulders Stencil", sans-serif; margin: 0 0 3.2vh } .film-fin p { font-size: 3.5vh; line-height: 1.3; margin: 0 0 4.6vh; max-width: 27em } .film-fin b { display: inline-block; font-weight: 700; font-size: 3.6vh; background: #5fae6b; color: #10201a; padding: .42em .8em .48em }',
    html: '<div class="film-fin"><h2>À deux, ça<br>roule mieux.</h2><p>Dans ton navigateur : en ligne, en réseau local ou sur le même écran. Et tout seul, contre un fantôme.</p><b>loicdelaunay.com/moto-coop</b></div>',
    rows: ['.film-fin h2', '.film-fin p', '.film-fin b'],
    zoom: [1.05, 1.0, '66% 36%'],
  },
};
(async () => {
  const [id, ...rest] = process.argv.slice(2);
  const plan = PLANS[id];
  const b = await chromium.launch(plan.gl ? { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'] } : {});
  const page = await b.newPage({ viewport: { width: 1600, height: 900 } });
  await page.clock.install();
  if (plan.storage) await page.addInitScript((o) => { for (const [k, v] of Object.entries(o)) localStorage.setItem(k, v); let s = 20261224; Math.random = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648); }, plan.storage);
  await page.goto(BASE);
  const tick = async (ms) => {
    await page.clock.runFor(ms);
    await page.evaluate((d) => { window.__t = (window.__t ?? 0) + d; for (const a of document.getAnimations()) { a.pause(); a.currentTime = (a.__0 ??= 0) + (window.__t - (a.__s ??= window.__t)); } }, ms);
  };
  for (let i = 0; i < 40; i++) { await tick(50); await new Promise((r) => setTimeout(r, 40)); }
  if (rest[0] === 'dom') { console.log(await page.evaluate(() => [...document.querySelectorAll('#app *')].slice(0, 70).map((e) => `${e.tagName.toLowerCase()}.${String(e.className.baseVal ?? e.className).replace(/ /g, '.')}`).join('\n'))); await b.close(); return; }
  await page.addStyleTag({ content: plan.css });
  if (plan.open) await plan.open(page, tick);
  if (plan.caption) await page.evaluate((c) => document.body.insertAdjacentHTML('beforeend', `<div class="cap"><span>${c}</span></div>`), plan.caption);
  if (plan.html) await page.evaluate((h) => document.body.insertAdjacentHTML('beforeend', h), plan.html);
  const n = Math.round(plan.seconds * FPS);
  const still = rest[0] === '--still' ? rest.slice(1).map((s) => Math.round(Number(s) * FPS)) : null;
  const ff = still ? null : spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', `${OUT}${id}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await tick(1000 / FPS);
    for (const [t, name] of Object.entries(plan.at ?? {})) if (Math.round(Number(t) * FPS) === i) { await page.getByRole('button', { name }).click({ force: true }); for (let k = 0; k < 12; k++) await new Promise((r) => setTimeout(r, 60)); }
    if (still && !still.includes(i)) continue;
    const [z0, z1, o] = plan.zoom;
    await page.evaluate(([k, o]) => { document.body.style.transformOrigin = o; document.body.style.transform = `scale(${k})`; }, [z0 + (z1 - z0) * (i / n), o]);
    // les lignes du carton entrent l'une après l'autre
    if (plan.rows) await page.evaluate(([rows, t]) => rows.forEach((q, k) => { const p = 1 - (1 - Math.min(1, Math.max(0, (t - 0.5 - k * 0.45) / 0.5))) ** 3; const e = document.querySelector(q); e.style.opacity = p; e.style.transform = `translateX(${(1 - p) * -4}vw)`; }), [plan.rows, i / FPS]);
    const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (still) require('node:fs').writeFileSync(`${OUT}${id}-${i}.jpg`, buf);
    else if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  if (ff) { ff.stdin.end(); await new Promise((r) => ff.on('close', r)); }
  console.log(id, n, 'images', Math.round((Date.now() - t0) / 1000), 's');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });

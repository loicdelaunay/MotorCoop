/**
 * Tournage image par image. Serveur : npx vite --config src/client/dev/film.vite.config.ts --port 5320 --strictPort
 *   node tools/film/shoot.cjs scan <niveau> <ticks>        repère les bons moments d'une preuve
 *   node tools/film/shoot.cjs still <prise> <seconde>…     quelques images fixes d'une prise
 *   node tools/film/shoot.cjs shoot <prise>…               vidéo + bruitages dans tools/out/film/
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const OUT = 'tools/out/film/';
const [W, H, FPS] = [Number(process.env.FILM_W ?? 1920), Number(process.env.FILM_H ?? 1080), 60];
mkdirSync(OUT, { recursive: true });
const load = () => JSON.parse(readFileSync('tools/film/shots.json', 'utf8'));
const resolve = (s) => {
  if (s.proof) {
    const p = JSON.parse(readFileSync(s.proof.includes('/') ? s.proof : `tests/proofs/${s.proof}.json`, 'utf8'));
    s = { ...s, tracks: s.runs.flatMap((r) => p.runs[r].tracks), bikes: s.bikes };
  }
  return s;
};
(async () => {
  const [cmd, ...args] = process.argv.slice(2);
  const b = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'] });
  const page = await b.newPage({ viewport: { width: W, height: H } });
  page.on('pageerror', (e) => console.log('PAGE', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 200)));
  await page.goto('http://localhost:5320/dev/film.html');
  await page.waitForFunction(() => window.film?.ready, null, { timeout: 60000 });
  if (cmd === 'scan') {
    const p = JSON.parse(readFileSync(`tests/proofs/${args[0]}.json`, 'utf8'));
    for (const [bike, r] of Object.entries(p.runs)) {
      const out = await page.evaluate(([s, n]) => window.film.scan(s, n), [{ level: args[0], tracks: r.tracks, bikes: r.tracks.map(() => bike), looks: [], from: 0, seconds: 1 }, Number(args[1] ?? 9000)]);
      console.log('==', bike);
      for (const o of out) if (o.tick % 30 < 2 || o.ev.length) console.log(o.tick, o.bikes.map((k) => `${k.x},${k.y} ${k.a}° v${k.v}${k.air > 5 ? ` air${k.air}` : ''}${k.s === 'riding' ? '' : ' ' + k.s}`).join(' | '), o.ev.join(' '));
    }
  } else if (cmd === 'still') {
    // « still a,b,c 0.5 2 » : les mêmes instants de plusieurs prises
    const times = args.slice(1).map(Number);
    for (const id of args[0].split(',')) {
    const s = resolve(load()[id]);
    await page.evaluate((x) => window.film.load(x, 8), s);
    let n = 0;
    for (const t of times) {
      const to = Math.round(t * FPS);
      await page.evaluate((k) => window.film.skip(k), to - n);
      n = to;
      await page.screenshot({ path: `${OUT}${id}-${t}.jpg`, type: 'jpeg', quality: 88 });
    }
    }
  } else if (cmd === 'shoot') {
    for (const id of args) {
      const t0 = Date.now();
      const s = resolve(load()[id]);
      writeFileSync(`${OUT}${id}.pcm`, Buffer.from(await page.evaluate((x) => window.film.sound(x), s), 'base64'));
      const t1 = Date.now();
      await page.evaluate((x) => window.film.load(x), s);
      const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', `${OUT}${id}.pcm`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest', `${OUT}${id}.mov`], { stdio: ['pipe', 'inherit', 'inherit'] });
      const n = Math.round(s.seconds * FPS);
      for (let i = 0; i < n; i++) {
        await page.evaluate(() => window.film.frame());
        const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
        if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      }
      ff.stdin.end();
      await new Promise((r) => ff.on('close', r));
      console.log(`${id} : ${n} images en ${((Date.now() - t1) / 1000).toFixed(0)} s (son ${((t1 - t0) / 1000).toFixed(0)} s)`);
    }
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });

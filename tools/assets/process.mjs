/**
 * Transforme les sorties brutes (tools/out/raw) en fichiers du jeu (public/assets + manifest.json).
 *   node tools/assets/process.mjs          tout
 *   node tools/assets/process.mjs sheet    planche-contact des variantes dans tools/out/sheet-*.png
 *   node tools/assets/process.mjs only bike pilot    seulement ces dossiers ; le reste du manifeste est conservé
 * Le choix des variantes est dans tools/assets/picks.json : { "obj/crate": 1, "bike/puce-body": null (= rejetée) }.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { IMAGES } from './catalog.mjs';
import { PIECES } from './pieces.mjs';

const RAW = new URL('../out/raw/', import.meta.url).pathname;
const OUT = new URL('../../public/assets/', import.meta.url).pathname;
const picks = existsSync(new URL('./picks.json', import.meta.url)) ? JSON.parse(readFileSync(new URL('./picks.json', import.meta.url), 'utf8')) : {};
const find = (it, v) => ['png', 'jpg'].map((e) => `${RAW}${it.dir}__${it.name}__${v}.${e}`).find(existsSync);

/** plus grand côté livré, en pixels */
const SIZE = { obj: 512, bike: 768, pilot: 512, ui: 1344, tex: 512, bg: 2048 };
const BIG = { 'obj/crane': 1100, 'obj/gantry': 1100, 'obj/scaffolding': 800, 'obj/floodlight': 700, 'obj/lamp': 640, 'ui/title': 2688, 'ui/garage': 2688 };

const load = async (file) => {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { d: data, w: info.width, h: info.height };
};
const img = ({ d, w, h }) => sharp(Buffer.from(d.buffer, d.byteOffset, d.length), { raw: { width: w, height: h, channels: 4 } });

/** Efface les résidus d'alpha quasi nuls et renvoie la boîte englobante. */
function clean(p) {
  let x0 = p.w, y0 = p.h, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++, i += 4) {
      if (p.d[i + 3] < 16) { p.d[i] = p.d[i + 1] = p.d[i + 2] = p.d[i + 3] = 0; continue; }
      if (p.d[i + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  return x1 < 0 ? null : { left: Math.max(0, x0 - 2), top: Math.max(0, y0 - 2), width: Math.min(p.w, x1 + 3) - Math.max(0, x0 - 2), height: Math.min(p.h, y1 + 3) - Math.max(0, y0 - 2) };
}
/** Sépare les panneaux vert pur : calque gris à teinter, et base où le vert est neutralisé. */
function splitPaint(p) {
  const paint = Buffer.alloc(p.d.length);
  let n = 0;
  for (let i = 0; i < p.d.length; i += 4) {
    const r = p.d[i], g = p.d[i + 1], b = p.d[i + 2], a = p.d[i + 3];
    const m = Math.max(r, b);
    const k = a ? Math.max(0, Math.min(1, (g - m - 14) / Math.max(30, g * 0.42))) : 0;
    if (k <= 0) continue;
    if (k > 0.5) n++;
    // luminosité du panneau, recentrée : le vert plein (0,255,0) devient un gris clair, les ombres restent
    const lum = Math.min(255, Math.round((g / 255) * 205 + (m / 255) * 120));
    paint[i] = paint[i + 1] = paint[i + 2] = lum;
    paint[i + 3] = Math.round(a * k);
    const grey = Math.round((r + b) / 2 + (g - m) * 0.25);
    p.d[i] = Math.round(r * (1 - k) + grey * k);
    p.d[i + 1] = Math.round(Math.min(g, m + 8) * (1 - k) + grey * k);
    p.d[i + 2] = Math.round(b * (1 - k) + grey * k);
  }
  return n > p.w * p.h * 0.004 ? { d: paint, w: p.w, h: p.h } : null;
}
/** Rend une texture raccordable : fondu avec elle-même décalée d'une demi-période, sur une bande. */
function seamless(p) {
  const { d, w, h } = p;
  const pass = (src, horizontal) => {
    const out = Buffer.from(src);
    const N = horizontal ? w : h, band = Math.round(N * 0.16);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const t = horizontal ? x : y;
        const e = Math.min(t, N - 1 - t);
        if (e >= band) continue;
        const k = 0.5 * (1 - Math.cos((Math.PI * e) / band)); // 0 au bord → 1 à l'intérieur
        const o = (t + (N >> 1)) % N;
        const j = horizontal ? (y * w + o) * 4 : (o * w + x) * 4;
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) out[i + c] = Math.round(src[i + c] * k + src[j + c] * (1 - k));
      }
    return out;
  };
  // le décalage d'une demi-période d'une image est continu au bord : le fondu devient raccordable
  return { d: pass(pass(d, true), false), w, h };
}

const mode = process.argv[2];
if (mode === 'sheet') {
  const dirs = [...new Set(IMAGES.map((i) => i.dir))];
  for (const dir of dirs) {
    const items = IMAGES.filter((i) => i.dir === dir);
    const wide = dir === 'bg';
    const W = wide ? 900 : 300, H = wide ? 230 : 300, cols = wide ? 2 : 6, label = 22;
    const cells = [];
    for (const it of items) for (const v of [0, 1]) { const f = find(it, v); if (f) cells.push({ it, v, f }); }
    const per = wide ? 24 : 24;
    for (let pg = 0; pg * per < cells.length; pg++) {
      const part = cells.slice(pg * per, (pg + 1) * per);
      const rows = Math.ceil(part.length / cols);
      const comp = [];
      for (let k = 0; k < part.length; k++) {
        const { it, v, f } = part[k];
        const x = (k % cols) * W, y = Math.floor(k / cols) * (H + label);
        comp.push({ input: await sharp(f).resize(W - 6, H - 6, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(), left: x + 3, top: y + label });
        comp.push({ input: Buffer.from(`<svg width="${W}" height="${label}"><text x="4" y="16" font-size="15" font-family="sans-serif" fill="#fff">${it.name} #${v}</text></svg>`), left: x, top: y });
      }
      await sharp({ create: { width: cols * W, height: rows * (H + label), channels: 4, background: '#6a5a78' } }).composite(comp).png().toFile(new URL(`../out/sheet-${dir}-${pg}.png`, import.meta.url).pathname);
      console.log(`sheet-${dir}-${pg}.png : ${part.length}`);
    }
  }
  process.exit(0);
}

const only = mode === 'only' ? process.argv.slice(3) : null;
const manifest = only ? JSON.parse(readFileSync(OUT + 'manifest.json', 'utf8')) : { images: {}, music: {} };
for (const it of IMAGES) {
  const key = `${it.dir}/${it.name}`;
  if (only && !only.includes(it.dir)) continue;
  if (picks[key] === null) continue;
  const file = find(it, picks[key] ?? 0) ?? find(it, 1 - (picks[key] ?? 0));
  if (!file) { console.log('manquante', key); continue; }
  await mkdir(OUT + it.dir, { recursive: true });
  const side = BIG[key] ?? SIZE[it.dir];
  let p = await load(file);
  const meta = {};
  const save = async (q, box, suffix, quality, max = side) => {
    let s = img(q);
    if (box) s = s.extract(box);
    const buf = await s.toBuffer({ resolveWithObject: true }).then(({ data, info }) =>
      sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).webp({ quality, alphaQuality: 90, effort: 5 }).toBuffer({ resolveWithObject: true }));
    await writeFile(`${OUT}${key}${suffix}.webp`, buf.data);
    return buf.info;
  };
  let info;
  if (PIECES[key]) {
    // planche composée : ni recadrée ni réduite, ses pièces sont repérées en pixels par le jeu
    p = await PIECES[key]((v, from = key) => load(find(IMAGES.find((o) => `${o.dir}/${o.name}` === from), v)));
    const paint = splitPaint(p);
    clean(p);
    info = await save(p, null, '', 88, 2048);
    await save(paint, null, '.paint', 88, 2048);
    meta.paint = true;
  } else if (it.tile) {
    p = seamless(p);
    info = await save(p, null, '', 78);
    meta.tile = true;
  } else if (it.dir === 'bg' && it.alpha) {
    // calque : on garde toute la largeur, on coupe le vide en haut et en bas
    const box = clean(p);
    info = await save(p, { left: 0, width: p.w, top: box.top, height: box.height }, '', 74);
    meta.strip = true;
  } else if (it.alpha) {
    const paint = it.dir === 'bike' || it.dir === 'pilot' ? splitPaint(p) : null;
    const box = clean(p);
    info = await save(p, box, '', 86);
    if (paint) {
      await save(paint, box, '.paint', 86);
      meta.paint = true;
    }
  } else info = await save(p, null, '', 76);
  manifest.images[key] = { w: info.width, h: info.height, ...meta };
}

// ── Musiques : silences coupés, niveau homogène (-16 LUFS), 128 kb/s ──
await mkdir(OUT + 'music', { recursive: true });
const raws = existsSync(RAW) && !only ? await readdir(RAW) : [];
for (const f of raws.filter((n) => /^music-[a-z]+-\d+\.mp3$/.test(n))) {
  const [, name, v] = f.match(/^music-([a-z]+)-(\d+)\.mp3$/);
  if (name === 'clip' || Number(v) !== (picks[`music/${name}`] ?? 0)) continue;
  const jingle = name === 'victory' || name === 'defeat';
  const trim = 'silenceremove=start_periods=1:start_threshold=-48dB,areverse,silenceremove=start_periods=1:start_threshold=-48dB,areverse';
  // jingles : on garde un extrait [début, fin] en secondes, choisi sur l'enveloppe sonore
  const [from, to] = picks[`cut/${name}`] ?? [0, 8];
  const cut = jingle ? `,atrim=${from}:${to},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=${to - from - 0.8}:d=0.8` : '';
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', RAW + f, '-af', `${trim}${cut},loudnorm=I=-16:TP=-1.5:LRA=11`, '-ar', '44100', '-b:a', '128k', '-map_metadata', '-1', `${OUT}music/${name}.mp3`]);
  const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', `${OUT}music/${name}.mp3`]).toString());
  manifest.music[name] = { duration: Math.round(duration * 100) / 100, loop: !jingle };
}
await writeFile(OUT + 'manifest.json', JSON.stringify(manifest, null, 1) + '\n');
console.log(Object.keys(manifest.images).length, 'images,', Object.keys(manifest.music).length, 'musiques');

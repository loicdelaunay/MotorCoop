/**
 * Génération des assets sur Vertex AI.
 *   GCP_PROJECT=… GCS_BUCKET=… node tools/assets/vertex.mjs test|submit|status|fetch|music
 * Jeton : variable GCP_TOKEN, ou injecté par le proxy de l'environnement (rien à régler).
 * Les sorties brutes vont dans tools/out/ (ignoré par git) puis `node tools/assets/process.mjs`.
 */
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { IMAGES, MUSIC, JINGLES } from './catalog.mjs';

const P = process.env.GCP_PROJECT;
const B = process.env.GCS_BUCKET ?? `${P}-motorcoop`;
if (!P) throw new Error('GCP_PROJECT manquant');
const OUT = new URL('../out/', import.meta.url).pathname;
const VX = `https://aiplatform.googleapis.com/v1/projects/${P}/locations/global`;
const GCS = 'https://storage.googleapis.com';
const MODEL = 'gemini-nano-banana-3';
const VARIANTS = 2;
// Tarifs officiels (USD). Plafond demandé : 25 €.
const PRICE = { batch1k: 0.0168, live1k: 0.0336, live2k: 0.0504, song: 0.08, clip: 0.04 };
const BUDGET_USD = 26;

await mkdir(OUT + 'raw', { recursive: true });
const ledgerFile = OUT + 'depenses.jsonl';
export const spent = async () => {
  if (!existsSync(ledgerFile)) return 0;
  return (await readFile(ledgerFile, 'utf8')).trim().split('\n').filter(Boolean).reduce((s, l) => s + JSON.parse(l).usd, 0);
};
const charge = async (what, usd) => {
  const total = (await spent()) + usd;
  if (total > BUDGET_USD) throw new Error(`plafond atteint : ${total.toFixed(2)} $`);
  await appendFile(ledgerFile, JSON.stringify({ what, usd, at: new Date().toISOString() }) + '\n');
  console.log(`dépense estimée : +${usd.toFixed(3)} $ (total ${total.toFixed(2)} $)`);
};

export async function api(url, init = {}, raw = false) {
  const headers = { ...(init.headers ?? {}) };
  if (process.env.GCP_TOKEN) headers.Authorization = `Bearer ${process.env.GCP_TOKEN}`;
  const r = await fetch(url, { ...init, headers });
  if (!r.ok) throw new Error(`${r.status} ${url}\n${(await r.text()).slice(0, 900)}`);
  return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
}
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const imageRequest = (it, size = '1K') => ({
  contents: [{ role: 'user', parts: [...(it.refs ?? []), { text: it.prompt }] }],
  generationConfig: {
    responseModalities: ['IMAGE'],
    imageConfig: { aspectRatio: it.ratio, imageSize: size, background: it.alpha ? 'transparent' : 'opaque' },
  },
});
export async function saveImage(resp, file) {
  const parts = resp.candidates?.[0]?.content?.parts ?? [];
  const img = parts.find((p) => p.inlineData && !p.thought);
  if (!img) return false;
  await writeFile(`${file}.${img.inlineData.mimeType.includes('png') ? 'png' : 'jpg'}`, Buffer.from(img.inlineData.data, 'base64'));
  return true;
}

const cmd = process.argv[2];
if (cmd === 'test') {
  const it = IMAGES.find((i) => i.name === (process.argv[3] ?? 'crate'));
  const r = await api(`${VX}/publishers/google/models/${MODEL}:generateContent`, json(imageRequest(it)));
  await charge(`test ${it.name}`, PRICE.live1k);
  console.log(await saveImage(r, `${OUT}raw/test-${it.name}`), r.usageMetadata);
} else if (cmd === 'live') {
  // quelques retouches sans attendre un lot : plein tarif, variante suivante
  for (const key of process.argv.slice(3)) {
    const it = IMAGES.find((i) => `${i.dir}/${i.name}` === key);
    if (!it) throw new Error(`inconnue : ${key}`);
    const r = await api(`${VX}/publishers/google/models/${MODEL}:generateContent`, json(imageRequest(it, process.env.SIZE ?? '1K')));
    let v = 0;
    while (['png', 'jpg'].some((e) => existsSync(`${OUT}raw/${it.dir}__${it.name}__${v}.${e}`))) v++;
    console.log(key, v, await saveImage(r, `${OUT}raw/${it.dir}__${it.name}__${v}`));
    await charge(`direct ${key}`, process.env.SIZE === '2K' ? PRICE.live2k : PRICE.live1k);
  }
} else if (cmd === 'upscale') {
  // agrandit la variante retenue d'une illustration en 2K, même cadrage : <clé> <variante>
  const [key, v] = process.argv.slice(3);
  const it = IMAGES.find((i) => `${i.dir}/${i.name}` === key);
  const src = ['jpg', 'png'].map((e) => `${OUT}raw/${it.dir}__${it.name}__${v}.${e}`).find(existsSync);
  const body = {
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType: src.endsWith('png') ? 'image/png' : 'image/jpeg', data: (await readFile(src)).toString('base64') } }] }], // l'agrandissement refuse tout texte
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { imageSize: '2K', task: 'UPSCALE' } },
  };
  const r = await api(`${VX}/publishers/google/models/${MODEL}:generateContent`, json(body));
  await charge(`agrandissement ${key}`, PRICE.live2k);
  console.log(key, await saveImage(r, `${OUT}raw/${it.dir}__${it.name}__2k`));
} else if (cmd === 'submit') {
  const only = process.argv.slice(3);
  const items = only.length ? IMAGES.filter((i) => only.includes(`${i.dir}/${i.name}`)) : IMAGES;
  const lines = [];
  const keys = [];
  for (const it of items)
    for (let v = 0; v < VARIANTS; v++) {
      keys.push(`${it.dir}__${it.name}__${v}`);
      lines.push(JSON.stringify({ key: `${it.dir}__${it.name}__${v}`, request: imageRequest(it) }));
    }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const obj = `batch/${stamp}/requests.jsonl`;
  await charge(`batch ${keys.length} images`, keys.length * PRICE.batch1k);
  await api(`${GCS}/upload/storage/v1/b/${B}/o?uploadType=media&name=${encodeURIComponent(obj)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/jsonl' },
    body: lines.join('\n') + '\n',
  });
  const job = await api(`${VX}/batchPredictionJobs`, json({
    displayName: `motorcoop-${stamp}`,
    model: `publishers/google/models/${MODEL}`,
    inputConfig: { instancesFormat: 'jsonl', gcsSource: { uris: [`gs://${B}/${obj}`] } },
    outputConfig: { predictionsFormat: 'jsonl', gcsDestination: { outputUriPrefix: `gs://${B}/batch/${stamp}/out` } },
  }));
  await appendFile(OUT + 'jobs.jsonl', JSON.stringify({ name: job.name, prefix: `batch/${stamp}/out`, keys }) + '\n');
  console.log(job.name, job.state);
} else if (cmd === 'status' || cmd === 'fetch') {
  const jobs = (await readFile(OUT + 'jobs.jsonl', 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  for (const j of jobs) {
    const s = await api(`https://aiplatform.googleapis.com/v1/${j.name}`);
    console.log(j.name.split('/').pop(), s.state, s.completionStats ?? '', s.error ?? '', s.startTime ?? '');
    if (cmd !== 'fetch' || j.fetched) continue;
    const ls = await api(`${GCS}/storage/v1/b/${B}/o?prefix=${encodeURIComponent(j.prefix)}`);
    for (const o of ls.items ?? []) {
      if (!o.name.endsWith('.jsonl')) continue;
      const bytes = await api(`${GCS}/storage/v1/b/${B}/o/${encodeURIComponent(o.name)}?alt=media`, {}, true);
      const byPrompt = new Map(IMAGES.map((i) => [i.prompt, i]));
      const count = new Map();
      // plusieurs centaines de Mo de base64 : on découpe les lignes dans le tampon, pas dans une chaîne
      for (let from = 0; from < bytes.length; ) {
        let to = bytes.indexOf(10, from);
        if (to < 0) to = bytes.length;
        const line = bytes.toString('utf8', from, to).trim();
        from = to + 1;
        if (!line) continue;
        const row = JSON.parse(line);
        // la clé n'est pas toujours renvoyée : on retombe sur le texte du prompt
        let key = row.key;
        if (!key) {
          const it = byPrompt.get(row.request?.contents?.[0]?.parts?.at(-1)?.text);
          if (!it) continue;
          const n = count.get(it) ?? 0;
          count.set(it, n + 1);
          key = `${it.dir}__${it.name}__${n}`;
        }
        const ok = row.response && (await saveImage(row.response, `${OUT}raw/${key}`));
        if (!ok) console.log('ÉCHEC', key, JSON.stringify(row.status ?? row.error ?? row.response?.candidates?.[0]?.finishReason ?? '').slice(0, 200));
      }
    }
  }
} else if (cmd === 'music') {
  const only = process.argv.slice(3);
  const all = [...Object.entries(MUSIC).map(([k, p]) => [k, p, 'lyria-3-pro-preview', PRICE.song]), ...Object.entries(JINGLES).map(([k, p]) => [k, p, 'lyria-3-clip-preview', PRICE.clip])];
  for (const [k, prompt, model, usd] of all) {
    if (only.length && !only.includes(k)) continue;
    let v = 0;
    while (existsSync(`${OUT}raw/music-${k}-${v}.mp3`)) v++;
    try {
      const r = await api(`${VX.replace('/v1/', '/v1beta1/')}/interactions`, json({ model, input: [{ type: 'user_input', content: [{ type: 'text', text: prompt }] }] }));
      const audio = (r.steps ?? r.outputs ?? []).flatMap((s) => s.content ?? [s]).find((c) => c.type === 'audio' && c.data);
      if (!audio) throw new Error(JSON.stringify(r).slice(0, 600));
      await writeFile(`${OUT}raw/music-${k}-${v}.mp3`, Buffer.from(audio.data, 'base64'));
      await charge(`musique ${k}`, usd);
    } catch (e) {
      console.log('ÉCHEC', k, String(e).slice(0, 700));
    }
  }
}

/**
 * MediaPipe côté worker : chargement, suivi en direct, recherche sur photo, segmentation.
 * Seul ce fichier connaît la bibliothèque ; il est importé dynamiquement, à l'ouverture de la cabine.
 */
import type { FaceLandmarker, WasmFileset } from '@mediapipe/tasks-vision';
import { guardedFetch } from './guard';
import { LANDMARKS } from './topology';

/** Tailles réelles des fichiers : les octets comptés sont décompressés, l'en-tête du serveur ne suffit pas. */
const FILES = {
  wasm: { path: 'wasm/vision_wasm_module_internal.wasm', size: 13_793_942 },
  landmarker: { path: 'face_landmarker.task', size: 3_758_596 },
  person: { path: 'selfie_segmenter.tflite', size: 249_537 },
  multiclass: { path: 'selfie_multiclass.tflite', size: 16_371_837 },
} as const;
type FileId = keyof typeof FILES;

/** Classes de selfie_multiclass : fond, cheveux, peau du corps, peau du visage, vêtements, accessoires. */
const KEEP_CLASSES = { hair: 1, body: 2, face: 3, other: 5 } as const;

export interface Mask {
  kind: 'multiclass' | 'person';
  size: { w: number; h: number };
  /** 0..1 : appartient à la tête (peau du visage, cheveux, barbe, lunettes) */
  head: Float32Array;
  /** 0..1 : peau du corps (cou), à écarter ; absent avec le petit modèle */
  body?: Float32Array;
}

type Bytes = Uint8Array<ArrayBuffer>;

export class Vision {
  private files = new Map<string, Bytes>();
  private downloads = new Map<FileId, Promise<Bytes>>();
  private landmarker: FaceLandmarker | null = null;
  private lib: typeof import('@mediapipe/tasks-vision') | null = null;
  private mode: 'VIDEO' | 'IMAGE' = 'VIDEO';
  private lastTime = 0;
  private tasks = 0;
  private readonly nativeFetch = self.fetch.bind(self);
  delegate: 'GPU' | 'CPU' = 'CPU';

  constructor(
    private readonly base: string,
    private readonly onProgress: (value: number) => void,
    onBlocked: (url: string) => void,
  ) {
    self.fetch = guardedFetch(this.nativeFetch, { origin: new URL(base).origin, files: this.files, onBlocked });
  }

  private url(id: FileId): string {
    return new URL(FILES[id].path, this.base).href;
  }

  private download(id: FileId, onBytes?: (n: number) => void): Promise<Bytes> {
    let p = this.downloads.get(id);
    if (!p) {
      p = (async () => {
        const res = await this.nativeFetch(this.url(id));
        if (!res.ok || !res.body) throw new Error(`${FILES[id].path} : HTTP ${res.status}`);
        // un serveur qui renvoie la page d'accueil pour un fichier absent répond 200 : autant le dire clairement
        if (res.headers.get('content-type')?.includes('text/html')) throw new Error(`${FILES[id].path} : fichier absent du serveur`);
        const chunks: Uint8Array[] = [];
        let n = 0;
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          n += value.byteLength;
          onBytes?.(n);
        }
        const out = new Uint8Array(n);
        let o = 0;
        for (const c of chunks) {
          out.set(c, o);
          o += c.byteLength;
        }
        return out;
      })();
      // un échec réseau ne doit pas condamner la tentative suivante
      p.catch(() => this.downloads.delete(id));
      this.downloads.set(id, p);
    }
    return p;
  }

  /**
   * Le chargeur wasm dépose sa fabrique dans une variable globale que la bibliothèque consomme une fois.
   * Or un module déjà importé ne se réexécute pas : un fragment différent par tâche force une nouvelle
   * exécution, sans nouveau téléchargement (le cache HTTP ignore le fragment).
   */
  private fileset(): WasmFileset {
    return { wasmLoaderPath: new URL(`wasm/vision_wasm_module_internal.js#${++this.tasks}`, this.base).href, wasmBinaryPath: this.url('wasm') };
  }

  async load(cpuOnly: boolean): Promise<void> {
    const total = FILES.wasm.size + FILES.landmarker.size;
    const got = { wasm: 0, landmarker: 0 };
    // les derniers % sont pour la compilation et la mise en route du modèle
    const report = () => this.onProgress(Math.min(0.94, ((got.wasm + got.landmarker) / total) * 0.94));
    const [lib, wasm, model] = await Promise.all([
      import('@mediapipe/tasks-vision'),
      this.download('wasm', (n) => ((got.wasm = n), report())),
      this.download('landmarker', (n) => ((got.landmarker = n), report())),
    ]);
    this.lib = lib;
    this.files.set(this.url('wasm'), wasm);
    const create = (delegate: 'GPU' | 'CPU') =>
      lib.FaceLandmarker.createFromOptions(this.fileset(), {
        // la bibliothèque peut garder ou vider le tampon : on lui donne sa propre copie
        baseOptions: { modelAssetBuffer: model.slice(), delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
      });
    if (!cpuOnly && hasRealGpu()) {
      try {
        this.landmarker = await create('GPU');
        // certains pilotes n'échouent qu'à la première image : on l'essaie tout de suite
        const probe = await createImageBitmap(new ImageData(64, 64));
        this.landmarker.detectForVideo(probe, ++this.lastTime);
        probe.close();
        this.delegate = 'GPU';
      } catch (e) {
        console.info('[face] GPU inutilisable, calcul sur le processeur', e);
        this.landmarker?.close();
        this.landmarker = null;
      }
    }
    if (!this.landmarker) {
      this.landmarker = await create('CPU');
      this.delegate = 'CPU';
    }
    this.onProgress(1);
    // le détourage se télécharge pendant que le joueur se cadre ; sans lui, on détoure à partir des points
    void this.download('person')
      .then(() => this.download('multiclass'))
      .catch(() => undefined);
  }

  private async setMode(mode: 'VIDEO' | 'IMAGE'): Promise<FaceLandmarker> {
    if (!this.landmarker) throw new Error('IA non chargée');
    if (this.mode !== mode) {
      await this.landmarker.setOptions({ runningMode: mode });
      this.mode = mode;
    }
    return this.landmarker;
  }

  /** Suivi en direct. Les points sont en pixels de l'image reçue. */
  async track(frame: ImageBitmap, time: number): Promise<Float32Array | null> {
    const lm = await this.setMode('VIDEO');
    // MediaPipe exige des horodatages strictement croissants, même après un changement de caméra
    this.lastTime = Math.max(this.lastTime + 1, Math.round(time));
    const r = lm.detectForVideo(frame, this.lastTime);
    return toPixels(r.faceLandmarks[0], 0, 0, frame.width, frame.height);
  }

  /**
   * Cherche le visage dans une photo. Le détecteur est fait pour les selfies : s'il ne trouve rien
   * à pleine image, on ajoute une marge (visage trop gros) puis on balaie des recadrages (trop petit).
   */
  async find(photo: ImageBitmap): Promise<Float32Array | null> {
    const lm = await this.setMode('IMAGE');
    const [w, h] = [photo.width, photo.height];
    const side = Math.min(w, h);
    const areas: { x: number; y: number; w: number; h: number }[] = [
      { x: 0, y: 0, w, h },
      { x: -w * 0.3, y: -h * 0.3, w: w * 1.6, h: h * 1.6 },
    ];
    for (const k of [0.7, 0.42]) {
      const s = side * k;
      const nx = Math.ceil((w - s) / (s * 0.5)) + 1;
      const ny = Math.ceil((h - s) / (s * 0.5)) + 1;
      const row: { x: number; y: number; w: number; h: number }[] = [];
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) row.push({ x: ((w - s) * i) / Math.max(1, nx - 1), y: ((h - s) * j) / Math.max(1, ny - 1), w: s, h: s });
      // du centre vers les bords : le visage est le plus souvent au milieu
      const far = (a: { x: number; y: number }) => Math.hypot(a.x + s / 2 - w / 2, a.y + s / 2 - h / 2);
      areas.push(...row.sort((a, b) => far(a) - far(b)).slice(0, 24));
    }
    for (const a of areas) {
      const k = Math.min(1, 1024 / Math.max(a.w, a.h));
      const c = new OffscreenCanvas(Math.max(2, Math.round(a.w * k)), Math.max(2, Math.round(a.h * k)));
      const g = c.getContext('2d')!;
      g.fillStyle = '#808080';
      g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high';
      g.setTransform(c.width / a.w, 0, 0, c.height / a.h, (-a.x * c.width) / a.w, (-a.y * c.height) / a.h);
      g.drawImage(photo, 0, 0);
      const bmp = c.transferToImageBitmap();
      try {
        const pts = toPixels(lm.detect(bmp).faceLandmarks[0], a.x, a.y, a.w, a.h);
        if (pts) return pts;
      } finally {
        bmp.close();
      }
    }
    return null;
  }

  /** Masque de la tête, ou null si aucun modèle de détourage n'est disponible. */
  async segment(image: ImageBitmap): Promise<Mask | null> {
    if (!this.lib) return null;
    // le modèle précis pèse 16 Mo : on l'attend un peu, puis on se contente du petit
    const patience = new Promise<null>((r) => setTimeout(() => r(null), 6000));
    const big = await Promise.race([this.download('multiclass').catch(() => null), patience]);
    const kind = big ? 'multiclass' : 'person';
    const model = big ?? (await this.download('person').catch(() => null));
    if (!model) return null;
    // toujours sur CPU : une seule image à traiter, et la relecture GPU des masques varie selon les pilotes.
    // La tâche est créée puis fermée aussitôt : chacune garde sinon sa propre mémoire wasm.
    const seg = await this.lib.ImageSegmenter.createFromOptions(this.fileset(), {
      baseOptions: { modelAssetBuffer: model.slice(), delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
    try {
      let out: Mask | null = null;
      seg.segment(image, (r) => {
        const m = r.confidenceMasks;
        if (!m?.length) return;
        const size = { w: m[0].width, h: m[0].height };
        const copy = (i: number) => m[i].getAsFloat32Array().slice();
        if (kind === 'person' || m.length < 6) {
          out = { kind: 'person', size, head: copy(m.length - 1) };
          return;
        }
        const head = copy(KEEP_CLASSES.face);
        const hair = m[KEEP_CLASSES.hair].getAsFloat32Array();
        const other = m[KEEP_CLASSES.other].getAsFloat32Array();
        for (let i = 0; i < head.length; i++) head[i] = Math.min(1, head[i] + hair[i] + other[i]);
        out = { kind: 'multiclass', size, head, body: copy(KEEP_CLASSES.body) };
      });
      return out;
    } finally {
      seg.close();
    }
  }
}

function toPixels(lm: { x: number; y: number; z: number }[] | undefined, x: number, y: number, w: number, h: number): Float32Array | null {
  if (!lm || lm.length < LANDMARKS) return null;
  const out = new Float32Array(LANDMARKS * 3);
  // z est à l'échelle de la largeur de l'image, comme x
  for (let i = 0; i < LANDMARKS; i++) out.set([x + lm[i].x * w, y + lm[i].y * h, lm[i].z * w], i * 3);
  return out;
}

/** Un « GPU » émulé par le processeur (SwiftShader, llvmpipe) est plus lent que la version CPU. */
function hasRealGpu(): boolean {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    if (!gl) return false;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

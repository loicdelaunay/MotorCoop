/** Import d'une photo depuis l'appareil. Le fichier est lu sur place, rien n'est envoyé. */

export type PhotoProblem = 'type' | 'heavy' | 'unreadable' | 'tiny';
export class PhotoError extends Error {
  constructor(readonly problem: PhotoProblem) {
    super(problem);
  }
}
/** au-delà, un téléphone peut manquer de mémoire en décodant */
const MAX_BYTES = 40 * 1024 * 1024;
export const MAX_SIDE = 2048;

export async function readPhoto(file: Blob): Promise<ImageBitmap> {
  // certains systèmes laissent le type vide (HEIC sous Windows) : on tente alors le décodage
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError('type');
  if (file.size > MAX_BYTES) throw new PhotoError('heavy');
  let bmp: ImageBitmap;
  try {
    // « from-image » applique l'orientation EXIF : les photos de téléphone arrivent souvent couchées
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PhotoError('unreadable');
  }
  if (Math.min(bmp.width, bmp.height) < 96) {
    bmp.close();
    throw new PhotoError('tiny');
  }
  const k = MAX_SIDE / Math.max(bmp.width, bmp.height);
  if (k >= 1) return bmp;
  try {
    const small = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: 'high' });
    bmp.close();
    return small;
  } catch {
    // réduction non prise en charge : la grande image marche aussi, en plus lent
    return bmp;
  }
}

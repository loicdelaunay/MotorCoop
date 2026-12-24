/** Accès à la webcam et traduction des erreurs du navigateur en conseils. */

export type CameraProblem = 'insecure' | 'unsupported' | 'denied' | 'missing' | 'busy' | 'lost' | 'unknown';

export class CameraError extends Error {
  constructor(readonly problem: CameraProblem) {
    super(problem);
  }
}

export function cameraProblem(e: unknown): CameraProblem {
  if (e instanceof CameraError) return e.problem;
  switch ((e as { name?: string } | null)?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotSupportedError':
      return 'unsupported';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'unknown';
  }
}

export interface Camera {
  stream: MediaStream;
  deviceId: string;
  /** caméra côté écran : l'aperçu se montre en miroir */
  mirror: boolean;
  /** autres caméras utilisables, noms connus une fois l'accès accordé */
  devices: { id: string; label: string }[];
}

export const stopStream = (s: MediaStream | null | undefined): void => s?.getTracks().forEach((t) => t.stop());

/**
 * Ouvre la caméra, ou rend null si on n'en veut plus. Entre le clic et l'image il se passe une seconde, davantage
 * si le navigateur demande l'autorisation : `wanted` est relu dès que l'appareil s'allume, et on le rend aussitôt
 * si le joueur a changé d'onglet ou d'étape. Son voyant ne doit jamais rester allumé derrière son dos.
 */
export async function openCamera(deviceId: string | undefined, wanted: () => boolean): Promise<Camera | null> {
  // sans HTTPS (ou localhost), le navigateur retire purement et simplement l'API
  if (!window.isSecureContext) throw new CameraError('insecure');
  const media = navigator.mediaDevices as MediaDevices | undefined;
  if (!media?.getUserMedia) throw new CameraError('unsupported');
  const size = { width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30, max: 30 } };
  let stream: MediaStream;
  try {
    stream = await media.getUserMedia({ audio: false, video: deviceId ? { ...size, deviceId: { exact: deviceId } } : { ...size, facingMode: 'user' } });
  } catch (e) {
    // une caméra débranchée ou capricieuse : on retente sans exigence avant d'abandonner
    if ((e as { name?: string }).name !== 'OverconstrainedError') throw new CameraError(cameraProblem(e));
    stream = await media.getUserMedia({ audio: false, video: true }).catch((e2: unknown) => {
      throw new CameraError(cameraProblem(e2));
    });
  }
  const track = stream.getVideoTracks()[0];
  const s = track?.getSettings() ?? {};
  const list = wanted() ? await media.enumerateDevices().catch(() => [] as MediaDeviceInfo[]) : [];
  if (!wanted()) {
    stopStream(stream);
    return null;
  }
  return {
    stream,
    deviceId: s.deviceId ?? '',
    mirror: s.facingMode !== 'environment',
    devices: list.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label })),
  };
}

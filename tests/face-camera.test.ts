import { afterEach, describe, expect, it, vi } from 'vitest';
import { openCamera } from '../src/client/face/camera';

/** Fausse webcam : `during` s'exécute pendant l'ouverture, `listing` pendant l'énumération des appareils. */
function webcam(o: { during?: () => void; listing?: () => void } = {}) {
  const track = { stop: vi.fn(), getSettings: () => ({ deviceId: 'cam', facingMode: 'user' }) };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => {
        o.during?.();
        return stream;
      },
      enumerateDevices: async () => {
        o.listing?.();
        return [{ kind: 'videoinput', deviceId: 'cam', label: 'Webcam' }];
      },
    },
  });
  return track;
}

afterEach(() => vi.unstubAllGlobals());

describe('ouverture de la caméra', () => {
  it('rend la caméra tant que le joueur la veut', async () => {
    const track = webcam();
    const cam = await openCamera(undefined, () => true);
    expect(cam?.devices).toEqual([{ id: 'cam', label: 'Webcam' }]);
    expect(track.stop).not.toHaveBeenCalled();
  });

  // changer d'onglet pendant la seconde d'ouverture laissait le voyant allumé jusqu'au retour du joueur
  it("l'éteint aussitôt si le joueur est parti pendant l'ouverture", async () => {
    let here = true;
    const track = webcam({ during: () => (here = false) });
    expect(await openCamera(undefined, () => here)).toBeNull();
    expect(track.stop).toHaveBeenCalled();
  });

  it("l'éteint aussi s'il part pendant l'énumération des appareils", async () => {
    let here = true;
    const track = webcam({ listing: () => (here = false) });
    expect(await openCamera(undefined, () => here)).toBeNull();
    expect(track.stop).toHaveBeenCalled();
  });
});

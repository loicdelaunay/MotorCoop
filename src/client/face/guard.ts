/**
 * Garde réseau du worker d'IA.
 *
 * MediaPipe Tasks envoie par défaut à Google des mesures d'utilisation (système, version, latences),
 * toutes les minutes et à la fermeture. Nous promettons au joueur que rien ne sort de son appareil :
 * dans ce worker, une requête qui ne vise pas l'origine du jeu reçoit une réponse vide et ne part pas.
 * C'est une liste d'autorisation, pas une liste noire : une mise à jour de la bibliothèque qui
 * changerait d'adresse resterait bloquée.
 */
export interface GuardOptions {
  origin: string;
  /** fichiers déjà téléchargés, servis depuis la mémoire (chaque tâche MediaPipe redemande le wasm) */
  files?: Map<string, Uint8Array<ArrayBuffer>>;
  /** appelé pour chaque requête refusée (diagnostic et tests) */
  onBlocked?: (url: string) => void;
}

export function guardedFetch(real: typeof fetch, o: GuardOptions): typeof fetch {
  return async (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, o.origin);
    if (url.origin !== o.origin) {
      o.onBlocked?.(url.href);
      return new Response(null, { status: 204 });
    }
    const local = o.files?.get(url.href);
    if (local) return new Response(local, { headers: { 'content-type': url.pathname.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } });
    return real(input, init);
  };
}

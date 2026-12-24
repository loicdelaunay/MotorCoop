/** Seau à jetons par visiteur : autorise une rafale, puis un débit régulier. En mémoire seulement. */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    /** taille de la rafale */
    private readonly burst: number,
    private readonly perMinute: number,
    /** au-delà, les plus anciens visiteurs sont oubliés : la mémoire reste bornée pendant une attaque */
    private readonly maxKeys = 5_000,
  ) {}

  /** Renvoie 0 si la requête passe, sinon le nombre de secondes à attendre. */
  take(key: string, now = performance.now()): number {
    const rate = this.perMinute / 60_000;
    const b = this.buckets.get(key);
    const tokens = b ? Math.min(this.burst, b.tokens + (now - b.at) * rate) : this.burst;
    const ok = tokens >= 1;
    // réinsérer place la clé en fin de Map : le début contient toujours les visiteurs les plus anciens
    this.buckets.delete(key);
    this.buckets.set(key, { tokens: ok ? tokens - 1 : tokens, at: now });
    if (this.buckets.size > this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);
    return ok ? 0 : Math.ceil((1 - tokens) / rate / 1000);
  }
}

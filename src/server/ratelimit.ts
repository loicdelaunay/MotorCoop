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

  private tokens(key: string, now: number): number {
    const b = this.buckets.get(key);
    return b ? Math.min(this.burst, b.tokens + ((now - b.at) * this.perMinute) / 60_000) : this.burst;
  }

  /** Renvoie 0 si la requête passe, sinon le nombre de secondes à attendre. `cost` ne dépasse jamais la rafale. */
  take(key: string, now = performance.now(), cost = 1): number {
    const tokens = this.tokens(key, now);
    const ok = tokens >= cost;
    // réinsérer place la clé en fin de Map : le début contient toujours les visiteurs les plus anciens
    this.buckets.delete(key);
    this.buckets.set(key, { tokens: ok ? tokens - cost : tokens, at: now });
    if (this.buckets.size > this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);
    return ok ? 0 : Math.ceil(((cost - tokens) * 60) / this.perMinute);
  }

  /** Ce que le visiteur a pris récemment et qui ne lui est pas encore rendu. */
  used(key: string, now = performance.now()): number {
    return this.burst - this.tokens(key, now);
  }
}

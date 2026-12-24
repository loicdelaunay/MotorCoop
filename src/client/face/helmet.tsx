/**
 * Casque simplifié vu de face, pour juger le visage dans son contexte avant de le garder.
 * Volontairement neutre (ni jaune ni bleu : couleurs des joueurs) ; le vrai casque se choisit au garage.
 */
export function Helmeted({ src, alt = '' }: { src: string | null; alt?: string }) {
  return (
    <svg class="fb-helmet" viewBox="-12 -19 124 124" role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
      <defs>
        <radialGradient id="fb-shell" cx="0.34" cy="0.2" r="0.95">
          <stop offset="0" stop-color="#fbf7ec" />
          <stop offset="0.38" stop-color="#dcd4c2" />
          <stop offset="0.78" stop-color="#a39c8d" />
          <stop offset="1" stop-color="#6f6c65" />
        </radialGradient>
        <linearGradient id="fb-peak" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#4a5a62" />
          <stop offset="1" stop-color="#1c272e" />
        </linearGradient>
        <linearGradient id="fb-stripe" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#c25a41" />
          <stop offset="1" stop-color="#87301f" />
        </linearGradient>
      </defs>
      {/* doublure et sangle, derrière le visage */}
      <path d="M9 72C2 40 8 -2 50 -2s48 42 41 74l-7 9H16z" fill="#12191e" />
      <path d="M17 74C21 87 35 96 50 96S79 87 83 74" fill="none" stroke="#1b2329" stroke-width="4" />
      {src && <image href={src} x="0" y="0" width="100" height="100" preserveAspectRatio="none" />}
      {/* ombre portée du casque sur le front et les tempes */}
      <path d="M15 76C11 50 15 33.500 24 26.500 37 22 63 22 76 26.500 85 33.500 89 50 85 76l-3.500-1C84 53 81 38 73 32 60 28.500 40 28.500 27 32 19 38 16 53 18.500 75z" fill="#0b1114" opacity="0.42" />
      {/* coque */}
      <path
        d="M8 77C-3 45 2 9 27 -7.500 40 -15.500 60 -15.500 73 -7.500 98 9 103 45 92 77c-.6 2-6 3-7.500 1C88 54 86 36.500 76 27.500 63 23 37 23 24 27.500 14 36.500 12 54 15.500 78 14 80 8.600 79 8 77z"
        fill="url(#fb-shell)"
        stroke="#10181d"
        stroke-width="2"
      />
      <path d="M44 -13.200C48 -13.800 52 -13.800 56 -13.200L57.400 24.600C52.500 24.200 47.500 24.200 42.600 24.600z" fill="url(#fb-stripe)" />
      {/* jonc de caoutchouc */}
      <path d="M15.500 77.500C12 54 14 37 24 28 37 23.500 63 23.500 76 28 86 37 88 54 84.500 77.500" fill="none" stroke="#1d262b" stroke-width="3.200" stroke-linecap="round" />
      {/* visière courte */}
      <path d="M18 20C29 9 71 9 82 20l1 5.500C68 17.500 32 17.500 17 25.500z" fill="url(#fb-peak)" stroke="#10181d" stroke-width="1.800" stroke-linejoin="round" />
      <path d="M22 19.500C34 12.200 66 12.200 78 19.500" fill="none" stroke="#7f8f96" stroke-width="1" opacity="0.7" />
      <circle cx="10" cy="56" r="3.200" fill="#4b5a62" stroke="#10181d" stroke-width="1.200" />
      <circle cx="90" cy="56" r="3.200" fill="#4b5a62" stroke="#10181d" stroke-width="1.200" />
    </svg>
  );
}

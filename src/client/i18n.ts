import { signal } from '@preact/signals';

export type Lang = 'fr' | 'en';
type Dict = Record<string, string>;

const dicts: Record<Lang, Dict> = { fr: {}, en: {} };
const initial = (): Lang => {
  try {
    const s = localStorage.getItem('mc.lang');
    if (s === 'fr' || s === 'en') return s;
  } catch {
    /* stockage indisponible */
  }
  return 'fr';
};
export const lang = signal<Lang>(initial());
export function setLang(l: Lang): void {
  lang.value = l;
  document.documentElement.lang = l;
  try {
    localStorage.setItem('mc.lang', l);
  } catch {
    /* tant pis */
  }
}
/**
 * Chaque module enregistre ses textes avec son préfixe (« hud.go », « garage.save »…).
 * Une clé absente dans une langue est signalée en développement.
 */
export function register(texts: Record<Lang, Dict>): void {
  Object.assign(dicts.fr, texts.fr);
  Object.assign(dicts.en, texts.en);
}
/** Traduit et remplace {nom}. Lit le signal de langue : les composants Preact se mettent à jour seuls. */
export function t(key: string, vars?: Record<string, string | number>): string {
  const s = dicts[lang.value][key] ?? dicts.fr[key];
  if (s === undefined) {
    console.warn(`[i18n] texte manquant : ${key}`);
    return key;
  }
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
/** Champ bilingue des niveaux : { fr, en } */
export const tr = (v: { fr: string; en: string }): string => v[lang.value];
/** Clés présentes dans une seule langue (utilisé par les tests). */
export const missingKeys = (): string[] => [
  ...Object.keys(dicts.fr).filter((k) => !(k in dicts.en)).map((k) => `en:${k}`),
  ...Object.keys(dicts.en).filter((k) => !(k in dicts.fr)).map((k) => `fr:${k}`),
];

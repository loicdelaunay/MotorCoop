import { lang } from '../../i18n';

/** Les panneaux des niveaux sont écrits en français ; certains donnent une consigne, donc ils se traduisent. */
const EN: Record<string, string> = {
  'QUAI 1': 'QUAY 1',
  LEVAGE: 'LIFTING',
  'PARC B': 'YARD B',
  DOUCEMENT: 'SLOW DOWN',
  'ATTENDS LA GRUE': 'WAIT FOR THE CRANE',
  'TIENS LA PLAQUE': 'HOLD THE PLATE',
  VÉRIN: 'JACK',
  'POUSSE LE TOURET': 'PUSH THE SPOOL',
  'À DEUX': 'TOGETHER',
  GRUE: 'CRANE',
  'LAMINOIR 2': 'ROLLING MILL 2',
  BOBINES: 'COILS',
  'COULÉE 4': 'POUR 4',
  'BOBINES 12 T': 'COILS 12 T',
  'POCHE 7': 'LADLE 7',
  BALANCE: 'SCALES',
  'VANNE 3': 'VALVE 3',
  'GRANDE HALLE': 'GREAT HALL',
  'MONTE-CHARGE': 'HOIST',
  'CHANTIER INTERDIT': 'KEEP OUT',
  'ATTENTION AU VIDE': 'MIND THE DROP',
  'SOL GLISSANT': 'SLIPPERY',
  'DÉMOLITION EN COURS': 'DEMOLITION',
  'ASCENSEUR EN PANNE': 'LIFT OUT OF ORDER',
  'UNE MOTO EN LEST': 'ONE BIKE AS BALLAST',
  'À DEUX, PUIS VITE': 'TOGETHER, THEN FAST',
  'DERNIER ÉTAGE': 'TOP FLOOR',
  'DEUX MOTOS À BORD': 'TWO BIKES ON BOARD',
  HÉLIPORT: 'HELIPAD',
};
export const translated = (s: string): boolean => s.toUpperCase() in EN;
/** Texte d'un panneau dans la langue du jeu, en capitales. Un simple marquage sans traduction reste tel quel. */
export const signText = (s: string): string => {
  const t = s.toUpperCase();
  return lang.value === 'en' ? (EN[t] ?? t) : t;
};

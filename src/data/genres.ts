export interface GenreDefinition {
  id: string;
  labelEs: string;
  labelEn: string;
  query: string;
  matchTerms: string[];
  featured?: boolean;
}

export const ALL_GENRES: readonly GenreDefinition[] = [
  // 6 géneros principales (directamente debajo de Inicio)
  {
    id: 'reggaeton',
    labelEs: 'Reggaetón',
    labelEn: 'Reggaeton',
    query: 'reggaeton exitos',
    matchTerms: ['reggaeton', 'reggaetón', 'regueton', 'reguetón', 'perreo', 'urbano'],
    featured: true,
  },
  {
    id: 'pop',
    labelEs: 'Pop',
    labelEn: 'Pop',
    query: 'pop latino exitos',
    matchTerms: ['pop', 'electropop', 'synthpop', 'latin pop'],
    featured: true,
  },
  {
    id: 'rap',
    labelEs: 'Rap',
    labelEn: 'Rap',
    query: 'rap hip hop',
    matchTerms: ['rap', 'hip hop', 'hip-hop', 'boom bap', 'freestyle', 'tiradera'],
    featured: true,
  },
  {
    id: 'romantica',
    labelEs: 'Romántica',
    labelEn: 'Romantic',
    query: 'baladas romanticas',
    matchTerms: ['romantica', 'romántica', 'balada', 'bolero', 'love', 'lenta', 'romantico'],
    featured: true,
  },
  {
    id: 'remix',
    labelEs: 'Remix',
    labelEn: 'Remix',
    query: 'remix dj extended',
    matchTerms: ['remix', 'edit', 'mashup', 'extended', 'club mix', 'bootleg', 'vip', 'version'],
    featured: true,
  },
  {
    id: 'colaboraciones',
    labelEs: 'Colaboraciones',
    labelEn: 'Collaborations',
    query: 'feat colaboracion latino',
    matchTerms: ['feat', 'ft.', 'ft ', ' x ', ' & ', 'bzrp', 'session', 'remix'],
    featured: true,
  },
  // Resto de géneros (16)
  {
    id: 'trap',
    labelEs: 'Trap',
    labelEn: 'Trap',
    query: 'trap latino',
    matchTerms: ['trap', 'drill', 'malianteo'],
  },
  {
    id: 'dembow',
    labelEs: 'Dembow',
    labelEn: 'Dembow',
    query: 'dembow dominicano',
    matchTerms: ['dembow', 'rd', 'dominicano'],
  },
  {
    id: 'salsa',
    labelEs: 'Salsa',
    labelEn: 'Salsa',
    query: 'salsa clasica',
    matchTerms: ['salsa', 'timba', 'guaguanco', 'son montuno'],
  },
  {
    id: 'bachata',
    labelEs: 'Bachata',
    labelEn: 'Bachata',
    query: 'bachata exitos',
    matchTerms: ['bachata', 'amargue'],
  },
  {
    id: 'merengue',
    labelEs: 'Merengue',
    labelEn: 'Merengue',
    query: 'merengue bailable',
    matchTerms: ['merengue', 'mambo', 'tipico'],
  },
  {
    id: 'cumbia',
    labelEs: 'Cumbia',
    labelEn: 'Cumbia',
    query: 'cumbia sonidera chicha',
    matchTerms: ['cumbia', 'chicha', 'villera', 'sonidera', 'guaracha'],
  },
  {
    id: 'vallenato',
    labelEs: 'Vallenato',
    labelEn: 'Vallenato',
    query: 'vallenato clasico',
    matchTerms: ['vallenato', 'acordeon', 'paseo'],
  },
  {
    id: 'electronica',
    labelEs: 'Electrónica',
    labelEn: 'Electronic',
    query: 'electronica house edm',
    matchTerms: ['electronica', 'electrónica', 'edm', 'house', 'techno', 'dance', 'electro', 'tech house'],
  },
  {
    id: 'afro-house',
    labelEs: 'Afro House',
    labelEn: 'Afro House',
    query: 'afro house',
    matchTerms: ['afro house', 'afrohouse', 'afrobeat', 'afrobeats'],
  },
  {
    id: 'amapiano',
    labelEs: 'Amapiano',
    labelEn: 'Amapiano',
    query: 'amapiano mix',
    matchTerms: ['amapiano', 'log drum'],
  },
  {
    id: 'rnb',
    labelEs: 'R&B',
    labelEn: 'R&B',
    query: 'r&b soul',
    matchTerms: ['r&b', 'rnb', 'soul', 'neo soul'],
  },
  {
    id: 'rock',
    labelEs: 'Rock',
    labelEn: 'Rock',
    query: 'rock en espanol clasico',
    matchTerms: ['rock', 'punk', 'metal', 'grunge', 'alt rock'],
  },
  {
    id: 'indie',
    labelEs: 'Indie',
    labelEn: 'Indie',
    query: 'indie alternativo',
    matchTerms: ['indie', 'alternativo', 'alternative', 'dream pop'],
  },
  {
    id: 'regional',
    labelEs: 'Regional',
    labelEn: 'Regional',
    query: 'regional mexicano corridos',
    matchTerms: ['regional', 'banda', 'norteño', 'norteno', 'corrido', 'sierreño', 'ranchera', 'mariachi'],
  },
  {
    id: 'lofi',
    labelEs: 'Lo-Fi',
    labelEn: 'Lo-Fi',
    query: 'lofi chill beats',
    matchTerms: ['lo-fi', 'lofi', 'chillhop', 'instrumental', 'study'],
  },
  {
    id: 'clasica',
    labelEs: 'Clásica',
    labelEn: 'Classical',
    query: 'musica clasica piano',
    matchTerms: ['clasica', 'clásica', 'classical', 'piano', 'sinfonica', 'orquesta'],
  },
];

export const FEATURED_GENRES = ALL_GENRES.filter((g) => g.featured);
export const EXTRA_GENRES = ALL_GENRES.filter((g) => !g.featured);

export function findGenreById(id?: string): GenreDefinition {
  if (!id) return ALL_GENRES[0];
  return ALL_GENRES.find((g) => g.id === id) || ALL_GENRES[0];
}

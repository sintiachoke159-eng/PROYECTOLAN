export type ArtistRejectionCategory =
  | 'empty'
  | 'placeholder'
  | 'mix_or_compilation'
  | 'channel_or_pack'
  | 'generic_genre'
  | 'url_or_watermark'
  | 'numeric_or_symbols'
  | 'too_long';

export type ArtistValidationCategory = 'valid' | ArtistRejectionCategory;

export interface ArtistValidationResult {
  isValid: boolean;
  normalizedName: string;
  category: ArtistValidationCategory;
  reasonEs: string;
  reasonEn: string;
  /** Primary artist extracted when the raw string looks like a collaboration (e.g. "A ft. B"). */
  suggestedPrimaryArtist?: string;
}

/**
 * Verified real artist/project names that could otherwise look ambiguous to generic heuristics
 * (e.g., single-letter stage names, DJ prefixes, or regional tropical/cumbia group names).
 */
const VERIFIED_ARTIST_ALLOWLIST = new Set([
  '2pac',
  'v',
  'dj nelson',
  'chicha fusion',
  'chicha libre',
  'explosión cumbiera',
  'explosion cumbiera',
  'super cumbia chicha sureños',
  'super cumbia chicha surenos',
  'amigo de artistas',
  'w sound',
  'un poco de ruido',
  'juan luis guerra 4.40',
  'calibre 50',
  'piso 21',
  'plan b',
  'dmx',
  'tini',
  'jhayco',
  'xxxtentacion',
  'pinky sd',
  'tobal mj',
  'lucho ssj',
  'milo j',
  'c. tangana',
  'j. balvin',
  'j alvarez',
  'n.e.r.d',
  'u2',
  'ac/dc',
  '50 cent',
  '6ix9ine',
  '5 seconds of summer',
  'one direction',
  'maroon 5',
  'blink-182',
  'green day',
  'daft punk',
  'the weeknd',
  'the beatles',
  'los angeles azules',
  'los tigres del norte',
  'los tucanes de tijuana',
  'los cadetes de linares',
  'los invasores de nuevo león',
  'los invasores de nuevo leon',
  'banda el recodo de cruz lizárraga',
  'banda el recodo de cruz lizarraga',
  'ramon ayala y sus bravos del norte',
  'el gran saico y su nueva generacion',
  'vico y su grupo karicia',
  'cliver y su grupo coralí',
  'cliver y su grupo corali',
]);

/**
 * Explicit non-artist entries identified as compilations, DJ pack channels, or volume mixes.
 */
const KNOWN_NON_ARTISTS: Record<string, { category: ArtistRejectionCategory; reasonEs: string; reasonEn: string }> = {
  'mix chicha ecuatoriana': {
    category: 'mix_or_compilation',
    reasonEs: 'Es un título de mix o recopilación, no un artista.',
    reasonEn: 'Compilation or mix title, not an artist.',
  },
  'chicha power ec': {
    category: 'channel_or_pack',
    reasonEs: 'Es un canal/plataforma de packs y remixes, no un artista.',
    reasonEn: 'Channel/platform for DJ packs and remixes, not an artist.',
  },
  'chicha one': {
    category: 'mix_or_compilation',
    reasonEs: 'Es un nombre de volumen o recopilación promocional, no un artista.',
    reasonEn: 'Promotional volume or compilation label, not an artist.',
  },
};

const PLACEHOLDER_NAMES = new Set([
  'archivo local',
  'local file',
  'local',
  'audio local',
  'unknown',
  'unknown artist',
  'artista desconocido',
  'desconocido',
  'sin artista',
  'no artist',
  'ninguno',
  'none',
  'n/a',
  'na',
  'null',
  'undefined',
  'untitled',
  'sin titulo',
  'sin título',
  'track',
  'tracks',
  'pista',
  'pistas',
  'audio',
  'audios',
  'song',
  'songs',
  'cancion',
  'canción',
  'canciones',
  'archivo',
  'archivos',
  'file',
  'files',
  'mp3',
  'wav',
  'flac',
  'm4a',
  'ogg',
  'aac',
  'varios',
  'varios artistas',
  'various',
  'various artists',
  'va',
  'v.a.',
  'v/a',
  'variado',
  'variados',
  'artista',
  'artistas',
  'artist',
  'artists',
  'cantante',
  'singer',
  'band',
  'banda',
  'grupo',
  'agrupacion',
  'agrupación',
  'orquesta',
  'duo',
  'dúo',
  'dj',
  'djs',
  'mc',
  'user',
  'admin',
  'test',
  'prueba',
  'demo',
  'sample',
  'samples',
  'temp',
  'otros',
  'other',
  'misc',
  'miscellaneous',
  'carpeta',
  'nueva carpeta',
  'new folder',
  'folder',
  'descargas',
  'downloads',
  'musica',
  'música',
  'music',
  'biblioteca',
  'library',
  'favoritas',
  'favoritos',
  'favorites',
  'drck',
  'drck evento',
  'album',
  'álbum',
  'single',
  'sencillo',
  'sencillos',
  'cd',
  'disc',
  'disco',
]);

const GENERIC_GENRE_TOKENS = new Set([
  'salsa',
  'bachata',
  'merengue',
  'cumbia',
  'chicha',
  'tecnocumbia',
  'sanjuanito',
  'sanjuanitos',
  'reggaeton',
  'reggaetón',
  'regueton',
  'reguetón',
  'reggae',
  'trap',
  'hip',
  'hop',
  'hiphop',
  'hip-hop',
  'rap',
  'pop',
  'rock',
  'metal',
  'punk',
  'indie',
  'jazz',
  'blues',
  'soul',
  'funk',
  'disco',
  'house',
  'techno',
  'trance',
  'edm',
  'electronica',
  'electrónica',
  'electronic',
  'electro',
  'dubstep',
  'dnb',
  'lofi',
  'lo-fi',
  'ambient',
  'chill',
  'chillout',
  'instrumental',
  'instrumentales',
  'karaoke',
  'acapella',
  'beats',
  'beat',
  'base',
  'bases',
  'intro',
  'outro',
  'jingle',
  'jingles',
  'sfx',
  'efecto',
  'efectos',
  'sonido',
  'sonidos',
  'ringtone',
  'tono',
  'tonos',
  'alarma',
  'alarm',
  'podcast',
  'entrevista',
  'noticia',
  'noticias',
  'audiolibro',
  'audiobook',
  'balada',
  'baladas',
  'bolero',
  'boleros',
  'ranchera',
  'rancheras',
  'nortena',
  'norteña',
  'norteno',
  'norteño',
  'corrido',
  'corridos',
  'grupera',
  'grupero',
  'mariachi',
  'vallenato',
  'cuarteto',
  'folklore',
  'folclore',
  'latin',
  'latina',
  'latino',
  'latinos',
  'urbano',
  'urbana',
  'oldies',
  'clasico',
  'clásico',
  'clasicos',
  'clásicos',
  'clasica',
  'clásica',
  'retro',
  'romantico',
  'romántico',
  'romantica',
  'romántica',
  'romanticas',
  'románticas',
  'bailable',
  'bailables',
  'fiesta',
  'party',
  'club',
  'navidad',
  'villancicos',
  'boda',
  'bodas',
  'cumpleanos',
  'cumpleaños',
  'quinceanera',
  'quinceañera',
  'carnaval',
  'ecuatoriana',
  'ecuatoriano',
  'peruana',
  'peruano',
  'colombiana',
  'colombiano',
  'mexicana',
  'mexicano',
  'argentina',
  'argentino',
  'boliviana',
  'boliviano',
  'chilena',
  'chileno',
  'dominicana',
  'dominicano',
  'boricua',
  'verano',
  'viejo',
  'vieja',
  'viejos',
  'viejas',
  'nuevo',
  'nueva',
  'nuevos',
  'nuevas',
  'mix',
  'hits',
  'exitos',
  'éxitos',
  'power',
  'fusion',
  'fusión',
  'one',
  'ec',
  'pe',
  'co',
  'mx',
  'ar',
  'bo',
  'cl',
  'rd',
  'pr',
  'dj',
  'top',
  'best',
  'all',
  'stars',
  'hd',
  'hq',
  'vip',
]);

const MIX_OR_COMPILATION_REGEX =
  /^(mix|megamix|remix|remixes|mashup|medley|popurri|popurrí|enganchado|enganche|compilado|compilación|compilacion|compilation|recopilacion|recopilación|playlist|pack|packs|non[\s-]?stop|dj\s*set|live\s*set|hora\s*loca|lo\s+mejor\s+de|best\s+of|top\s+\d+|hits\s+de|exitos\s+de|éxitos\s+de|musica\s+para|música\s+para|para\s+bailar|para\s+fiesta|para\s+entrenar|coleccion|colección)\b/i;

const EMBEDDED_COMPILATION_REGEX =
  /\b(megamix|mix\s+\d{4}|non[\s-]?stop|dj\s*set|live\s*set|hora\s*loca|varios\s+artistas|various\s+artists|lo\s+mejor\s+de|best\s+of|vol\.?\s*\d+|volume\s*\d+|cd\s*\d+|disc\s*\d+|disco\s*\d+|parte?\s*\d+|recopilacion|recopilación|compilacion|compilación|compilation)\b/i;

const URL_OR_WATERMARK_REGEX =
  /(https?:\/\/|www\.|\.(com|net|org|io|es|mx|ec|ar|co|info|xyz|mp3|wav|m4a|ogg|flac|aac|opus|webm)\b|y2mate|mp3juices|spotdown|spotify-downloader|snaptube|savetube|ssyoutube|convert2mp3|youtube|youtu\.be|tiktok|soundcloud|telegram|whatsapp|audiomack|official\s+audio|official\s+video|video\s+oficial|audio\s+oficial|lyric\s+video|320\s*kbps|downloader)/i;

const CHANNEL_OR_PACK_REGEX =
  /\b(packs?\s+(dj|musical|de\s+m)|cursos?\s+para\s+dj|remix\s*pack|extended\s*pack|dj\s+pool|promo\s+only|canal\s+oficial|youtube\s+channel)\b/i;

const TRACK_PREFIX_REGEX = /^(track|pista|audio|song|cancion|canción|file|archivo)[\s._-]*\d+$/i;

const FEAT_SPLIT_REGEX = /\s+(?:feat\.?|ft\.?|featuring|con)\s+/i;

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeArtistCandidate(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .trim();
}

export function isValidArtistName(rawName: string): boolean {
  return analyzeArtistCandidate(rawName).isValid;
}

export function analyzeArtistCandidate(rawName: string): ArtistValidationResult {
  const normalizedName = normalizeArtistCandidate(rawName || '');
  if (!normalizedName) {
    return {
      isValid: false,
      normalizedName: '',
      category: 'empty',
      reasonEs: 'Nombre vacío.',
      reasonEn: 'Empty name.',
    };
  }

  const lower = normalizedName.toLowerCase();
  const plain = stripDiacritics(lower);

  if (VERIFIED_ARTIST_ALLOWLIST.has(lower) || VERIFIED_ARTIST_ALLOWLIST.has(plain)) {
    return {
      isValid: true,
      normalizedName,
      category: 'valid',
      reasonEs: 'Artista verificado.',
      reasonEn: 'Verified artist.',
    };
  }

  const knownNonArtist = KNOWN_NON_ARTISTS[lower] || KNOWN_NON_ARTISTS[plain];
  if (knownNonArtist) {
    return {
      isValid: false,
      normalizedName,
      category: knownNonArtist.category,
      reasonEs: knownNonArtist.reasonEs,
      reasonEn: knownNonArtist.reasonEn,
    };
  }

  if (PLACEHOLDER_NAMES.has(lower) || PLACEHOLDER_NAMES.has(plain)) {
    return {
      isValid: false,
      normalizedName,
      category: 'placeholder',
      reasonEs: 'Etiqueta genérica o desconocida, no es un artista.',
      reasonEn: 'Generic or unknown placeholder, not an artist.',
    };
  }

  if (TRACK_PREFIX_REGEX.test(lower)) {
    return {
      isValid: false,
      normalizedName,
      category: 'placeholder',
      reasonEs: 'Parece un nombre de pista numerado, no un artista.',
      reasonEn: 'Looks like a numbered track label, not an artist.',
    };
  }

  if (URL_OR_WATERMARK_REGEX.test(lower)) {
    return {
      isValid: false,
      normalizedName,
      category: 'url_or_watermark',
      reasonEs: 'Contiene enlace, extensión de archivo o marca de descarga.',
      reasonEn: 'Contains a URL, file extension, or downloader watermark.',
    };
  }

  // Must contain at least one letter (reject pure numbers like "01", "2025", or symbols like "---")
  if (!/[a-zñáéíóúü]/i.test(normalizedName)) {
    return {
      isValid: false,
      normalizedName,
      category: 'numeric_or_symbols',
      reasonEs: 'Solo contiene números o símbolos, no es un nombre de artista.',
      reasonEn: 'Contains only numbers or symbols, not an artist name.',
    };
  }

  // Reject single-letter names unless explicitly allowlisted above (like "V")
  if (normalizedName.replace(/[^a-z0-9ñáéíóúü]/gi, '').length < 2) {
    return {
      isValid: false,
      normalizedName,
      category: 'numeric_or_symbols',
      reasonEs: 'Demasiado corto para identificar un artista real.',
      reasonEn: 'Too short to identify a real artist.',
    };
  }

  if (CHANNEL_OR_PACK_REGEX.test(lower) || CHANNEL_OR_PACK_REGEX.test(plain)) {
    return {
      isValid: false,
      normalizedName,
      category: 'channel_or_pack',
      reasonEs: 'Es un canal, pool o pack promocional, no un artista.',
      reasonEn: 'Channel, DJ pool, or promo pack, not an artist.',
    };
  }

  if (
    MIX_OR_COMPILATION_REGEX.test(lower) ||
    MIX_OR_COMPILATION_REGEX.test(plain) ||
    EMBEDDED_COMPILATION_REGEX.test(lower) ||
    EMBEDDED_COMPILATION_REGEX.test(plain)
  ) {
    return {
      isValid: false,
      normalizedName,
      category: 'mix_or_compilation',
      reasonEs: 'Parece un mix, recopilación, volumen o playlist, no un artista.',
      reasonEn: 'Looks like a mix, compilation, volume, or playlist, not an artist.',
    };
  }

  // Check if all tokens are generic genre/region/modifier words (e.g. "Cumbia Peruana", "Salsa Clasica", "Chicha Power Ec")
  const tokens = plain
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok && !/^\d{2,4}s?$/.test(tok));

  if (tokens.length > 0 && tokens.every((tok) => GENERIC_GENRE_TOKENS.has(tok))) {
    return {
      isValid: false,
      normalizedName,
      category: 'generic_genre',
      reasonEs: 'Describe un género, temática o etiqueta genérica, no un artista.',
      reasonEn: 'Describes a genre, theme, or generic tag, not an artist.',
    };
  }

  // Excessively long names are almost always track titles, YouTube headers, or descriptions
  if (normalizedName.length > 60 || normalizedName.split(/\s+/).length > 8) {
    return {
      isValid: false,
      normalizedName,
      category: 'too_long',
      reasonEs: 'Demasiado largo; parece título de canción o descripción.',
      reasonEn: 'Too long; looks like a song title or description.',
    };
  }

  // Detect collaboration strings like "Bad Bunny ft. Feid" and suggest primary artist
  let suggestedPrimaryArtist: string | undefined;
  if (FEAT_SPLIT_REGEX.test(normalizedName)) {
    const first = normalizedName.split(FEAT_SPLIT_REGEX)[0]?.trim();
    if (first && first.length >= 2 && first !== normalizedName) {
      suggestedPrimaryArtist = first;
    }
  }

  return {
    isValid: true,
    normalizedName,
    category: 'valid',
    reasonEs: 'Válido como artista.',
    reasonEn: 'Valid artist.',
    ...(suggestedPrimaryArtist ? { suggestedPrimaryArtist } : {}),
  };
}

export function filterValidArtists(names: readonly string[]): {
  valid: string[];
  rejected: Array<{ name: string; result: ArtistValidationResult }>;
} {
  const valid: string[] = [];
  const rejected: Array<{ name: string; result: ArtistValidationResult }> = [];
  for (const name of names) {
    const result = analyzeArtistCandidate(name);
    if (result.isValid) {
      valid.push(name);
    } else {
      rejected.push({ name, result });
    }
  }
  return { valid, rejected };
}

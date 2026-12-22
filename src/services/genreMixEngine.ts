import type { LocalAudioTrack, LocalPlayHistoryEntry } from '../types/spotify';

export type MxMixGenreId =
  | 'romantica_mx'
  | 'cumbia_mx'
  | 'cumbia_surena_mx'
  | 'bachata_mx'
  | 'reggaeton_mx';

export interface MxMixDefinition {
  id: MxMixGenreId;
  name: string;
  shortLabel: string;
  descriptionEs: string;
  descriptionEn: string;
  accentHex: string;
  gradientClass: string;
}

export const MX_MIX_DEFINITIONS: readonly MxMixDefinition[] = [
  {
    id: 'romantica_mx',
    name: 'Romántica MX',
    shortLabel: 'Romántica',
    descriptionEs: 'Solo baladas y canciones románticas que ya escuchaste.',
    descriptionEn: 'Only romantic ballads you have listened to.',
    accentHex: '#f43f5e',
    gradientClass: 'from-rose-600/80 via-rose-900/80 to-[#0d0d0d]',
  },
  {
    id: 'cumbia_mx',
    name: 'Cumbia MX',
    shortLabel: 'Cumbia',
    descriptionEs: 'Solo cumbia clásica, sonidera o mexicana que ya escuchaste.',
    descriptionEn: 'Only classic/Mexican cumbia you have listened to.',
    accentHex: '#ff6b00',
    gradientClass: 'from-[#ff6b00]/85 via-orange-900/80 to-[#0d0d0d]',
  },
  {
    id: 'cumbia_surena_mx',
    name: 'Cumbia Sureña MX',
    shortLabel: 'Cumbia Sureña',
    descriptionEs: 'Solo cumbia sureña y chicha que ya escuchaste.',
    descriptionEn: 'Only southern cumbia and chicha you have listened to.',
    accentHex: '#eab308',
    gradientClass: 'from-amber-500/85 via-yellow-900/80 to-[#0d0d0d]',
  },
  {
    id: 'bachata_mx',
    name: 'Bachata MX',
    shortLabel: 'Bachata',
    descriptionEs: 'Solo bachata que ya escuchaste, sin mezclar otros géneros.',
    descriptionEn: 'Only bachata you have listened to, strictly separated.',
    accentHex: '#06b6d4',
    gradientClass: 'from-cyan-500/80 via-cyan-900/80 to-[#0d0d0d]',
  },
  {
    id: 'reggaeton_mx',
    name: 'Reggaeton MX',
    shortLabel: 'Reggaeton',
    descriptionEs: 'Solo reggaeton, perreo y dembow que ya escuchaste.',
    descriptionEn: 'Only reggaeton, perreo, and dembow you have listened to.',
    accentHex: '#22c55e',
    gradientClass: 'from-emerald-500/80 via-emerald-900/80 to-[#0d0d0d]',
  },
] as const;

export const MX_MIX_MAP: Record<MxMixGenreId, MxMixDefinition> = MX_MIX_DEFINITIONS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<MxMixGenreId, MxMixDefinition>
);

export interface GenreDetectionResult {
  genreId: MxMixGenreId | null;
  label: string | null;
  confidence: 'high' | 'medium' | 'none';
  source: 'tag' | 'artist' | 'title' | 'none';
}

export interface ListeningGenreMixBucket {
  definition: MxMixDefinition;
  tracks: LocalAudioTrack[];
  playCounts: Record<string, number>;
  totalPlays: number;
}

export interface ListeningGenreMixSummary {
  buckets: ListeningGenreMixBucket[];
  unclassified: LocalAudioTrack[];
  playCounts: Record<string, number>;
  totalListenedTracks: number;
  remixCandidateCount: number; // tracks with playCount >= 2
}

export function normalizeGenreText(raw?: string | null): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeTrackFingerprint(track: LocalAudioTrack): string {
  const title = normalizeGenreText(
    (track.name || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  );
  const artist = normalizeGenreText(track.artist);
  if (!title) return `id:${track.id}`;
  return `${artist}::${title}`;
}

/**
 * Curated artist-to-genre mappings (normalized lowercase, accent-stripped).
 * Priority order ensures Cumbia Sureña / Chicha never mixes with Cumbia MX,
 * Bachata never mixes with Romántica MX, and Reggaeton never mixes with others.
 */
const ARTIST_GENRE_MAP: ReadonlyArray<{ genreId: MxMixGenreId; artists: readonly string[] }> = [
  {
    genreId: 'cumbia_surena_mx',
    artists: [
      'super cumbia chicha surenos',
      'chicha fusion',
      'chicha libre',
      'grupo maroyu',
      'maroyu',
      'cliver y su grupo corali',
      'cliver',
      'chacalon jr',
      'chacalon',
      'vico y su grupo karicia',
      'grupo karicia',
      'explosion cumbiera',
      'agrupacion los capos',
      'los capos',
      'grupo genesis',
      'bayron caicedo',
      'el gran saico y su nueva generacion',
      'el gran saico',
      'los ronisch',
      'ronisch',
      'pascualillo coronado',
      'nectar',
      'grupo nectar',
      'armonia 10',
      'corazon serrano',
      'agua marina',
      'grupo 5',
      'skandalo',
      'delirios',
      'alegria',
      'rafaga',
      'grupo alegria',
      'euphoria',
      'los shapis',
      'pintura roja',
      'guinda',
      'tono centella',
      'sociedad privada',
      'los puntos del amor',
      'sombra',
      'la bella luz',
      'yaritha lizeth',
      'yarita lizeth',
      'antologia',
      'america brass',
      'marisol',
      'internacional mallanep',
      'papillon',
      'karibena',
      'caribenos de guadalupe',
    ],
  },
  {
    genreId: 'bachata_mx',
    artists: [
      'aventura',
      'romeo santos',
      'prince royce',
      'juan luis guerra',
      'juan luis guerra 4 40',
      'toby love',
      'zacarias ferreira',
      'frank reyes',
      'antony santos',
      'elvis martinez',
      'raulin rodriguez',
      'luis vargas',
      'monchy y alexandra',
      'joe veras',
      'grupo extra',
      'daniel santacruz',
      'hector acosta',
      'xtreme',
      'optimo',
      'marino castellanos',
      'yokasta',
      'alexandra',
    ],
  },
  {
    genreId: 'reggaeton_mx',
    artists: [
      'daddy yankee',
      'don omar',
      'wisin',
      'yandel',
      'wisin yandel',
      'tego calderon',
      'plan b',
      'alexis y fido',
      'tito el bambino',
      'jowell randy',
      'jowell y randy',
      'de la ghetto',
      'arcangel',
      'cosculluela',
      'nengo flow',
      'nejo',
      'zion lennox',
      'zion y lennox',
      'j balvin',
      'maluma',
      'ozuna',
      'anuel aa',
      'bad bunny',
      'karol g',
      'feid',
      'rauw alejandro',
      'myke towers',
      'nicky jam',
      'farruko',
      'dalex',
      'darell',
      'darkiel',
      'dimelo flow',
      'dj nelson',
      'eladio carrion',
      'floyymenor',
      'cris mj',
      'standly',
      'jhayco',
      'jhay cortez',
      'justin quiles',
      'kevin roldan',
      'lenny tavarez',
      'lunay',
      'manuel turizo',
      'mora',
      'natti natasha',
      'nio garcia',
      'omar courtz',
      'ovy on the drums',
      'quevedo',
      'reykon',
      'ryan castro',
      'saiko',
      'sech',
      'tainy',
      'wolfine',
      'yan block',
      'young miko',
      'becky g',
      'bryant myers',
      'amenazzy',
      'beele',
      'bhavi',
      'emilia',
      'maria becerra',
      'nicki nicole',
      'tiago pzk',
      'piso 21',
      'cali y el dandee',
      'danna',
      'chencho corleone',
      'el alfa',
      'tokischa',
      'yailin',
      'myke',
      'bellakath',
      'el malilla',
      'yeri mua',
      'uzielito mix',
      'dani flow',
      'alu mix',
      'alvaro diaz',
      'feid ferxxo',
      'pinky sd',
      'tobal mj',
      'lucho ssj',
      'milo j',
      'loyaltty',
      'sinaka',
      'w sound',
      'xross',
    ],
  },
  {
    genreId: 'cumbia_mx',
    artists: [
      'los angeles azules',
      'angeles azules',
      'mariana seoane',
      'sonora dinamita',
      'la sonora dinamita',
      'sonora santanera',
      'grupo canaveral',
      'canaveral',
      'rayito colombiano',
      'grupo kual',
      'aaron y su grupo ilusion',
      'angeles de charly',
      'rigo tovar',
      'celso pina',
      'selena',
      'margarita la diosa de la cumbia',
      'kumbia kings',
      'kumbia all starz',
      'grupo miramar',
      'grupo yaguaru',
      'yaguaru',
      'cumbia kings',
      'los askis',
      'la sonora tropikana',
      'super lamas',
      'chico che',
      'jambao',
      'pibes chorros',
      'un poco de ruido',
      'luck ra',
      'amar azul',
      'la liga',
      'damas gratis',
      'yerba brava',
      'los palmeras',
      'la konga',
      'ke personajes',
      'la nueva luna',
      'luis vega',
      'grupo bryndis',
      'canyonero',
      'bronco',
      'banda maguey',
      'banda machos',
      'pequenos musical',
    ],
  },
  {
    genreId: 'romantica_mx',
    artists: [
      'marco antonio solis',
      'los bukis',
      'los temerarios',
      'los acosta',
      'liberacion',
      'los caminantes',
      'juan gabriel',
      'jose jose',
      'camilo sesto',
      'ricardo montaner',
      'ricardo arjona',
      'luis miguel',
      'alejandro sanz',
      'alex ubago',
      'sin bandera',
      'reik',
      'rio roma',
      'ha ash',
      'jesse joy',
      'jesse y joy',
      'matisse',
      'leonel garcia',
      'ana gabriel',
      'laura pausini',
      'kany garcia',
      'morat',
      'julieta venegas',
      'la firma',
      'joan sebastian',
      'camilo',
      'fonseca',
      'carlos vives',
      'juanes',
      'melendi',
      'chayanne',
      'enrique iglesias',
      'luis fonsi',
      'manuel mijares',
      'mijares',
      'emmanuel',
      'cristian castro',
      'yuri',
      'lupita d alessio',
      'rocio durcal',
      'isabel pantoja',
      'nino bravo',
      'sandro',
      'leo dan',
      'jose luis perales',
      'roberto carlos',
      'franco de vita',
      'gian marco',
      'axel',
      'luciano pereyra',
      'abraham mateo',
      'pablo alboran',
      'david bisbal',
      'alejandro fernandez',
      'ana barbara',
      'gloria trevi',
      'jennifer pena',
      'carlos gardel',
      'carmen sevilla',
      'maria jimenez',
      'jose madero',
      'pitizion',
      'amaral',
      'inigo quintero',
      'sebastian yatra',
      'miguel morales',
    ],
  },
];

// Explicit keyword rules ordered from most specific to more general to prevent cross-mixing.
const TAG_AND_TITLE_PATTERNS: ReadonlyArray<{
  genreId: MxMixGenreId;
  regex: RegExp;
  sourceConfidence: 'high' | 'medium';
}> = [
  // Cumbia Sureña / Chicha MUST be checked before generic Cumbia
  {
    genreId: 'cumbia_surena_mx',
    regex:
      /\b(cumbia\s+surena|cunbia\s+surena|cumbia\s+durena|combia\s+durena|surena|chicha|cumbia\s+peruana|cumbia\s+boliviana|huayno|san\s+juanito|pasacalle|zapateo|tecnocumbia\s+surena|maroyu|karicia|chacalon|corali)\b/i,
    sourceConfidence: 'high',
  },
  // Bachata checked before Romántica so romantic bachatas stay in Bachata MX
  {
    genreId: 'bachata_mx',
    regex: /\b(bachata|bachatita|bachatero|bachateros|amargue|mambo\s+bachata)\b/i,
    sourceConfidence: 'high',
  },
  // Reggaeton checked before generic Fiesta/Pop/Romántica
  {
    genreId: 'reggaeton_mx',
    regex:
      /\b(reggaeton|regueton|regeton|regeeton|reggeaton|reggaeton\s+y\s+trap|perreo|bellakeo|dembow|malianteo|neoperreo|trap\s+latino|urbano\s+latino|latin\s+urban|old\s+school\s+reggaeton|raggamuffin)\b/i,
    sourceConfidence: 'high',
  },
  // Cumbia MX (excluding sureña already caught above)
  {
    genreId: 'cumbia_mx',
    regex:
      /\b(cumbia|cunbia|combia|sonidera|sonidero|guapachosa|tejana|villera|cumbia\s+mexicana|cumbia\s+colombiana|cumbia\s+argentina|cumbia\s+rebajada|bailazo|chunchaca|tropical\s+cumbia)\b/i,
    sourceConfidence: 'high',
  },
  // Romántica MX
  {
    genreId: 'romantica_mx',
    regex:
      /\b(romantica|romanticas|romantico|romanticos|latin\s+romantic|latino\s+romantico|balada|baladas|latin\s+ballad|bolero|boleros|grupera\s+romantica|pop\s+romantico|lenta|lentas|cancion\s+de\s+amor|serenata|desamor)\b/i,
    sourceConfidence: 'high',
  },
];

// Explicit non-MX genres we MUST NOT misclassify into Romántica/Cumbia/Bachata/Reggaeton
const NON_MX_EXPLICIT_GENRE_REGEX =
  /\b(rock|metal|punk|grunge|jazz|blues|classical|clasica|house|techno|trance|edm|dubstep|drum\s+and\s+bass|dnb|electro|disco|synthwave|hip\s+hop|rap\s+ingles|country|reggae\s+roots|indie\s+rock|heavy)\b/i;

function matchArtistInMap(normalizedArtist: string): MxMixGenreId | null {
  if (!normalizedArtist) return null;
  const primaryArtist = normalizedArtist
    .split(/\b(?:ft|feat|featuring|with|vs|x)\b/)[0]
    .trim();
  const paddedPrimary = ` ${primaryArtist} `;

  // 1) Exact match on full or primary artist first (prevents "Morat ft. Juanes" colliding with "Mora")
  for (const group of ARTIST_GENRE_MAP) {
    for (const candidate of group.artists) {
      if (normalizedArtist === candidate || primaryArtist === candidate) {
        return group.genreId;
      }
    }
  }
  // 2) Whole-word / phrase boundary match on primary artist (never raw substring)
  for (const group of ARTIST_GENRE_MAP) {
    for (const candidate of group.artists) {
      if (candidate.length >= 4 && paddedPrimary.includes(` ${candidate} `)) {
        return group.genreId;
      }
    }
  }
  return null;
}

/**
 * Accurately detects which strict MX genre bucket a track belongs to.
 * Never mixes genres together — if uncertain, returns `genreId: null`.
 */
export function detectTrackGenreBucket(
  track: Pick<LocalAudioTrack, 'name' | 'artist' | 'album' | 'genre' | 'fileName' | 'tags'>
): GenreDetectionResult {
  const normGenre = normalizeGenreText(track.genre);
  const normArtist = normalizeGenreText(track.artist);
  const normTitle = normalizeGenreText(track.name);
  const normFile = normalizeGenreText(track.fileName);
  const normAlbum = normalizeGenreText(track.album);
  const normTags = normalizeGenreText((track.tags || []).join(' '));

  // 1) Explicit genre tag (highest confidence)
  if (normGenre) {
    for (const rule of TAG_AND_TITLE_PATTERNS) {
      if (rule.regex.test(normGenre)) {
        return {
          genreId: rule.genreId,
          label: MX_MIX_MAP[rule.genreId].name,
          confidence: rule.sourceConfidence,
          source: 'tag',
        };
      }
    }
    if (NON_MX_EXPLICIT_GENRE_REGEX.test(normGenre)) {
      return { genreId: null, label: null, confidence: 'none', source: 'none' };
    }
  }

  // 2) Tags / album / filename / title explicit genre label (still check sureña before cumbia!)
  const combinedLabelText = `${normTags} ${normAlbum} ${normFile} ${normTitle}`.trim();
  for (const rule of TAG_AND_TITLE_PATTERNS) {
    if (rule.regex.test(combinedLabelText)) {
      return {
        genreId: rule.genreId,
        label: MX_MIX_MAP[rule.genreId].name,
        confidence: 'medium',
        source: 'title',
      };
    }
  }

  // 3) Verified artist mapping (check artist tag first, then filename/title fallback)
  const artistMatch = matchArtistInMap(normArtist);
  if (artistMatch) {
    return {
      genreId: artistMatch,
      label: MX_MIX_MAP[artistMatch].name,
      confidence: 'high',
      source: 'artist',
    };
  }

  // Fallback: check known artists embedded in filenames like "Daddy Yankee - Gasolina.mp3"
  const rawDashSource = `${track.fileName || ''} ${track.name || ''}`;
  const dashedParts = rawDashSource
    .replace(/\.(mp3|wav|m4a|ogg|flac|aac|opus|aiff|aif)$/i, '')
    .split(/\s[-–—]\s/);
  if (dashedParts.length >= 2) {
    for (const part of dashedParts.slice(0, 2)) {
      const cleanedPart = normalizeGenreText(part.replace(/^\d{1,3}\s+/, ''));
      const fileArtistMatch = matchArtistInMap(cleanedPart);
      if (fileArtistMatch) {
        return {
          genreId: fileArtistMatch,
          label: MX_MIX_MAP[fileArtistMatch].name,
          confidence: 'medium',
          source: 'artist',
        };
      }
    }
  }

  // Check whole-word multi-word/known artist phrase inside combined filename + title
  const paddedFileAndTitle = ` ${normFile} ${normTitle} `;
  for (const group of ARTIST_GENRE_MAP) {
    for (const candidate of group.artists) {
      if (candidate.includes(' ') && paddedFileAndTitle.includes(` ${candidate} `)) {
        return {
          genreId: group.genreId,
          label: MX_MIX_MAP[group.genreId].name,
          confidence: 'medium',
          source: 'artist',
        };
      }
    }
  }

  // 4) Uncertain → return null (NEVER mix unknown songs into another genre!)
  return { genreId: null, label: null, confidence: 'none', source: 'none' };
}

/**
 * Builds strictly separated MX genre mixes ONLY from songs the user has actually listened to
 * (`playCount >= 1`). Songs never played are NEVER auto-added or auto-selected.
 * Also counts how many unique songs qualify for `Remix` (`playCount >= 2`).
 */
export function buildListeningGenreMixes(
  history: LocalPlayHistoryEntry[],
  localTracks: LocalAudioTrack[],
  options?: {
    remixMinPlays?: number;
  }
): ListeningGenreMixSummary {
  const remixMinPlays = Math.max(2, options?.remixMinPlays ?? 2);
  const trackMap = new Map<string, LocalAudioTrack>();
  for (const tr of localTracks) {
    trackMap.set(tr.id, tr);
  }

  const statsMap = new Map<
    string,
    { track: LocalAudioTrack; playCount: number; lastPlayedAt: string }
  >();
  for (const entry of history) {
    const track = trackMap.get(entry.trackId);
    if (!track) continue;
    const prev = statsMap.get(track.id);
    if (prev) {
      prev.playCount += 1;
      if (entry.playedAt > prev.lastPlayedAt) prev.lastPlayedAt = entry.playedAt;
    } else {
      statsMap.set(track.id, {
        track,
        playCount: 1,
        lastPlayedAt: entry.playedAt,
      });
    }
  }

  const bucketsMap = new Map<MxMixGenreId, ListeningGenreMixBucket>();
  for (const def of MX_MIX_DEFINITIONS) {
    bucketsMap.set(def.id, {
      definition: def,
      tracks: [],
      playCounts: {},
      totalPlays: 0,
    });
  }

  const unclassified: LocalAudioTrack[] = [];
  const playCounts: Record<string, number> = {};
  const usedFingerprintsByBucket = new Map<string, Set<string>>();
  const remixFingerprints = new Set<string>();

  const rankedListened = Array.from(statsMap.values()).sort((a, b) => {
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return b.lastPlayedAt.localeCompare(a.lastPlayedAt);
  });

  for (const item of rankedListened) {
    playCounts[item.track.id] = item.playCount;
    const fp = normalizeTrackFingerprint(item.track);
    if (item.playCount >= remixMinPlays) {
      remixFingerprints.add(fp);
    }

    const detected = detectTrackGenreBucket(item.track);
    if (!detected.genreId) {
      if (!usedFingerprintsByBucket.has('__unclassified')) {
        usedFingerprintsByBucket.set('__unclassified', new Set());
      }
      const set = usedFingerprintsByBucket.get('__unclassified')!;
      if (!set.has(fp)) {
        set.add(fp);
        unclassified.push(item.track);
      }
      continue;
    }

    const bucket = bucketsMap.get(detected.genreId)!;
    if (!usedFingerprintsByBucket.has(detected.genreId)) {
      usedFingerprintsByBucket.set(detected.genreId, new Set());
    }
    const set = usedFingerprintsByBucket.get(detected.genreId)!;
    if (set.has(fp)) continue;
    set.add(fp);

    bucket.tracks.push(item.track);
    bucket.playCounts[item.track.id] = item.playCount;
    bucket.totalPlays += item.playCount;
  }

  return {
    buckets: MX_MIX_DEFINITIONS.map((def) => bucketsMap.get(def.id)!),
    unclassified,
    playCounts,
    totalListenedTracks: rankedListened.length,
    remixCandidateCount: remixFingerprints.size,
  };
}

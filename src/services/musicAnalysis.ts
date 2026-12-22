import type { LocalAudioTrack, MoodId } from '../types/spotify';

export type HarmonicRelation =
  | 'exact'
  | 'adjacent'
  | 'relative'
  | 'energy_boost'
  | 'clash'
  | 'unknown';

export interface CamelotKeyInfo {
  key: string;       // Canonical key label e.g. "Am", "C", "F#m"
  camelot: string;   // Camelot code e.g. "8A", "8B", "11A"
  number: number;    // 1..12
  letter: 'A' | 'B'; // A = minor, B = major
  mode: 'minor' | 'major';
  pitchClass: number; // 0=C .. 11=B
}

export interface MoodDefinition {
  id: MoodId;
  labelEs: string;
  labelEn: string;
  shortEs: string;
  shortEn: string;
  descriptionEs: string;
  descriptionEn: string;
}

export const MOOD_DEFINITIONS: MoodDefinition[] = [
  {
    id: 'fiesta',
    labelEs: 'Fiesta',
    labelEn: 'Party',
    shortEs: 'Fiesta',
    shortEn: 'Party',
    descriptionEs: 'Alta energía, BPM bailable y vibra de pista.',
    descriptionEn: 'High energy, danceable BPM, and floor vibe.',
  },
  {
    id: 'alegre',
    labelEs: 'Alegre',
    labelEn: 'Happy',
    shortEs: 'Alegre',
    shortEn: 'Happy',
    descriptionEs: 'Tonalidad luminosa, brillo alto y letras positivas.',
    descriptionEn: 'Bright tonality, upbeat feel, and positive lyrics.',
  },
  {
    id: 'ritmo',
    labelEs: 'Ritmo',
    labelEn: 'Groove',
    shortEs: 'Ritmo',
    shortEn: 'Groove',
    descriptionEs: 'Pulso marcado y constante ideal para mezclar.',
    descriptionEn: 'Strong steady groove ideal for DJ mixing.',
  },
  {
    id: 'triste',
    labelEs: 'Triste',
    labelEn: 'Sad',
    shortEs: 'Triste',
    shortEn: 'Sad',
    descriptionEs: 'Tonalidad menor, baja energía o letras melancólicas.',
    descriptionEn: 'Minor key, softer energy, or melancholic lyrics.',
  },
  {
    id: 'chill',
    labelEs: 'Chill',
    labelEn: 'Chill',
    shortEs: 'Chill',
    shortEn: 'Chill',
    descriptionEs: 'Ambiente suave, relajado y transiciones tranquilas.',
    descriptionEn: 'Smooth, relaxed vibe and mellow transitions.',
  },
];

export const MOOD_MAP: Record<MoodId, MoodDefinition> = MOOD_DEFINITIONS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<MoodId, MoodDefinition>
);

export const CAMELOT_KEYS: CamelotKeyInfo[] = [
  // Minor keys (A)
  { key: 'G#m', camelot: '1A', number: 1, letter: 'A', mode: 'minor', pitchClass: 8 },
  { key: 'D#m', camelot: '2A', number: 2, letter: 'A', mode: 'minor', pitchClass: 3 },
  { key: 'A#m', camelot: '3A', number: 3, letter: 'A', mode: 'minor', pitchClass: 10 },
  { key: 'Fm', camelot: '4A', number: 4, letter: 'A', mode: 'minor', pitchClass: 5 },
  { key: 'Cm', camelot: '5A', number: 5, letter: 'A', mode: 'minor', pitchClass: 0 },
  { key: 'Gm', camelot: '6A', number: 6, letter: 'A', mode: 'minor', pitchClass: 7 },
  { key: 'Dm', camelot: '7A', number: 7, letter: 'A', mode: 'minor', pitchClass: 2 },
  { key: 'Am', camelot: '8A', number: 8, letter: 'A', mode: 'minor', pitchClass: 9 },
  { key: 'Em', camelot: '9A', number: 9, letter: 'A', mode: 'minor', pitchClass: 4 },
  { key: 'Bm', camelot: '10A', number: 10, letter: 'A', mode: 'minor', pitchClass: 11 },
  { key: 'F#m', camelot: '11A', number: 11, letter: 'A', mode: 'minor', pitchClass: 6 },
  { key: 'C#m', camelot: '12A', number: 12, letter: 'A', mode: 'minor', pitchClass: 1 },
  // Major keys (B)
  { key: 'B', camelot: '1B', number: 1, letter: 'B', mode: 'major', pitchClass: 11 },
  { key: 'F#', camelot: '2B', number: 2, letter: 'B', mode: 'major', pitchClass: 6 },
  { key: 'C#', camelot: '3B', number: 3, letter: 'B', mode: 'major', pitchClass: 1 },
  { key: 'G#', camelot: '4B', number: 4, letter: 'B', mode: 'major', pitchClass: 8 },
  { key: 'D#', camelot: '5B', number: 5, letter: 'B', mode: 'major', pitchClass: 3 },
  { key: 'A#', camelot: '6B', number: 6, letter: 'B', mode: 'major', pitchClass: 10 },
  { key: 'F', camelot: '7B', number: 7, letter: 'B', mode: 'major', pitchClass: 5 },
  { key: 'C', camelot: '8B', number: 8, letter: 'B', mode: 'major', pitchClass: 0 },
  { key: 'G', camelot: '9B', number: 9, letter: 'B', mode: 'major', pitchClass: 7 },
  { key: 'D', camelot: '10B', number: 10, letter: 'B', mode: 'major', pitchClass: 2 },
  { key: 'A', camelot: '11B', number: 11, letter: 'B', mode: 'major', pitchClass: 9 },
  { key: 'E', camelot: '12B', number: 12, letter: 'B', mode: 'major', pitchClass: 4 },
];

const BY_CAMELOT = new Map<string, CamelotKeyInfo>(
  CAMELOT_KEYS.map((k) => [k.camelot, k])
);

const BY_PITCH_MODE = new Map<string, CamelotKeyInfo>(
  CAMELOT_KEYS.map((k) => [`${k.pitchClass}:${k.mode}`, k])
);

const NOTE_TO_PC: Record<string, number> = {
  c: 0, 'c#': 1, db: 1,
  d: 2, 'd#': 3, eb: 3,
  e: 4, fb: 4, 'e#': 5,
  f: 5, 'f#': 6, gb: 6,
  g: 7, 'g#': 8, ab: 8,
  a: 9, 'a#': 10, bb: 10,
  b: 11, cb: 11, 'b#': 0,
  // Spanish solfege aliases
  do: 0, 'do#': 1, reb: 1,
  re: 2, 're#': 3, mib: 3,
  mi: 4,
  fa: 5, 'fa#': 6, solb: 6,
  sol: 7, 'sol#': 8, lab: 8,
  la: 9, 'la#': 10, sib: 10,
  si: 11,
};

export function parseMusicalKey(raw?: string | null): CamelotKeyInfo | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\u266f/g, '#').replace(/\u266d/g, 'b');
  if (!cleaned) return null;

  // Camelot code match (e.g. 8A, 11B, 08a)
  const camMatch = cleaned.match(/^0?([1-9]|1[0-2])\s*([ab])$/i);
  if (camMatch) {
    const code = `${Number(camMatch[1])}${camMatch[2].toUpperCase()}`;
    return BY_CAMELOT.get(code) || null;
  }

  // Standard / Spanish key notation match (e.g. Am, A minor, La menor, F# maj, Do#)
  const match = cleaned.match(
    /^(do|re|mi|fa|sol|la|si|[a-g])([#b])?\s*(minor|min|menor|m|major|maj|mayor)?$/i
  );
  if (!match) return null;

  const noteKey = `${match[1].toLowerCase()}${match[2] ? match[2].toLowerCase() : ''}`;
  const pc = NOTE_TO_PC[noteKey];
  if (pc === undefined) return null;

  const suffix = (match[3] || '').toLowerCase();
  const mode: 'minor' | 'major' =
    suffix === 'm' || suffix === 'min' || suffix === 'minor' || suffix === 'menor'
      ? 'minor'
      : 'major';

  return BY_PITCH_MODE.get(`${pc}:${mode}`) || null;
}

export function getCamelotCode(rawKey?: string | null): string | null {
  return parseMusicalKey(rawKey)?.camelot || null;
}

export function formatKeyDisplay(
  musicalKey?: string | null,
  camelot?: string | null
): string | null {
  const info = parseMusicalKey(camelot) || parseMusicalKey(musicalKey);
  if (!info) return null;
  return `${info.key} (${info.camelot})`;
}

export function getKeyFromPitchMode(pitchClass: number, mode: 'major' | 'minor'): CamelotKeyInfo | null {
  const pc = ((pitchClass % 12) + 12) % 12;
  return BY_PITCH_MODE.get(`${pc}:${mode}`) || null;
}

function circularCamelotDistance(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 12 - diff);
}

export function getHarmonicRelation(
  keyA?: string | null,
  keyB?: string | null
): HarmonicRelation {
  const a = parseMusicalKey(keyA);
  const b = parseMusicalKey(keyB);
  if (!a || !b) return 'unknown';

  if (a.camelot === b.camelot) return 'exact';
  if (a.number === b.number && a.letter !== b.letter) return 'relative';

  const dist = circularCamelotDistance(a.number, b.number);
  if (a.letter === b.letter && dist === 1) return 'adjacent';
  if (a.letter === b.letter && dist === 2) return 'energy_boost';
  return 'clash';
}

export function getHarmonicLabel(relation: HarmonicRelation, language: 'es' | 'en' = 'es'): string {
  const labels: Record<HarmonicRelation, { es: string; en: string }> = {
    exact: { es: 'Exacta', en: 'Exact' },
    adjacent: { es: 'Adyacente', en: 'Adjacent' },
    relative: { es: 'Relativa', en: 'Relative' },
    energy_boost: { es: 'Subida energía', en: 'Energy boost' },
    clash: { es: 'Choque armónico', en: 'Harmonic clash' },
    unknown: { es: 'Sin tonalidad', en: 'No key' },
  };
  return labels[relation][language];
}

export function getHarmonicScore(relation: HarmonicRelation): number {
  switch (relation) {
    case 'exact':
      return 100;
    case 'adjacent':
      return 92;
    case 'relative':
      return 88;
    case 'energy_boost':
      return 74;
    case 'clash':
      return 24;
    case 'unknown':
    default:
      return 0;
  }
}

export function isHarmonicCompatible(keyA?: string | null, keyB?: string | null): boolean {
  const rel = getHarmonicRelation(keyA, keyB);
  return rel === 'exact' || rel === 'adjacent' || rel === 'relative' || rel === 'energy_boost';
}

export function effectiveBpmDistance(bpmA?: number | null, bpmB?: number | null): {
  diff: number | null;
  ratio: number | null;
  octaveMatched: boolean;
  pitchShiftPct: number | null;
} {
  if (!bpmA || !bpmB || bpmA <= 0 || bpmB <= 0) {
    return { diff: null, ratio: null, octaveMatched: false, pitchShiftPct: null };
  }
  let targetB = bpmB;
  let octaveMatched = false;
  if (bpmA / targetB > 1.48) {
    targetB *= 2;
    octaveMatched = true;
  } else if (bpmA / targetB < 0.68) {
    targetB /= 2;
    octaveMatched = true;
  }
  const diff = Math.abs(bpmA - targetB);
  const ratio = bpmA / targetB;
  const pitchShiftPct = Number((((bpmA - targetB) / targetB) * 100).toFixed(1));
  return {
    diff: Number(diff.toFixed(1)),
    ratio: Number(ratio.toFixed(3)),
    octaveMatched,
    pitchShiftPct,
  };
}

// --- Text / Genre / Lyrics helpers ---

const STOPWORDS = new Set([
  // Spanish
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'y', 'o', 'u',
  'en', 'con', 'por', 'para', 'sin', 'sobre', 'que', 'quien', 'como', 'cuando', 'donde',
  'pero', 'mas', 'porque', 'si', 'no', 'ni', 'ya', 'yo', 'tu', 'el', 'ella', 'nosotros',
  'ustedes', 'ellos', 'ellas', 'mi', 'mis', 'su', 'sus', 'me', 'te', 'se', 'nos', 'lo',
  'le', 'les', 'es', 'son', 'soy', 'eres', 'fue', 'ser', 'estar', 'esta', 'estoy', 'estas',
  'hay', 'muy', 'todo', 'toda', 'todos', 'este', 'esta', 'eso', 'esa', 'aqui', 'ahi',
  // English
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'you', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'what', 'all', 'when', 'can', 'will', 'just', 'like',
  'into', 'out', 'our', 'his', 'her', 'its', 'they', 'them', 'who', 'been', 'dont', 'cant',
  'got', 'let', 'get', 'yeah', 'ooh', 'aah', 'oh', 'la', 'na', 'hey', 'chorus', 'verse',
]);

function normalizeText(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractMeaningfulTokens(raw?: string | null, limit = 160): Set<string> {
  const norm = normalizeText(raw);
  const tokens = new Set<string>();
  if (!norm) return tokens;
  for (const word of norm.split(' ')) {
    if (word.length < 3 || STOPWORDS.has(word)) continue;
    tokens.add(word);
    if (tokens.size >= limit) break;
  }
  return tokens;
}

export function computeLyricsOverlap(
  lyricsA?: string | null,
  lyricsB?: string | null
): { score: number | null; sharedKeywords: string[] } {
  const tokA = extractMeaningfulTokens(lyricsA);
  const tokB = extractMeaningfulTokens(lyricsB);
  if (tokA.size === 0 || tokB.size === 0) {
    return { score: null, sharedKeywords: [] };
  }
  const shared: string[] = [];
  for (const word of tokA) {
    if (tokB.has(word)) shared.push(word);
  }
  const unionSize = tokA.size + tokB.size - shared.length;
  const jaccard = unionSize > 0 ? shared.length / unionSize : 0;
  // Slightly boost readable similarity score while keeping differentiation clear
  const score = Math.min(100, Math.round(jaccard * 260));
  return {
    score,
    sharedKeywords: shared.slice(0, 10),
  };
}

const MOOD_KEYWORDS: Record<MoodId, string[]> = {
  fiesta: [
    'fiesta', 'party', 'club', 'discoteca', 'perreo', 'bailar', 'baila', 'noche', 'fuego',
    'fuego', 'shot', 'botella', 'pista', 'dj', 'remix', 'rave', 'dance', 'turn up', 'lit',
    'reggaeton', 'dembow', 'edm', 'techno', 'house', 'guaracha', 'electronica', 'electro',
    'festival', 'cumbia', 'salsa', 'merengue', 'bachata', 'latin', 'trap',
  ],
  alegre: [
    'alegre', 'feliz', 'sonrisa', 'sol', 'verano', 'amor', 'luz', 'happy', 'smile', 'joy',
    'sun', 'summer', 'shine', 'good', 'vida', 'celebrar', 'cantar', 'color', 'pop', 'disco',
    'funk', 'tropical', 'indie pop', 'synthpop',
  ],
  triste: [
    'triste', 'llorar', 'lloro', 'dolor', 'soledad', 'solo', 'sola', 'adios', 'olvido',
    'extraño', 'extranar', 'lagrima', 'corazon', 'roto', 'sad', 'cry', 'tears', 'lonely',
    'alone', 'miss', 'hurt', 'broken', 'goodbye', 'pain', 'empty', 'balada', 'ballad',
    'acoustic', 'emo', 'blues', 'melancolia', 'despecho',
  ],
  ritmo: [
    'ritmo', 'groove', 'beat', 'bajo', 'bass', 'flow', 'suena', 'mueve', 'cadera',
    'funky', 'hip hop', 'hip-hop', 'rap', 'r&b', 'urban', 'urbano', 'boombap', 'afro',
    'afrobeat', 'drum', 'percusion', 'tech house',
  ],
  chill: [
    'chill', 'calma', 'tranquilo', 'suave', 'brisa', 'luna', 'dormir', 'paz', 'relax',
    'slow', 'ambient', 'lofi', 'lo-fi', 'jazz', 'soul', 'dream', 'soft', 'night drive',
    'acoustic', 'instrumental', 'bossa',
  ],
};

function countKeywordHits(haystack: string, words: string[]): number {
  if (!haystack) return 0;
  let hits = 0;
  for (const kw of words) {
    if (haystack.includes(kw)) hits += 1;
  }
  return hits;
}

export interface MoodInferenceInput {
  bpm?: number | null;
  musicalKey?: string | null;
  camelot?: string | null;
  energy?: number | null;
  valence?: number | null;
  rhythmScore?: number | null;
  genre?: string | null;
  tags?: string[] | null;
  lyrics?: string | null;
  title?: string | null;
}

export function inferTrackMood(input: MoodInferenceInput): MoodId {
  const scores: Record<MoodId, number> = {
    fiesta: 0,
    alegre: 0,
    triste: 0,
    ritmo: 0,
    chill: 0,
  };

  const bpm = typeof input.bpm === 'number' && input.bpm > 0 ? input.bpm : null;
  const energy = typeof input.energy === 'number' ? input.energy : null;
  const valence = typeof input.valence === 'number' ? input.valence : null;
  const rhythm = typeof input.rhythmScore === 'number' ? input.rhythmScore : null;
  const keyInfo = parseMusicalKey(input.camelot) || parseMusicalKey(input.musicalKey);

  // Audio feature rules
  if (energy !== null) {
    if (energy >= 72) {
      scores.fiesta += 32;
      scores.ritmo += 12;
    } else if (energy >= 52) {
      scores.ritmo += 20;
      scores.alegre += 14;
      scores.fiesta += 10;
    } else if (energy <= 34) {
      scores.triste += 24;
      scores.chill += 24;
    } else {
      scores.chill += 14;
    }
  }

  if (valence !== null) {
    if (valence >= 65) {
      scores.alegre += 28;
      scores.fiesta += 10;
    } else if (valence <= 38) {
      scores.triste += 26;
      scores.chill += 10;
    }
  }

  if (rhythm !== null) {
    if (rhythm >= 68) {
      scores.ritmo += 28;
      scores.fiesta += 16;
    } else if (rhythm <= 35) {
      scores.chill += 16;
      scores.triste += 10;
    }
  }

  if (bpm !== null) {
    if (bpm >= 122 && bpm <= 145) {
      scores.fiesta += 24;
      scores.ritmo += 10;
    } else if (bpm >= 95 && bpm < 122) {
      scores.ritmo += 20;
      scores.alegre += 12;
    } else if (bpm > 145) {
      scores.fiesta += 20;
    } else if (bpm < 90) {
      scores.triste += 18;
      scores.chill += 18;
    }
  }

  if (keyInfo) {
    if (keyInfo.mode === 'major') {
      scores.alegre += 14;
      scores.fiesta += 6;
    } else {
      scores.triste += 14;
      scores.ritmo += 6;
    }
  }

  // Genre, tag, title & lyrics lexical signals
  const metaText = normalizeText(
    [input.genre || '', ...(input.tags || []), input.title || ''].join(' ')
  );
  const lyricsText = normalizeText(input.lyrics || '');

  (Object.keys(MOOD_KEYWORDS) as MoodId[]).forEach((moodId) => {
    const kws = MOOD_KEYWORDS[moodId];
    scores[moodId] += countKeywordHits(metaText, kws) * 18;
    scores[moodId] += Math.min(36, countKeywordHits(lyricsText, kws) * 9);
  });

  // Choose highest score with deterministic tie-breaker priority
  const order: MoodId[] = ['fiesta', 'alegre', 'ritmo', 'triste', 'chill'];
  let best: MoodId = 'ritmo';
  let bestScore = -1;
  for (const id of order) {
    if (scores[id] > bestScore) {
      bestScore = scores[id];
      best = id;
    }
  }
  return best;
}

export function resolveTrackFeatures(
  track: LocalAudioTrack,
  cached?: {
    bpm?: number | null;
    musicalKey?: string | null;
    camelot?: string | null;
    energy?: number | null;
    valence?: number | null;
    rhythmScore?: number | null;
    suggestedMood?: MoodId | null;
  } | null
): {
  bpm: number | null;
  musicalKey: string | null;
  camelot: string | null;
  energy: number | null;
  valence: number | null;
  rhythmScore: number | null;
  genre: string;
  album: string;
  mood: MoodId;
  lyrics: string;
} {
  const bpm = track.bpm ?? cached?.bpm ?? null;
  const keyInfo =
    parseMusicalKey(track.camelot) ||
    parseMusicalKey(track.musicalKey) ||
    parseMusicalKey(cached?.camelot) ||
    parseMusicalKey(cached?.musicalKey);
  const energy =
    typeof track.energy === 'number'
      ? track.energy
      : typeof cached?.energy === 'number'
      ? cached.energy
      : null;
  const valence =
    typeof track.valence === 'number'
      ? track.valence
      : typeof cached?.valence === 'number'
      ? cached.valence
      : null;
  const rhythmScore =
    typeof track.rhythmScore === 'number'
      ? track.rhythmScore
      : typeof cached?.rhythmScore === 'number'
      ? cached.rhythmScore
      : null;
  const genre = (track.genre || '').trim();
  const album = (track.album || '').trim();
  const lyrics = (track.lyrics || '').trim();
  const mood =
    track.mood ||
    cached?.suggestedMood ||
    inferTrackMood({
      bpm,
      musicalKey: keyInfo?.key,
      camelot: keyInfo?.camelot,
      energy,
      valence,
      rhythmScore,
      genre,
      tags: track.tags,
      lyrics,
      title: track.name,
    });

  return {
    bpm,
    musicalKey: keyInfo?.key || null,
    camelot: keyInfo?.camelot || null,
    energy,
    valence,
    rhythmScore,
    genre,
    album,
    mood,
    lyrics,
  };
}

export interface ComparisonCriteria {
  genre: boolean;
  album: boolean;
  bpm: boolean;
  harmony: boolean;
  mood: boolean;
  rhythm: boolean;
  lyrics: boolean;
}

export const DEFAULT_COMPARISON_CRITERIA: ComparisonCriteria = {
  genre: true,
  album: true,
  bpm: true,
  harmony: true,
  mood: true,
  rhythm: true,
  lyrics: true,
};

export interface TrackComparisonFactor {
  id: keyof ComparisonCriteria;
  labelEs: string;
  labelEn: string;
  score: number | null; // 0..100 or null when neither track has data
  detailEs: string;
  detailEn: string;
}

export interface TrackComparisonResult {
  trackA: LocalAudioTrack;
  trackB: LocalAudioTrack;
  overallScore: number; // 0..100
  harmonicRelation: HarmonicRelation;
  bpmDiff: number | null;
  octaveMatched: boolean;
  pitchShiftPct: number | null;
  sameGenre: boolean;
  sameAlbum: boolean;
  sameMood: boolean;
  sameArtist: boolean;
  sharedKeywords: string[];
  factors: TrackComparisonFactor[];
  reasonsEs: string[];
  reasonsEn: string[];
}

export function compareTracks(
  trackA: LocalAudioTrack,
  trackB: LocalAudioTrack,
  options?: {
    criteria?: Partial<ComparisonCriteria>;
    getAnalysis?: (id: string) => {
      bpm?: number | null;
      musicalKey?: string | null;
      camelot?: string | null;
      energy?: number | null;
      valence?: number | null;
      rhythmScore?: number | null;
      suggestedMood?: MoodId | null;
    } | null;
  }
): TrackComparisonResult {
  const criteria: ComparisonCriteria = {
    ...DEFAULT_COMPARISON_CRITERIA,
    ...(options?.criteria || {}),
  };

  const featA = resolveTrackFeatures(trackA, options?.getAnalysis?.(trackA.id));
  const featB = resolveTrackFeatures(trackB, options?.getAnalysis?.(trackB.id));

  // 1. Genre
  const normGenreA = normalizeText(featA.genre);
  const normGenreB = normalizeText(featB.genre);
  let genreScore: number | null = null;
  let sameGenre = false;
  if (normGenreA && normGenreB) {
    if (normGenreA === normGenreB) {
      genreScore = 100;
      sameGenre = true;
    } else if (normGenreA.includes(normGenreB) || normGenreB.includes(normGenreA)) {
      genreScore = 78;
      sameGenre = true;
    } else {
      const tA = extractMeaningfulTokens(normGenreA, 8);
      const tB = extractMeaningfulTokens(normGenreB, 8);
      const shared = Array.from(tA).filter((t) => tB.has(t));
      genreScore = shared.length > 0 ? 60 : 12;
    }
  }

  // 2. Album
  const normAlbumA = normalizeText(featA.album);
  const normAlbumB = normalizeText(featB.album);
  const sameArtist =
    Boolean(normalizeText(trackA.artist)) &&
    normalizeText(trackA.artist) === normalizeText(trackB.artist);
  let albumScore: number | null = null;
  let sameAlbum = false;
  if (normAlbumA && normAlbumB) {
    if (normAlbumA === normAlbumB) {
      albumScore = 100;
      sameAlbum = true;
    } else {
      albumScore = sameArtist ? 45 : 15;
    }
  } else if (sameArtist) {
    albumScore = 40;
  }

  // 3. BPM
  const bpmMeta = effectiveBpmDistance(featA.bpm, featB.bpm);
  let bpmScore: number | null = null;
  if (bpmMeta.diff !== null) {
    if (bpmMeta.diff <= 2) bpmScore = 100;
    else if (bpmMeta.diff <= 5) bpmScore = 90;
    else if (bpmMeta.diff <= 8) bpmScore = 80;
    else if (bpmMeta.diff <= 14) bpmScore = 62;
    else if (bpmMeta.diff <= 22) bpmScore = 40;
    else bpmScore = Math.max(8, Math.round(35 - bpmMeta.diff * 0.5));
  }

  // 4. Harmony / Key (Camelot)
  const harmonicRelation = getHarmonicRelation(
    featA.camelot || featA.musicalKey,
    featB.camelot || featB.musicalKey
  );
  const harmonyScore =
    harmonicRelation === 'unknown' ? null : getHarmonicScore(harmonicRelation);

  // 5. Mood (fiesta, alegre, triste, ritmo, chill)
  const sameMood = featA.mood === featB.mood;
  const MOOD_DISTANCE: Record<MoodId, Record<MoodId, number>> = {
    fiesta: { fiesta: 100, ritmo: 76, alegre: 70, chill: 28, triste: 18 },
    alegre: { alegre: 100, fiesta: 70, ritmo: 66, chill: 52, triste: 16 },
    ritmo: { ritmo: 100, fiesta: 76, alegre: 66, chill: 55, triste: 30 },
    chill: { chill: 100, triste: 64, ritmo: 55, alegre: 52, fiesta: 28 },
    triste: { triste: 100, chill: 64, ritmo: 30, fiesta: 18, alegre: 16 },
  };
  const moodScore = MOOD_DISTANCE[featA.mood][featB.mood];

  // 6. Rhythm & Energy
  let rhythmScoreVal: number | null = null;
  const deltas: number[] = [];
  if (featA.rhythmScore !== null && featB.rhythmScore !== null) {
    deltas.push(Math.abs(featA.rhythmScore - featB.rhythmScore));
  }
  if (featA.energy !== null && featB.energy !== null) {
    deltas.push(Math.abs(featA.energy - featB.energy));
  }
  if (deltas.length > 0) {
    const avgDelta = deltas.reduce((s, d) => s + d, 0) / deltas.length;
    rhythmScoreVal = Math.max(0, Math.round(100 - avgDelta * 1.15));
  }

  // 7. Lyrics overlap
  const lyricsMeta = computeLyricsOverlap(featA.lyrics, featB.lyrics);

  // Weighted aggregate across enabled criteria that have data
  const weights: Record<keyof ComparisonCriteria, number> = {
    harmony: 0.24,
    bpm: 0.22,
    genre: 0.16,
    mood: 0.14,
    rhythm: 0.10,
    album: 0.06,
    lyrics: 0.08,
  };

  const factors: TrackComparisonFactor[] = [
    {
      id: 'harmony',
      labelEs: 'Armonía y tonalidad',
      labelEn: 'Harmony & key',
      score: harmonyScore,
      detailEs:
        harmonicRelation === 'unknown'
          ? 'Falta analizar tonalidad'
          : `${featA.camelot || '?'} → ${featB.camelot || '?'} · ${getHarmonicLabel(harmonicRelation, 'es')}`,
      detailEn:
        harmonicRelation === 'unknown'
          ? 'Key not analyzed yet'
          : `${featA.camelot || '?'} → ${featB.camelot || '?'} · ${getHarmonicLabel(harmonicRelation, 'en')}`,
    },
    {
      id: 'bpm',
      labelEs: 'BPM y tempo',
      labelEn: 'BPM & tempo',
      score: bpmScore,
      detailEs:
        bpmMeta.diff === null
          ? 'Falta BPM en una pista'
          : `${featA.bpm} vs ${featB.bpm} BPM (Δ ${bpmMeta.diff}${bpmMeta.octaveMatched ? ' · mitad/doble' : ''})`,
      detailEn:
        bpmMeta.diff === null
          ? 'BPM missing on one track'
          : `${featA.bpm} vs ${featB.bpm} BPM (Δ ${bpmMeta.diff}${bpmMeta.octaveMatched ? ' · half/double' : ''})`,
    },
    {
      id: 'genre',
      labelEs: 'Género',
      labelEn: 'Genre',
      score: genreScore,
      detailEs:
        featA.genre && featB.genre
          ? sameGenre
            ? `Mismo género: ${featA.genre}`
            : `${featA.genre} vs ${featB.genre}`
          : 'Sin género asignado',
      detailEn:
        featA.genre && featB.genre
          ? sameGenre
            ? `Same genre: ${featA.genre}`
            : `${featA.genre} vs ${featB.genre}`
          : 'Genre not set',
    },
    {
      id: 'mood',
      labelEs: 'Ánimo',
      labelEn: 'Mood',
      score: moodScore,
      detailEs: sameMood
        ? `Ambos ${MOOD_MAP[featA.mood].labelEs}`
        : `${MOOD_MAP[featA.mood].labelEs} vs ${MOOD_MAP[featB.mood].labelEs}`,
      detailEn: sameMood
        ? `Both ${MOOD_MAP[featA.mood].labelEn}`
        : `${MOOD_MAP[featA.mood].labelEn} vs ${MOOD_MAP[featB.mood].labelEn}`,
    },
    {
      id: 'rhythm',
      labelEs: 'Ritmo y energía',
      labelEn: 'Rhythm & energy',
      score: rhythmScoreVal,
      detailEs:
        rhythmScoreVal === null
          ? 'Falta análisis de energía/ritmo'
          : `Energía ${featA.energy ?? '–'} vs ${featB.energy ?? '–'} · Ritmo ${featA.rhythmScore ?? '–'} vs ${featB.rhythmScore ?? '–'}`,
      detailEn:
        rhythmScoreVal === null
          ? 'Energy/rhythm not analyzed yet'
          : `Energy ${featA.energy ?? '–'} vs ${featB.energy ?? '–'} · Rhythm ${featA.rhythmScore ?? '–'} vs ${featB.rhythmScore ?? '–'}`,
    },
    {
      id: 'album',
      labelEs: 'Álbum / artista',
      labelEn: 'Album / artist',
      score: albumScore,
      detailEs: sameAlbum
        ? `Mismo álbum: ${featA.album}`
        : sameArtist
        ? `Mismo artista: ${trackA.artist}`
        : featA.album && featB.album
        ? `${featA.album} vs ${featB.album}`
        : 'Distintos álbumes',
      detailEn: sameAlbum
        ? `Same album: ${featA.album}`
        : sameArtist
        ? `Same artist: ${trackA.artist}`
        : featA.album && featB.album
        ? `${featA.album} vs ${featB.album}`
        : 'Different albums',
    },
    {
      id: 'lyrics',
      labelEs: 'Letras',
      labelEn: 'Lyrics',
      score: lyricsMeta.score,
      detailEs:
        lyricsMeta.score === null
          ? 'Sin letras guardadas para comparar'
          : lyricsMeta.sharedKeywords.length > 0
          ? `Palabras en común: ${lyricsMeta.sharedKeywords.slice(0, 4).join(', ')}`
          : 'Sin palabras clave en común',
      detailEn:
        lyricsMeta.score === null
          ? 'No lyrics saved to compare'
          : lyricsMeta.sharedKeywords.length > 0
          ? `Shared words: ${lyricsMeta.sharedKeywords.slice(0, 4).join(', ')}`
          : 'No shared keywords',
    },
  ];

  // Clean up Spanish harmony detail cleanly
  factors[0].detailEs =
    harmonicRelation === 'unknown'
      ? 'Falta analizar tonalidad'
      : `${featA.camelot || '?'} → ${featB.camelot || '?'} · ${getHarmonicLabel(harmonicRelation, 'es')}`;

  let totalWeight = 0;
  let weightedSum = 0;
  for (const factor of factors) {
    if (!criteria[factor.id] || factor.score === null) continue;
    weightedSum += factor.score * weights[factor.id];
    totalWeight += weights[factor.id];
  }
  const overallScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;

  const reasonsEs: string[] = [];
  const reasonsEn: string[] = [];

  if (harmonicRelation === 'exact' || harmonicRelation === 'adjacent' || harmonicRelation === 'relative') {
    reasonsEs.push(`Armonía ${getHarmonicLabel(harmonicRelation, 'es').toLowerCase()} (${featB.camelot})`);
    reasonsEn.push(`${getHarmonicLabel(harmonicRelation, 'en')} harmony (${featB.camelot})`);
  }
  if (bpmMeta.diff !== null && bpmMeta.diff <= 8) {
    reasonsEs.push(
      bpmMeta.octaveMatched
        ? `BPM compatible ×2/÷2 (${featB.bpm})`
        : `BPM cercano (Δ ${bpmMeta.diff})`
    );
    reasonsEn.push(
      bpmMeta.octaveMatched
        ? `BPM octave match (${featB.bpm})`
        : `Close BPM (Δ ${bpmMeta.diff})`
    );
  }
  if (sameGenre) {
    reasonsEs.push(`Mismo género (${featB.genre})`);
    reasonsEn.push(`Same genre (${featB.genre})`);
  }
  if (sameAlbum) {
    reasonsEs.push(`Mismo álbum`);
    reasonsEn.push(`Same album`);
  }
  if (sameMood) {
    reasonsEs.push(`Ánimo ${MOOD_MAP[featB.mood].labelEs.toLowerCase()}`);
    reasonsEn.push(`${MOOD_MAP[featB.mood].labelEn} mood`);
  }
  if (lyricsMeta.sharedKeywords.length >= 2) {
    reasonsEs.push(`Letras afines (${lyricsMeta.sharedKeywords.slice(0, 2).join(', ')})`);
    reasonsEn.push(`Similar lyrics (${lyricsMeta.sharedKeywords.slice(0, 2).join(', ')})`);
  }

  return {
    trackA,
    trackB,
    overallScore,
    harmonicRelation,
    bpmDiff: bpmMeta.diff,
    octaveMatched: bpmMeta.octaveMatched,
    pitchShiftPct: bpmMeta.pitchShiftPct,
    sameGenre,
    sameAlbum,
    sameMood,
    sameArtist,
    sharedKeywords: lyricsMeta.sharedKeywords,
    factors,
    reasonsEs,
    reasonsEn,
  };
}

export function findSimilarTracks(
  target: LocalAudioTrack,
  pool: LocalAudioTrack[],
  options?: {
    criteria?: Partial<ComparisonCriteria>;
    minScore?: number;
    limit?: number;
    moodFilter?: MoodId | 'all';
    genreFilter?: string;
    requireHarmonic?: boolean;
    getAnalysis?: (id: string) => {
      bpm?: number | null;
      musicalKey?: string | null;
      camelot?: string | null;
      energy?: number | null;
      valence?: number | null;
      rhythmScore?: number | null;
      suggestedMood?: MoodId | null;
    } | null;
  }
): TrackComparisonResult[] {
  const minScore = options?.minScore ?? 0;
  const limit = options?.limit ?? 30;
  const moodFilter = options?.moodFilter || 'all';
  const genreFilterNorm = normalizeText(options?.genreFilter);

  const results: TrackComparisonResult[] = [];
  for (const candidate of pool) {
    if (candidate.id === target.id) continue;
    const feat = resolveTrackFeatures(candidate, options?.getAnalysis?.(candidate.id));
    if (moodFilter !== 'all' && feat.mood !== moodFilter) continue;
    if (genreFilterNorm && !normalizeText(feat.genre).includes(genreFilterNorm)) continue;

    const cmp = compareTracks(target, candidate, {
      criteria: options?.criteria,
      getAnalysis: options?.getAnalysis,
    });
    if (options?.requireHarmonic && !isHarmonicCompatible(
      resolveTrackFeatures(target, options?.getAnalysis?.(target.id)).camelot,
      feat.camelot
    )) {
      continue;
    }
    if (cmp.overallScore < minScore) continue;
    results.push(cmp);
  }

  results.sort((a, b) => b.overallScore - a.overallScore);
  return results.slice(0, limit);
}

/**
 * Greedily orders tracks to maximize harmonic & BPM continuity between consecutive songs.
 */
export function sortTracksHarmonically(
  tracks: LocalAudioTrack[],
  startTrackId?: string,
  getAnalysis?: (id: string) => {
    bpm?: number | null;
    musicalKey?: string | null;
    camelot?: string | null;
    energy?: number | null;
    valence?: number | null;
    rhythmScore?: number | null;
    suggestedMood?: MoodId | null;
  } | null
): LocalAudioTrack[] {
  if (tracks.length <= 2) return [...tracks];

  const remaining = [...tracks];
  let currentIndex = startTrackId
    ? remaining.findIndex((t) => t.id === startTrackId)
    : -1;
  if (currentIndex < 0) currentIndex = 0;

  const ordered: LocalAudioTrack[] = [];
  ordered.push(remaining.splice(currentIndex, 1)[0]);

  while (remaining.length > 0) {
    const prev = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < remaining.length; i += 1) {
      const score = compareTracks(prev, remaining[i], {
        criteria: {
          harmony: true,
          bpm: true,
          mood: true,
          rhythm: true,
          genre: true,
          album: false,
          lyrics: false,
        },
        getAnalysis,
      }).overallScore;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  return ordered;
}

export function buildCatalogCsv(
  tracks: LocalAudioTrack[],
  getAnalysis?: (id: string) => {
    bpm?: number | null;
    musicalKey?: string | null;
    camelot?: string | null;
    energy?: number | null;
    valence?: number | null;
    rhythmScore?: number | null;
    suggestedMood?: MoodId | null;
  } | null
): string {
  const esc = (val: string | number | null | undefined) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const header = [
    'Title',
    'Artist',
    'Album',
    'Genre',
    'BPM',
    'Key',
    'Camelot',
    'Mood',
    'Energy',
    'Valence',
    'Rhythm',
    'DurationSec',
    'HasLyrics',
  ].join(',');

  const rows = tracks.map((t) => {
    const f = resolveTrackFeatures(t, getAnalysis?.(t.id));
    return [
      esc(t.name),
      esc(t.artist),
      esc(f.album),
      esc(f.genre),
      esc(f.bpm ?? ''),
      esc(f.musicalKey ?? ''),
      esc(f.camelot ?? ''),
      esc(f.mood),
      esc(f.energy ?? ''),
      esc(f.valence ?? ''),
      esc(f.rhythmScore ?? ''),
      esc(Math.round((t.durationMs || 0) / 1000)),
      esc(f.lyrics ? 'yes' : 'no'),
    ].join(',');
  });

  return [header, ...rows].join('\n');
}

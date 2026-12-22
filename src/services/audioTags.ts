export interface ParsedAudioTags {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  bpm?: number;
  musicalKey?: string;
  lyrics?: string;
  coverDataUrl?: string;
}

const MAX_COVER_BYTES = 450 * 1024;
const MAX_LYRICS_CHARS = 12000;

const ID3V1_GENRES: string[] = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop',
  'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap',
  'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks',
  'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance',
  'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise',
  'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock',
  'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream',
  'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle',
  'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi',
  'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
  'Folk', 'Folk-Rock', 'National Folk', 'Swing', 'Fast Fusion', 'Bebob', 'Latin', 'Revival',
  'Celtic', 'Bluegrass', 'Avantgarde', 'Gothic Rock', 'Progressive Rock', 'Psychedelic Rock', 'Symphonic Rock', 'Slow Rock',
  'Big Band', 'Chorus', 'Easy Listening', 'Acoustic', 'Humour', 'Speech', 'Chanson', 'Opera',
  'Chamber Music', 'Sonata', 'Symphony', 'Booty Bass', 'Primus', 'Porn Groove', 'Satire', 'Slow Jam',
  'Club', 'Tango', 'Samba', 'Folklore', 'Ballad', 'Power Ballad', 'Rhythmic Soul', 'Freestyle',
  'Duet', 'Punk Rock', 'Drum Solo', 'A capella', 'Euro-House', 'Dance Hall', 'Goa', 'Drum & Bass',
  'Club-House', 'Hardcore', 'Terror', 'Indie', 'BritPop', 'Negerpunk', 'Polsk Punk', 'Beat',
  'Christian Gangsta', 'Heavy Metal', 'Black Metal', 'Crossover', 'Contemporary Christian', 'Christian Rock', 'Merengue', 'Salsa',
  'Thrash Metal', 'Anime', 'JPop', 'Synthpop',
];

function cleanGenreValue(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const codeMatch = trimmed.match(/^\((\d{1,3})\)\s*(.*)$/);
  if (codeMatch) {
    const idx = Number(codeMatch[1]);
    const rest = codeMatch[2].trim();
    if (rest) return rest;
    if (Number.isInteger(idx) && idx >= 0 && idx < ID3V1_GENRES.length) {
      return ID3V1_GENRES[idx];
    }
  }
  const pureNum = trimmed.match(/^(\d{1,3})$/);
  if (pureNum) {
    const idx = Number(pureNum[1]);
    if (Number.isInteger(idx) && idx >= 0 && idx < ID3V1_GENRES.length) {
      return ID3V1_GENRES[idx];
    }
  }
  return trimmed.slice(0, 80);
}

function cleanBpmValue(raw: string): number | undefined {
  const parsed = Number.parseFloat(raw.replace(',', '.').trim());
  if (!Number.isFinite(parsed) || parsed < 40 || parsed > 240) return undefined;
  return Math.round(parsed);
}

function readSyncSafeInt(view: DataView, offset: number): number {
  return (
    ((view.getUint8(offset) & 0x7f) << 21) |
    ((view.getUint8(offset + 1) & 0x7f) << 14) |
    ((view.getUint8(offset + 2) & 0x7f) << 7) |
    (view.getUint8(offset + 3) & 0x7f)
  );
}

function decodeText(bytes: Uint8Array, encoding: number): string {
  try {
    let decoder: TextDecoder;
    if (encoding === 1 || encoding === 2) {
      if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        decoder = new TextDecoder('utf-16be');
        bytes = bytes.subarray(2);
      } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        decoder = new TextDecoder('utf-16le');
        bytes = bytes.subarray(2);
      } else {
        decoder = new TextDecoder(encoding === 2 ? 'utf-16be' : 'utf-16le');
      }
    } else if (encoding === 3) {
      decoder = new TextDecoder('utf-8');
    } else {
      decoder = new TextDecoder('iso-8859-1');
    }
    return decoder.decode(bytes).replace(/\0+$/g, '').trim();
  } catch {
    return '';
  }
}

function findNullTerminator(bytes: Uint8Array, start: number, wide: boolean): number {
  if (wide) {
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
    }
    return -1;
  }
  for (let i = start; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return i;
  }
  return -1;
}

function parseUslt(payload: Uint8Array): string | undefined {
  // Format: [encoding(1)] [lang(3)] [desc + null] [lyrics text]
  if (payload.length < 6) return undefined;
  const encoding = payload[0];
  const wide = encoding === 1 || encoding === 2;
  const descStart = 4;
  const descEnd = findNullTerminator(payload, descStart, wide);
  const textStart = descEnd === -1 ? descStart : descEnd + (wide ? 2 : 1);
  if (textStart >= payload.length) return undefined;
  const text = decodeText(payload.subarray(textStart), encoding).trim();
  if (!text) return undefined;
  return text.slice(0, MAX_LYRICS_CHARS);
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string | undefined {
  if (bytes.length === 0 || bytes.length > MAX_COVER_BYTES) return undefined;
  const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return `data:${safeMime};base64,${btoa(binary)}`;
}

function parseApic(payload: Uint8Array, isV22: boolean): string | undefined {
  if (payload.length < 16) return undefined;
  const encoding = payload[0];
  let mime = 'image/jpeg';
  let pos = 1;

  if (isV22) {
    if (payload.length < 6) return undefined;
    const fmt = String.fromCharCode(payload[1], payload[2], payload[3]).toUpperCase();
    mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
    pos = 4;
  } else {
    const mimeEnd = findNullTerminator(payload, 1, false);
    if (mimeEnd === -1) return undefined;
    const parsedMime = new TextDecoder('iso-8859-1').decode(payload.subarray(1, mimeEnd)).trim();
    if (parsedMime) mime = parsedMime.includes('/') ? parsedMime : `image/${parsedMime}`;
    pos = mimeEnd + 1;
  }

  pos += 1;
  if (pos >= payload.length) return undefined;

  const wide = encoding === 1 || encoding === 2;
  const descEnd = findNullTerminator(payload, pos, wide);
  if (descEnd === -1) return undefined;
  pos = descEnd + (wide ? 2 : 1);

  if (pos >= payload.length) return undefined;
  return bytesToDataUrl(payload.subarray(pos), mime);
}

function parseId3v2(buffer: ArrayBuffer): ParsedAudioTags {
  const tags: ParsedAudioTags = {};
  if (buffer.byteLength < 10) return tags;

  const view = new DataView(buffer);
  const id = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2));
  if (id !== 'ID3') return tags;

  const version = view.getUint8(3);
  if (version < 2 || version > 4) return tags;

  const flags = view.getUint8(5);
  const tagSize = readSyncSafeInt(view, 6);
  const endOffset = Math.min(buffer.byteLength, 10 + tagSize);
  let pos = 10;

  if ((flags & 0x40) !== 0 && version >= 3 && pos + 4 <= endOffset) {
    const extSize =
      version === 4 ? readSyncSafeInt(view, pos) : view.getUint32(pos, false);
    pos += version === 4 ? extSize : extSize + 4;
  }

  const isV22 = version === 2;
  const headerSize = isV22 ? 6 : 10;

  while (pos + headerSize <= endOffset) {
    let frameId = '';
    let frameSize = 0;

    if (isV22) {
      const b0 = view.getUint8(pos);
      if (b0 === 0) break;
      frameId = String.fromCharCode(b0, view.getUint8(pos + 1), view.getUint8(pos + 2));
      frameSize =
        (view.getUint8(pos + 3) << 16) |
        (view.getUint8(pos + 4) << 8) |
        view.getUint8(pos + 5);
    } else {
      const b0 = view.getUint8(pos);
      if (b0 === 0) break;
      frameId = String.fromCharCode(
        b0,
        view.getUint8(pos + 1),
        view.getUint8(pos + 2),
        view.getUint8(pos + 3)
      );
      frameSize =
        version === 4
          ? readSyncSafeInt(view, pos + 4)
          : view.getUint32(pos + 4, false);
    }

    if (frameSize <= 0 || pos + headerSize + frameSize > endOffset) {
      break;
    }

    const payload = new Uint8Array(buffer, pos + headerSize, frameSize);

    if (frameId === 'TIT2' || frameId === 'TT2') {
      const val = decodeText(payload.subarray(1), payload[0]);
      if (val && !tags.title) tags.title = val;
    } else if (frameId === 'TPE1' || frameId === 'TP1') {
      const val = decodeText(payload.subarray(1), payload[0]);
      if (val && !tags.artist) tags.artist = val;
    } else if (frameId === 'TALB' || frameId === 'TAL') {
      const val = decodeText(payload.subarray(1), payload[0]);
      if (val && !tags.album) tags.album = val;
    } else if ((frameId === 'TCON' || frameId === 'TCO') && !tags.genre) {
      const val = cleanGenreValue(decodeText(payload.subarray(1), payload[0]));
      if (val) tags.genre = val;
    } else if ((frameId === 'TBPM' || frameId === 'TBP') && !tags.bpm) {
      const bpm = cleanBpmValue(decodeText(payload.subarray(1), payload[0]));
      if (bpm) tags.bpm = bpm;
    } else if ((frameId === 'TKEY' || frameId === 'TKE') && !tags.musicalKey) {
      const val = decodeText(payload.subarray(1), payload[0]);
      if (val) tags.musicalKey = val.slice(0, 24);
    } else if (frameId === 'USLT' && !tags.lyrics) {
      const lyrics = parseUslt(payload);
      if (lyrics) tags.lyrics = lyrics;
    } else if ((frameId === 'APIC' || frameId === 'PIC') && !tags.coverDataUrl) {
      const cover = parseApic(payload, isV22);
      if (cover) tags.coverDataUrl = cover;
    }

    pos += headerSize + frameSize;
  }

  return tags;
}

function parseId3v1(buffer: ArrayBuffer): ParsedAudioTags {
  const tags: ParsedAudioTags = {};
  if (buffer.byteLength < 128) return tags;
  const start = buffer.byteLength - 128;
  const bytes = new Uint8Array(buffer, start, 128);
  const header = String.fromCharCode(bytes[0], bytes[1], bytes[2]);
  if (header !== 'TAG') return tags;

  const decoder = new TextDecoder('iso-8859-1');
  const title = decoder.decode(bytes.subarray(3, 33)).replace(/\0+$/g, '').trim();
  const artist = decoder.decode(bytes.subarray(33, 63)).replace(/\0+$/g, '').trim();
  const album = decoder.decode(bytes.subarray(63, 93)).replace(/\0+$/g, '').trim();
  const genreByte = bytes[127];

  if (title) tags.title = title;
  if (artist) tags.artist = artist;
  if (album) tags.album = album;
  if (genreByte < ID3V1_GENRES.length) tags.genre = ID3V1_GENRES[genreByte];
  return tags;
}

export function readAudioTags(buffer: ArrayBuffer): ParsedAudioTags {
  try {
    const v2 = parseId3v2(buffer);
    const v1 = parseId3v1(buffer);
    return {
      title: v2.title || v1.title,
      artist: v2.artist || v1.artist,
      album: v2.album || v1.album,
      genre: v2.genre || v1.genre,
      bpm: v2.bpm,
      musicalKey: v2.musicalKey,
      lyrics: v2.lyrics,
      coverDataUrl: v2.coverDataUrl,
    };
  } catch {
    return {};
  }
}

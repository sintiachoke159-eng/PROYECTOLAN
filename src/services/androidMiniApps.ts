export type MiniAppId = 'home' | 'youtube' | 'google' | 'spotify';

export interface ParsedYouTubeLink {
  id: string;
  kind: 'video' | 'playlist';
  embedUrl: string;
  watchUrl: string;
}

export interface ParsedSpotifyLink {
  id: string;
  kind: 'track' | 'album' | 'playlist' | 'artist' | 'episode' | 'show';
  embedUrl: string;
  openUrl: string;
}

const YT_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const YT_LIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/;
const SPOTIFY_ID_RE = /^[a-zA-Z0-9]{15,32}$/;
const SPOTIFY_KINDS = new Set([
  'track',
  'album',
  'playlist',
  'artist',
  'episode',
  'show',
]);

export function parseYouTubeEmbedUrl(raw: string): ParsedYouTubeLink | null {
  const input = raw.trim();
  if (!input) return null;

  if (YT_VIDEO_ID_RE.test(input)) {
    return {
      id: input,
      kind: 'video',
      embedUrl: `https://www.youtube-nocookie.com/embed/${input}?rel=0&modestbranding=1`,
      watchUrl: `https://www.youtube.com/watch?v=${input}`,
    };
  }

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  if (host !== 'youtube.com' && host !== 'youtu.be' && host !== 'youtube-nocookie.com') {
    return null;
  }

  const parts = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' && parts[0] && YT_VIDEO_ID_RE.test(parts[0])) {
    const id = parts[0];
    return {
      id,
      kind: 'video',
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`,
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
    };
  }

  const vParam = url.searchParams.get('v');
  if (vParam && YT_VIDEO_ID_RE.test(vParam)) {
    return {
      id: vParam,
      kind: 'video',
      embedUrl: `https://www.youtube-nocookie.com/embed/${vParam}?rel=0&modestbranding=1`,
      watchUrl: `https://www.youtube.com/watch?v=${vParam}`,
    };
  }

  if (
    parts.length >= 2 &&
    (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') &&
    YT_VIDEO_ID_RE.test(parts[1])
  ) {
    const id = parts[1];
    return {
      id,
      kind: 'video',
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`,
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
    };
  }

  const listParam = url.searchParams.get('list');
  if (listParam && YT_LIST_ID_RE.test(listParam)) {
    return {
      id: listParam,
      kind: 'playlist',
      embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(listParam)}`,
      watchUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(listParam)}`,
    };
  }

  return null;
}

export function parseSpotifyEmbedUrl(raw: string): ParsedSpotifyLink | null {
  const input = raw.trim();
  if (!input) return null;

  const uriMatch = input.match(/^spotify:([a-z]+):([a-zA-Z0-9]+)$/i);
  if (uriMatch) {
    const kind = uriMatch[1].toLowerCase();
    const id = uriMatch[2];
    if (SPOTIFY_KINDS.has(kind) && SPOTIFY_ID_RE.test(id)) {
      const typedKind = kind as ParsedSpotifyLink['kind'];
      return {
        id,
        kind: typedKind,
        embedUrl: `https://open.spotify.com/embed/${typedKind}/${id}?theme=0`,
        openUrl: `https://open.spotify.com/${typedKind}/${id}`,
      };
    }
    return null;
  }

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'open.spotify.com') return null;

  const parts = url.pathname.split('/').filter(Boolean);
  const startIdx = parts[0] && /^intl-[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0]) ? 1 : 0;
  const rawKind = parts[startIdx]?.toLowerCase() === 'embed' ? parts[startIdx + 1]?.toLowerCase() : parts[startIdx]?.toLowerCase();
  const rawId = parts[startIdx]?.toLowerCase() === 'embed' ? parts[startIdx + 2] : parts[startIdx + 1];

  if (rawKind && rawId && SPOTIFY_KINDS.has(rawKind) && SPOTIFY_ID_RE.test(rawId)) {
    const typedKind = rawKind as ParsedSpotifyLink['kind'];
    return {
      id: rawId,
      kind: typedKind,
      embedUrl: `https://open.spotify.com/embed/${typedKind}/${rawId}?theme=0`,
      openUrl: `https://open.spotify.com/${typedKind}/${rawId}`,
    };
  }

  return null;
}

export function buildGoogleSearchUrl(query: string): string {
  const q = query.trim();
  return q ? `https://www.google.com/search?q=${encodeURIComponent(q)}` : 'https://www.google.com/';
}

export function buildYouTubeSearchUrl(query: string): string {
  const q = query.trim();
  return q
    ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
    : 'https://www.youtube.com/';
}

export function buildSpotifySearchUrl(query: string): string {
  const q = query.trim();
  return q
    ? `https://open.spotify.com/search/${encodeURIComponent(q)}`
    : 'https://open.spotify.com/';
}

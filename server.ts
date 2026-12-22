import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { createGoogleDriveRouter } from './server/googleDriveProxy.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env and .env.local if present (container Secrets in process.env take precedence)
dotenv.config({ path: path.resolve(__dirname, '.env') });
dotenv.config({ path: path.resolve(__dirname, '.env.local') });

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  const smallJsonParser = express.json({ limit: '1mb' });
  app.use((req: Request, res: Response, next) => {
    if (req.path === '/api/drive/files/upload') {
      next();
      return;
    }
    smallJsonParser(req, res, next);
  });

  app.use((_req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'drck-evento' });
  });

  let firebaseApiKeyCache: string | null = null;
  const getFirebaseApiKey = (): string => {
    if (firebaseApiKeyCache !== null) return firebaseApiKeyCache;
    try {
      const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
      firebaseApiKeyCache = typeof raw.apiKey === 'string' ? raw.apiKey : '';
    } catch {
      firebaseApiKeyCache = '';
    }
    return firebaseApiKeyCache;
  };

  const artistPhotoCache = new Map<string, { name: string | null; imageUrl: string | null }>();

  app.get('/api/artist-photo', async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQuery || rawQuery.length > 120) {
      res.status(400).json({ found: false, imageUrl: null, error: 'Nombre de artista inválido.' });
      return;
    }

    const forceRefresh = req.query.refresh === '1';
    const cacheKey = rawQuery.toLowerCase();
    if (cacheKey === 'archivo local' || cacheKey === 'local file' || cacheKey === 'unknown') {
      res.json({ found: false, imageUrl: null });
      return;
    }

    const cached = !forceRefresh ? artistPhotoCache.get(cacheKey) : undefined;
    if (cached) {
      res.json({ found: Boolean(cached.imageUrl), ...cached });
      return;
    }

    const fetchWithTimeout = async (url: string, headers?: Record<string, string>) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        return await fetch(url, { headers, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let name: string | null = null;
      let imageUrl: string | null = null;

      // Deezer public artist search (no key required) — prefer high-res portraits
      if (!imageUrl) {
        const dzRes = await fetchWithTimeout(
          `https://api.deezer.com/search/artist?q=${encodeURIComponent(rawQuery)}&limit=1`
        );
        if (dzRes.ok) {
          const dzData = (await dzRes.json()) as {
            data?: Array<{
              name?: string;
              picture_xl?: string;
              picture_big?: string;
              picture_medium?: string;
              picture?: string;
            }>;
          };
          const artist = dzData.data?.[0];
          const url =
            artist?.picture_xl ||
            artist?.picture_big ||
            artist?.picture_medium ||
            artist?.picture;
          if (url && url.startsWith('https://')) {
            name = artist?.name || rawQuery;
            imageUrl = url;
          }
        }
      }

      if (artistPhotoCache.size >= 200) {
        const oldestKey = artistPhotoCache.keys().next().value;
        if (oldestKey) artistPhotoCache.delete(oldestKey);
      }
      artistPhotoCache.set(cacheKey, { name, imageUrl });

      res.json({ found: Boolean(imageUrl), name, imageUrl });
    } catch {
      res.status(502).json({ found: false, imageUrl: null, error: 'No se pudo consultar la foto del artista.' });
    }
  });

  const songVisualCache = new Map<
    string,
    { foundVideo: boolean; videoUrl: string | null; artworkUrl: string | null; label: string | null }
  >();

  app.get('/api/song-visual', async (req: Request, res: Response) => {
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const rawArtist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const cleanArtist =
      rawArtist.toLowerCase() === 'archivo local' || rawArtist.toLowerCase() === 'local file'
        ? ''
        : rawArtist;

    if (!rawTitle && !cleanArtist) {
      res.json({ foundVideo: false, videoUrl: null, artworkUrl: null, label: null });
      return;
    }

    const term = `${cleanArtist} ${rawTitle}`.trim().slice(0, 140);
    const cacheKey = `${cleanArtist.toLowerCase()}::${rawTitle.toLowerCase()}`;
    const cached = songVisualCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const normalize = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const fetchWithTimeout = async (url: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        return await fetch(url, { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let videoUrl: string | null = null;
      let artworkUrl: string | null = null;
      let label: string | null = null;

      // 1) Look for a real matching music video preview via iTunes public search API
      const mvRes = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=musicVideo&limit=3`
      );
      if (mvRes.ok) {
        const mvData = (await mvRes.json()) as {
          results?: Array<{
            trackName?: string;
            artistName?: string;
            previewUrl?: string;
            artworkUrl100?: string;
          }>;
        };
        const normTitle = normalize(rawTitle);
        const normArtist = normalize(cleanArtist);

        const match = (mvData.results || []).find((item) => {
          if (!item.previewUrl || !item.previewUrl.startsWith('https://')) return false;
          const rTitle = normalize(item.trackName || '');
          const rArtist = normalize(item.artistName || '');
          const titleOk =
            !normTitle ||
            rTitle.includes(normTitle) ||
            normTitle.includes(rTitle) ||
            normTitle
              .split(' ')
              .filter((w) => w.length > 2)
              .some((w) => rTitle.includes(w));
          const artistOk =
            !normArtist || rArtist.includes(normArtist) || normArtist.includes(rArtist);
          return titleOk && artistOk;
        });

        if (match?.previewUrl) {
          videoUrl = match.previewUrl;
          label = [match.artistName, match.trackName].filter(Boolean).join(' · ') || null;
          if (match.artworkUrl100) {
            artworkUrl = match.artworkUrl100.replace(/100x100bb/i, '1080x1080bb');
          }
        }
      }

      // 2) Fallback high-res artist photo via Deezer public API if no artwork found
      if (!artworkUrl && cleanArtist) {
        const dzRes = await fetchWithTimeout(
          `https://api.deezer.com/search/artist?q=${encodeURIComponent(cleanArtist)}&limit=1`
        );
        if (dzRes.ok) {
          const dzData = (await dzRes.json()) as {
            data?: Array<{ picture_xl?: string; picture_big?: string; picture_medium?: string }>;
          };
          const a = dzData.data?.[0];
          const url = a?.picture_xl || a?.picture_big || a?.picture_medium;
          if (url && url.startsWith('https://')) {
            artworkUrl = url;
          }
        }
      }

      const payload = {
        foundVideo: Boolean(videoUrl),
        videoUrl,
        artworkUrl,
        label,
      };
      if (songVisualCache.size >= 200) {
        const oldest = songVisualCache.keys().next().value;
        if (oldest) songVisualCache.delete(oldest);
      }
      songVisualCache.set(cacheKey, payload);
      res.json(payload);
    } catch {
      res.json({ foundVideo: false, videoUrl: null, artworkUrl: null, label: null });
    }
  });

  const lyricsCache = new Map<
    string,
    { found: boolean; syncedLyrics: string | null; plainLyrics: string | null; instrumental: boolean }
  >();

  app.get('/api/lyrics', async (req: Request, res: Response) => {
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const rawArtist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const cleanArtist =
      rawArtist.toLowerCase() === 'archivo local' || rawArtist.toLowerCase() === 'local file'
        ? ''
        : rawArtist;

    if (!rawTitle) {
      res.json({ found: false, syncedLyrics: null, plainLyrics: null, instrumental: false });
      return;
    }

    const cacheKey = `${cleanArtist.toLowerCase()}::${rawTitle.toLowerCase()}`;
    const cached = lyricsCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const params = new URLSearchParams({ track_name: rawTitle.slice(0, 140) });
      if (cleanArtist) params.set('artist_name', cleanArtist.slice(0, 140));
      const lrRes = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
        signal: controller.signal,
        headers: { 'User-Agent': 'DRCK-EVENTO/1.0' },
      });

      if (!lrRes.ok) {
        res.json({ found: false, syncedLyrics: null, plainLyrics: null, instrumental: false });
        return;
      }

      const items = (await lrRes.json()) as Array<{
        syncedLyrics?: string | null;
        plainLyrics?: string | null;
        instrumental?: boolean;
      }>;

      const best =
        items.find((item) => Boolean(item.syncedLyrics)) ||
        items.find((item) => Boolean(item.plainLyrics)) ||
        items[0];

      const payload = {
        found: Boolean(best && (best.syncedLyrics || best.plainLyrics || best.instrumental)),
        syncedLyrics: best?.syncedLyrics || null,
        plainLyrics: best?.plainLyrics || null,
        instrumental: Boolean(best?.instrumental),
      };

      if (lyricsCache.size >= 200) {
        const oldest = lyricsCache.keys().next().value;
        if (oldest) lyricsCache.delete(oldest);
      }
      lyricsCache.set(cacheKey, payload);
      res.json(payload);
    } catch {
      res.json({ found: false, syncedLyrics: null, plainLyrics: null, instrumental: false });
    } finally {
      clearTimeout(timer);
    }
  });

  const trackIdentifyCache = new Map<
    string,
    {
      found: boolean;
      title: string | null;
      artist: string | null;
      album: string | null;
      genre: string | null;
      artworkUrl: string | null;
      source: 'itunes' | 'deezer' | 'none';
    }
  >();

  app.get('/api/track-identify', async (req: Request, res: Response) => {
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 160) : '';
    const rawArtist = typeof req.query.artist === 'string' ? req.query.artist.trim().slice(0, 140) : '';
    const rawFile = typeof req.query.fileName === 'string' ? req.query.fileName.trim().slice(0, 180) : '';

    const cleanPiece = (val: string) =>
      val
        .replace(/\.(mp3|wav|m4a|ogg|flac|aac|opus|aiff|aif)$/i, '')
        .replace(/^\d{1,3}\s*[-._)]\s*/, '')
        .replace(/[\[(](?:official|oficial|video|audio|lyric|lyrics|letra|hd|hq|4k|320\s*kbps|mp3|full|remix\s*dj|en\s*vivo|live|clip|visualizer|remaster(?:ed)?)[^\]\)]*[\])]/gi, ' ')
        .replace(/[_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const lowerArtist = rawArtist.toLowerCase();
    const isGenericArtist =
      !lowerArtist ||
      lowerArtist === 'archivo local' ||
      lowerArtist === 'local file' ||
      lowerArtist === 'unknown' ||
      lowerArtist === 'unknown artist' ||
      lowerArtist === 'artista desconocido' ||
      lowerArtist === 'varios' ||
      lowerArtist === 'various artists';

    const cleanedArtist = isGenericArtist ? '' : cleanPiece(rawArtist);
    const cleanedTitle = cleanPiece(rawTitle || rawFile);
    const query = [cleanedArtist, cleanedTitle].filter(Boolean).join(' ').slice(0, 180).trim();

    if (!query || query.length < 2) {
      res.json({
        found: false,
        title: null,
        artist: null,
        album: null,
        genre: null,
        artworkUrl: null,
        source: 'none',
      });
      return;
    }

    const cacheKey = query.toLowerCase();
    const cached = trackIdentifyCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const fetchWithTimeout = async (url: string) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        return await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'DRCK-EVENTO/1.0' },
        });
      } finally {
        clearTimeout(timer);
      }
    };

    const normalizeLoose = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const scoreCandidate = (candTitle: string, candArtist: string) => {
      const qTokens = new Set(normalizeLoose(query).split(' ').filter((w) => w.length >= 2));
      if (qTokens.size === 0) return 0;
      const cTokens = normalizeLoose(`${candArtist} ${candTitle}`).split(' ').filter((w) => w.length >= 2);
      let overlap = 0;
      for (const tok of cTokens) {
        if (qTokens.has(tok)) overlap += 1;
      }
      return overlap / qTokens.size;
    };

    let payload: {
      found: boolean;
      title: string | null;
      artist: string | null;
      album: string | null;
      genre: string | null;
      artworkUrl: string | null;
      source: 'itunes' | 'deezer' | 'none';
    } = {
      found: false,
      title: null,
      artist: null,
      album: null,
      genre: null,
      artworkUrl: null,
      source: 'none',
    };

    try {
      // 1) iTunes Search API (MX catalog gives real Latin/MX genre names with no API key)
      const itUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=5&country=MX`;
      const itRes = await fetchWithTimeout(itUrl);
      if (itRes.ok) {
        const itData = (await itRes.json()) as {
          results?: Array<{
            trackName?: string;
            artistName?: string;
            collectionName?: string;
            primaryGenreName?: string;
            artworkUrl100?: string;
          }>;
        };
        const results = itData.results || [];
        let best: (typeof results)[number] | null = null;
        let bestScore = 0;
        for (const r of results) {
          if (!r.trackName || !r.artistName) continue;
          const s = scoreCandidate(r.trackName, r.artistName);
          if (s > bestScore) {
            bestScore = s;
            best = r;
          }
        }
        if (best && bestScore >= 0.45) {
          payload = {
            found: true,
            title: best.trackName || null,
            artist: best.artistName || null,
            album: best.collectionName || null,
            genre: best.primaryGenreName || null,
            artworkUrl:
              typeof best.artworkUrl100 === 'string' && best.artworkUrl100.startsWith('https://')
                ? best.artworkUrl100.replace('100x100bb', '400x400bb')
                : null,
            source: 'itunes',
          };
        }
      }

      // 2) Fallback: Deezer public track search (strong for Peruvian/Bolivian chicha & cumbia sureña)
      if (!payload.found) {
        const dzUrl = `https://api.deezer.com/search/track?q=${encodeURIComponent(query)}&limit=5`;
        const dzRes = await fetchWithTimeout(dzUrl);
        if (dzRes.ok) {
          const dzData = (await dzRes.json()) as {
            data?: Array<{
              title?: string;
              artist?: { name?: string };
              album?: { id?: number; title?: string; cover_medium?: string; cover_big?: string };
            }>;
          };
          const list = dzData.data || [];
          let best: (typeof list)[number] | null = null;
          let bestScore = 0;
          for (const item of list) {
            if (!item.title || !item.artist?.name) continue;
            const s = scoreCandidate(item.title, item.artist.name);
            if (s > bestScore) {
              bestScore = s;
              best = item;
            }
          }
          if (best && bestScore >= 0.45) {
            let dzGenre: string | null = null;
            if (best.album?.id) {
              try {
                const albRes = await fetchWithTimeout(`https://api.deezer.com/album/${best.album.id}`);
                if (albRes.ok) {
                  const albData = (await albRes.json()) as {
                    genres?: { data?: Array<{ name?: string }> };
                  };
                  const gName = albData.genres?.data?.[0]?.name;
                  if (gName && typeof gName === 'string') dzGenre = gName;
                }
              } catch {
                // ignore optional album genre failure
              }
            }
            const art = best.album?.cover_big || best.album?.cover_medium || null;
            payload = {
              found: true,
              title: best.title || null,
              artist: best.artist?.name || null,
              album: best.album?.title || null,
              genre: dzGenre,
              artworkUrl: art && art.startsWith('https://') ? art : null,
              source: 'deezer',
            };
          }
        }
      }
    } catch {
      // swallow upstream failures and return found: false cleanly
    }

    if (trackIdentifyCache.size >= 300) {
      const oldest = trackIdentifyCache.keys().next().value;
      if (oldest) trackIdentifyCache.delete(oldest);
    }
    trackIdentifyCache.set(cacheKey, payload);
    res.json(payload);
  });

  const itunesProxyCache = new Map<string, { expiresAt: number; data: unknown }>();
  const ALLOWED_ITUNES_ENTITIES = new Set(['song', 'album', 'musicArtist', 'musicTrack']);
  const ALLOWED_ITUNES_ATTRIBUTES = new Set(['artistTerm', 'albumTerm', 'songTerm', 'mixTerm']);
  const ITUNES_CACHE_TTL_MS = 5 * 60 * 1000;

  async function fetchItunesJson(targetUrl: string): Promise<unknown> {
    const now = Date.now();
    const cached = itunesProxyCache.get(targetUrl);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    try {
      const upstream = await fetch(targetUrl, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!upstream.ok) {
        throw new Error(`upstream_${upstream.status}`);
      }
      const data = await upstream.json();
      if (itunesProxyCache.size >= 100) {
        const oldestKey = itunesProxyCache.keys().next().value;
        if (oldestKey) itunesProxyCache.delete(oldestKey);
      }
      itunesProxyCache.set(targetUrl, { expiresAt: now + ITUNES_CACHE_TTL_MS, data });
      return data;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  app.get('/api/itunes/search', async (req: Request, res: Response) => {
    const rawTerm = typeof req.query.term === 'string' ? req.query.term.trim() : '';
    const term = rawTerm.slice(0, 120);
    if (!term) {
      res.status(400).json({ error: { status: 400, message: 'Parámetro term requerido.' } });
      return;
    }

    const rawEntity = typeof req.query.entity === 'string' ? req.query.entity.trim() : 'song';
    const entity = ALLOWED_ITUNES_ENTITIES.has(rawEntity) ? rawEntity : 'song';
    const rawAttr = typeof req.query.attribute === 'string' ? req.query.attribute.trim() : '';
    const attribute = ALLOWED_ITUNES_ATTRIBUTES.has(rawAttr) ? rawAttr : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 18;
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim().toUpperCase() : '';
    const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : '';

    const params = new URLSearchParams({ term, entity, media: 'music', limit: String(limit) });
    if (attribute) params.set('attribute', attribute);
    if (country) params.set('country', country);

    try {
      const data = await fetchItunesJson(`https://itunes.apple.com/search?${params.toString()}`);
      res.json(data);
    } catch {
      res.status(502).json({ error: { status: 502, message: 'No se pudo consultar el catálogo musical.' } });
    }
  });

  app.get('/api/itunes/lookup', async (req: Request, res: Response) => {
    const rawId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!/^\d{1,16}$/.test(rawId)) {
      res.status(400).json({ error: { status: 400, message: 'Parámetro id inválido.' } });
      return;
    }

    const rawEntity = typeof req.query.entity === 'string' ? req.query.entity.trim() : '';
    const entity = ALLOWED_ITUNES_ENTITIES.has(rawEntity) ? rawEntity : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 12;

    const params = new URLSearchParams({ id: rawId, limit: String(limit) });
    if (entity) params.set('entity', entity);

    try {
      const data = await fetchItunesJson(`https://itunes.apple.com/lookup?${params.toString()}`);
      res.json(data);
    } catch {
      res.status(502).json({ error: { status: 502, message: 'No se pudo consultar la ficha solicitada.' } });
    }
  });

  app.use('/api/drive', createGoogleDriveRouter(getFirebaseApiKey));

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: { status: 404, message: 'Endpoint API no encontrado.' } });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
        res.status(404).json({ error: { status: 404, message: 'Ruta no encontrada.' } });
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`DRCK EVENTO server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DRCK EVENTO server:', err);
  process.exit(1);
});

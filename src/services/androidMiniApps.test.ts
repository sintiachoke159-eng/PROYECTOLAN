import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleSearchUrl,
  buildSpotifySearchUrl,
  buildYouTubeSearchUrl,
  parseSpotifyEmbedUrl,
  parseYouTubeEmbedUrl,
} from './androidMiniApps';

test('parseYouTubeEmbedUrl supports watch, short, shorts, live, playlist, and raw IDs', () => {
  const watch = parseYouTubeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(watch?.id, 'dQw4w9WgXcQ');
  assert.equal(watch?.kind, 'video');
  assert.equal(
    watch?.embedUrl,
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1'
  );

  const short = parseYouTubeEmbedUrl('https://youtu.be/aqz-KE-bpKQ?t=12');
  assert.equal(short?.id, 'aqz-KE-bpKQ');

  const shorts = parseYouTubeEmbedUrl('https://youtube.com/shorts/aqz-KE-bpKQ');
  assert.equal(shorts?.id, 'aqz-KE-bpKQ');

  const raw = parseYouTubeEmbedUrl('dQw4w9WgXcQ');
  assert.equal(raw?.id, 'dQw4w9WgXcQ');

  const playlist = parseYouTubeEmbedUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef');
  assert.equal(playlist?.kind, 'playlist');
  assert.ok(playlist?.embedUrl.includes('videoseries?list=PL1234567890abcdef'));

  assert.equal(parseYouTubeEmbedUrl('javascript:alert(1)'), null);
  assert.equal(parseYouTubeEmbedUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
});

test('parseSpotifyEmbedUrl supports web URLs, intl paths, embed URLs, and spotify URIs', () => {
  const track = parseSpotifyEmbedUrl('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=123');
  assert.equal(track?.kind, 'track');
  assert.equal(track?.id, '4uLU6hMCjMI75M1A2tKUQC');
  assert.equal(
    track?.embedUrl,
    'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC?theme=0'
  );

  const intl = parseSpotifyEmbedUrl('https://open.spotify.com/intl-es/playlist/37i9dQZF1DXcBWIGoYBM5M');
  assert.equal(intl?.kind, 'playlist');
  assert.equal(intl?.id, '37i9dQZF1DXcBWIGoYBM5M');

  const uri = parseSpotifyEmbedUrl('spotify:album:1ATL5GLyefJaxhQzSPVrLX');
  assert.equal(uri?.kind, 'album');
  assert.equal(uri?.id, '1ATL5GLyefJaxhQzSPVrLX');

  assert.equal(parseSpotifyEmbedUrl('https://evil.example/track/4uLU6hMCjMI75M1A2tKUQC'), null);
  assert.equal(parseSpotifyEmbedUrl('spotify:user:notallowed1234567'), null);
});

test('search URL builders encode queries safely and fall back to app homes', () => {
  assert.equal(buildGoogleSearchUrl(''), 'https://www.google.com/');
  assert.equal(buildGoogleSearchUrl('mezcla dj 128 bpm'), 'https://www.google.com/search?q=mezcla%20dj%20128%20bpm');
  assert.equal(buildYouTubeSearchUrl('set techno'), 'https://www.youtube.com/results?search_query=set%20techno');
  assert.equal(buildSpotifySearchUrl('house mix'), 'https://open.spotify.com/search/house%20mix');
});

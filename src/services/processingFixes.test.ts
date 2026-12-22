import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  accumulateGoertzelChroma,
  buildGoertzelTargets,
  clearAllTrackAnalysisCache,
  getCachedTrackAnalysis,
  setCachedTrackAnalysis,
} from './bpmDetector';
import { clampFadeWindow, mergeMutedRegions } from './wavExporter';

function makeHanningSine(freqHz: number, sampleRate: number, winSize: number): Float32Array {
  const out = new Float32Array(winSize);
  for (let n = 0; n < winSize; n += 1) {
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (winSize - 1));
    out[n] = Math.sin((2 * Math.PI * freqHz * n) / sampleRate) * hann;
  }
  return out;
}

function strongestPitchClass(chroma: number[]): number {
  let bestIdx = 0;
  for (let i = 1; i < chroma.length; i += 1) {
    if (chroma[i] > chroma[bestIdx]) bestIdx = i;
  }
  return bestIdx;
}

describe('bpmDetector Goertzel chromagram accuracy', () => {
  it('identifies A4 (440 Hz) as pitch class 9 (A)', () => {
    const sr = 44100;
    const targets = buildGoertzelTargets(sr);
    const chroma = new Array<number>(12).fill(0);
    accumulateGoertzelChroma(makeHanningSine(440, sr, 4096), targets, chroma);
    assert.equal(strongestPitchClass(chroma), 9);
  });

  it('identifies C4 (261.63 Hz) as pitch class 0 (C)', () => {
    const sr = 48000;
    const targets = buildGoertzelTargets(sr);
    const chroma = new Array<number>(12).fill(0);
    accumulateGoertzelChroma(makeHanningSine(261.6256, sr, 4096), targets, chroma);
    assert.equal(strongestPitchClass(chroma), 0);
  });
});

describe('clearAllTrackAnalysisCache cancels pending save timer', () => {
  it('does not resurrect deleted entries after debounce delay', async () => {
    const store = new Map<string, string>();
    const prevLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => store.clear(),
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() {
          return store.size;
        },
      },
    });

    try {
      setCachedTrackAnalysis('t1', { bpm: 120, cueSec: 0, outroEndSec: null });
      assert.equal(getCachedTrackAnalysis('t1')?.bpm, 120);
      clearAllTrackAnalysisCache();
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(store.get('sensi_track_analysis_v2'), undefined);
      assert.equal(getCachedTrackAnalysis('t1'), null);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: prevLocalStorage,
      });
    }
  });
});

describe('wavExporter scheduling helpers', () => {
  it('prevents fade-in and fade-out curves from overlapping on short clips', () => {
    const res = clampFadeWindow(10, 12, 1.5, 1.5);
    assert.ok(res.outStart > 10 + res.safeFadeIn);
    assert.ok(res.outStart + res.outDur <= 12 + 1e-9);
  });

  it('merges overlapping or nearly touching muted regions', () => {
    const merged = mergeMutedRegions(
      [
        { startSec: 5.0, endSec: 5.2 },
        { startSec: 5.21, endSec: 5.5 }, // within 2*0.008 + 0.002 gap
        { startSec: 8.0, endSec: 8.3 },
        { startSec: 0.1, endSec: 0.4 }, // outside clip [2, 10]
      ],
      2,
      10,
      0.008
    );
    assert.deepEqual(merged, [
      { startSec: 5.0, endSec: 5.5 },
      { startSec: 8.0, endSec: 8.3 },
    ]);
  });
});

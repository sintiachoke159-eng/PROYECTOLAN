export interface EqBandDef {
  index: number;
  freq: number;
  label: string;
}

export const EQ_BANDS: EqBandDef[] = [
  { index: 0, freq: 60, label: '60' },
  { index: 1, freq: 230, label: '230' },
  { index: 2, freq: 910, label: '910' },
  { index: 3, freq: 3600, label: '3.6k' },
  { index: 4, freq: 12000, label: '12k' },
];

export type EqPresetId = 'flat' | 'bass_boost' | 'club_dj' | 'vocal' | 'electronic' | 'custom';

export interface EqPresetDef {
  id: Exclude<EqPresetId, 'custom'>;
  labelEs: string;
  labelEn: string;
  gains: [number, number, number, number, number];
}

export const EQ_PRESETS: EqPresetDef[] = [
  { id: 'flat', labelEs: 'Plano', labelEn: 'Flat', gains: [0, 0, 0, 0, 0] },
  { id: 'bass_boost', labelEs: 'Bass Boost', labelEn: 'Bass Boost', gains: [7, 4, 0, 0, 1] },
  { id: 'club_dj', labelEs: 'Club DJ', labelEn: 'Club DJ', gains: [6, 2, -1, 3, 5] },
  { id: 'vocal', labelEs: 'Vocal', labelEn: 'Vocal', gains: [-2, 1, 4, 3, 1] },
  { id: 'electronic', labelEs: 'Electrónica', labelEn: 'Electronic', gains: [5, 1, -2, 4, 6] },
];

export const EQ_MIN_GAIN = -12;
export const EQ_MAX_GAIN = 12;

export function clampEqGain(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(EQ_MIN_GAIN, Math.min(EQ_MAX_GAIN, Math.round(value * 2) / 2));
}

export function normalizeEqBands(raw: unknown): [number, number, number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 5) {
    return [0, 0, 0, 0, 0];
  }
  return [
    clampEqGain(Number(raw[0])),
    clampEqGain(Number(raw[1])),
    clampEqGain(Number(raw[2])),
    clampEqGain(Number(raw[3])),
    clampEqGain(Number(raw[4])),
  ];
}

export function matchEqPreset(gains: readonly number[]): EqPresetId {
  for (const preset of EQ_PRESETS) {
    if (
      preset.gains.length === gains.length &&
      preset.gains.every((g, i) => Math.abs(g - (gains[i] ?? 0)) < 0.01)
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export function computeBassEnergy(frequencyBins: ArrayLike<number>): number {
  const len = frequencyBins.length;
  if (len === 0) return 0;
  const bassCount = Math.max(1, Math.min(len, Math.floor(len * 0.16)));
  let sum = 0;
  for (let i = 0; i < bassCount; i++) {
    sum += Number(frequencyBins[i] || 0);
  }
  return Math.max(0, Math.min(1, sum / (bassCount * 255)));
}

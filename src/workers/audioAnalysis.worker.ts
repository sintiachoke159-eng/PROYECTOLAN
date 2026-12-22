import {
  computeTrackAnalysisFromChannels,
  computeWaveformFromChannels,
  encodeWavBytesFromChannels,
  type RawTrackAnalysisResult,
  type RawWaveformResult,
  type WavBitDepthDsp,
} from '../services/audioDspMath';

export type AudioWorkerRequest =
  | {
      id: number;
      type: 'analyze_track';
      channels: Float32Array[];
      sampleRate: number;
      fallbackBpm: number | null;
    }
  | {
      id: number;
      type: 'extract_waveform';
      channel0: Float32Array;
      channel1: Float32Array | null;
      durationSec: number;
      bins: number;
    }
  | {
      id: number;
      type: 'encode_wav';
      channels: Float32Array[];
      sampleRate: number;
      bitDepth: WavBitDepthDsp;
    }
  | {
      id: number;
      type: 'abort';
    };

export type AudioWorkerResponse =
  | {
      id: number;
      type: 'progress';
      fraction: number;
    }
  | {
      id: number;
      type: 'analyze_track_result';
      result: RawTrackAnalysisResult;
    }
  | {
      id: number;
      type: 'extract_waveform_result';
      result: RawWaveformResult | null;
    }
  | {
      id: number;
      type: 'encode_wav_result';
      wavBuffer: ArrayBuffer;
    }
  | {
      id: number;
      type: 'error';
      error: string;
      aborted?: boolean;
    };

const abortedIds = new Set<number>();

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<AudioWorkerRequest>) => void) | null;
  postMessage: (message: AudioWorkerResponse, transfer?: Transferable[]) => void;
};

ctx.onmessage = (ev: MessageEvent<AudioWorkerRequest>) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'abort') {
    abortedIds.add(msg.id);
    return;
  }

  try {
    if (msg.type === 'analyze_track') {
      const result = computeTrackAnalysisFromChannels(
        msg.channels,
        msg.sampleRate,
        msg.fallbackBpm
      );
      ctx.postMessage({ id: msg.id, type: 'analyze_track_result', result });
      return;
    }

    if (msg.type === 'extract_waveform') {
      const result = computeWaveformFromChannels(
        msg.channel0,
        msg.channel1,
        msg.durationSec,
        msg.bins
      );
      const transfers: Transferable[] = result
        ? [
            result.peaks.buffer,
            result.peaksL.buffer,
            result.peaksR.buffer,
            result.rmsL.buffer,
            result.rmsR.buffer,
            result.low.buffer,
            result.mid.buffer,
            result.high.buffer,
          ]
        : [];
      ctx.postMessage({ id: msg.id, type: 'extract_waveform_result', result }, transfers);
      return;
    }

    if (msg.type === 'encode_wav') {
      if (abortedIds.has(msg.id)) {
        abortedIds.delete(msg.id);
        ctx.postMessage({ id: msg.id, type: 'error', error: 'Cancelado', aborted: true });
        return;
      }
      const wavBuffer = encodeWavBytesFromChannels(
        msg.channels,
        msg.sampleRate,
        msg.bitDepth,
        {
          onProgress: (fraction) => {
            ctx.postMessage({ id: msg.id, type: 'progress', fraction });
          },
          isAborted: () => abortedIds.has(msg.id),
        }
      );
      abortedIds.delete(msg.id);
      ctx.postMessage({ id: msg.id, type: 'encode_wav_result', wavBuffer }, [wavBuffer]);
      return;
    }
  } catch (err) {
    const isAborted = err instanceof Error && err.message === 'ABORTED';
    abortedIds.delete(msg.id);
    ctx.postMessage({
      id: msg.id,
      type: 'error',
      error: isAborted ? 'Cancelado' : err instanceof Error ? err.message : 'Worker DSP error',
      aborted: isAborted,
    });
  }
};

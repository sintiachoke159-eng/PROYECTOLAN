import {
  computeTrackAnalysisFromChannels,
  computeWaveformFromChannels,
  encodeWavBytesFromChannels,
  type RawTrackAnalysisResult,
  type RawWaveformResult,
  type WavBitDepthDsp,
} from './audioDspMath';
import type { AudioWorkerRequest, AudioWorkerResponse } from '../workers/audioAnalysis.worker';

interface PendingTask {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  onProgress?: (fraction: number) => void;
  cleanupAbort?: () => void;
}

let workerInstance: Worker | null = null;
let workerUnavailable = false;
let nextRequestId = 1;
const pendingTasks = new Map<number, PendingTask>();

function createAbortError(): DOMException {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Cancelado', 'AbortError');
  }
  const err = new Error('Cancelado') as DOMException;
  (err as unknown as { name: string }).name = 'AbortError';
  return err;
}

function failAllPending(reason: unknown): void {
  for (const task of pendingTasks.values()) {
    task.cleanupAbort?.();
    task.reject(reason);
  }
  pendingTasks.clear();
}

function getAudioWorker(): Worker | null {
  if (workerUnavailable) return null;
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    workerUnavailable = true;
    return null;
  }
  if (workerInstance) return workerInstance;

  try {
    const worker = new Worker(
      new URL('../workers/audioAnalysis.worker.ts', import.meta.url),
      { type: 'module' }
    );
    worker.onmessage = (ev: MessageEvent<AudioWorkerResponse>) => {
      const msg = ev.data;
      if (!msg) return;
      const task = pendingTasks.get(msg.id);
      if (!task) return;

      if (msg.type === 'progress') {
        task.onProgress?.(msg.fraction);
        return;
      }

      pendingTasks.delete(msg.id);
      task.cleanupAbort?.();

      if (msg.type === 'error') {
        task.reject(msg.aborted ? createAbortError() : new Error(msg.error));
        return;
      }
      if (msg.type === 'analyze_track_result') {
        task.resolve(msg.result);
        return;
      }
      if (msg.type === 'extract_waveform_result') {
        task.resolve(msg.result);
        return;
      }
      if (msg.type === 'encode_wav_result') {
        task.resolve(msg.wavBuffer);
      }
    };
    worker.onerror = (err) => {
      workerInstance = null;
      workerUnavailable = true;
      failAllPending(err instanceof ErrorEvent ? err.error || new Error(err.message) : new Error('Worker error'));
    };
    workerInstance = worker;
    return worker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

function dispatchWorkerRequest<T>(
  buildPayload: (id: number) => AudioWorkerRequest,
  transfer: Transferable[],
  options?: {
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
  }
): Promise<T> | null {
  const worker = getAudioWorker();
  if (!worker) return null;
  if (options?.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const id = nextRequestId++;
  return new Promise<T>((resolve, reject) => {
    let cleanupAbort: (() => void) | undefined;
    if (options?.signal) {
      const onAbort = () => {
        if (!pendingTasks.has(id)) return;
        pendingTasks.delete(id);
        cleanupAbort?.();
        try {
          worker.postMessage({ id, type: 'abort' } satisfies AudioWorkerRequest);
        } catch {
          // ignore
        }
        reject(createAbortError());
      };
      options.signal.addEventListener('abort', onAbort, { once: true });
      cleanupAbort = () => options.signal?.removeEventListener('abort', onAbort);
    }

    pendingTasks.set(id, {
      resolve: resolve as (value: unknown) => void,
      reject,
      onProgress: options?.onProgress,
      cleanupAbort,
    });

    try {
      worker.postMessage(buildPayload(id), transfer);
    } catch (err) {
      pendingTasks.delete(id);
      cleanupAbort?.();
      reject(err);
    }
  });
}

function cloneForTransfer(src: Float32Array): Float32Array {
  return src.slice();
}

export async function runTrackAnalysisInWorker(
  channelData: Float32Array[],
  sampleRate: number,
  fallbackBpm: number | null = null,
  options?: { transferChannels?: boolean; signal?: AbortSignal }
): Promise<RawTrackAnalysisResult> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  if (getAudioWorker()) {
    try {
      const channels = options?.transferChannels
        ? channelData
        : channelData.map(cloneForTransfer);
      const transfers: Transferable[] = channels.map((c) => c.buffer);
      const promise = dispatchWorkerRequest<RawTrackAnalysisResult>(
        (id) => ({
          id,
          type: 'analyze_track',
          channels,
          sampleRate,
          fallbackBpm,
        }),
        transfers,
        { signal: options?.signal }
      );
      if (promise) return await promise;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fallback transparently to main thread if Worker fails or rejects
    }
  }
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  return computeTrackAnalysisFromChannels(channelData, sampleRate, fallbackBpm);
}

export async function runWaveformExtractionInWorker(
  channel0: Float32Array,
  channel1: Float32Array | null,
  durationSec: number,
  bins: number,
  options?: { transferChannels?: boolean }
): Promise<RawWaveformResult | null> {
  if (getAudioWorker()) {
    try {
      const c0 = options?.transferChannels ? channel0 : cloneForTransfer(channel0);
      const c1 = channel1
        ? options?.transferChannels
          ? channel1
          : cloneForTransfer(channel1)
        : null;
      const transfers: Transferable[] = c1 ? [c0.buffer, c1.buffer] : [c0.buffer];
      const promise = dispatchWorkerRequest<RawWaveformResult | null>(
        (id) => ({
          id,
          type: 'extract_waveform',
          channel0: c0,
          channel1: c1,
          durationSec,
          bins,
        }),
        transfers
      );
      if (promise) return await promise;
    } catch {
      // Fallback transparently to main thread if Worker fails
    }
  }
  return computeWaveformFromChannels(channel0, channel1, durationSec, bins);
}

export async function runWavEncodingInWorker(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepthDsp = 16,
  options?: {
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
    transferChannels?: boolean;
  }
): Promise<ArrayBuffer> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  if (getAudioWorker()) {
    try {
      const safeChannels = options?.transferChannels
        ? channels
        : channels.map(cloneForTransfer);
      const transfers: Transferable[] = safeChannels.map((c) => c.buffer);
      const promise = dispatchWorkerRequest<ArrayBuffer>(
        (id) => ({
          id,
          type: 'encode_wav',
          channels: safeChannels,
          sampleRate,
          bitDepth,
        }),
        transfers,
        {
          signal: options?.signal,
          onProgress: options?.onProgress,
        }
      );
      if (promise) return await promise;
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      // Fallback transparently to main thread on non-abort Worker failures
    }
  }

  return encodeWavBytesFromChannels(channels, sampleRate, bitDepth, {
    onProgress: options?.onProgress,
    isAborted: () => Boolean(options?.signal?.aborted),
  });
}

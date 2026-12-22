export type DiagnosticStatus = 'ok' | 'warn' | 'error' | 'idle';

export interface DiagnosticCheckItem {
  id: string;
  label: string;
  value: string;
  detail?: string;
  status: DiagnosticStatus;
}

export interface DiagnosticsInput {
  isEs: boolean;
  audioContextState: AudioContextState | 'uninitialized' | 'unsupported';
  sampleRate: number | null;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  attachedDecks: number;
  bypass: boolean;
  keylockSupported: boolean;
  offlineAudioSupported: boolean;
  audioWorkletSupported: boolean;
  online: boolean;
  storageSupported: boolean;
  storagePersisted: boolean;
  storagePercentUsed: number;
  cloudConnected: boolean;
  cloudSyncing: boolean;
  cloudHasError: boolean;
  lastSyncedAt: string | number | null;
  localTrackCount: number;
  localPlaylistCount: number;
  automixEditCount: number;
}

export interface DiagnosticsReport {
  overallStatus: DiagnosticStatus;
  generatedAt: string;
  items: DiagnosticCheckItem[];
}

export function formatLatencyMs(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  return `${value.toFixed(1)} ms`;
}

/**
 * Strips potential email addresses, bearer tokens, or query secrets from diagnostic strings.
 */
export function sanitizeDiagnosticLabel(raw: string): string {
  return raw
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/(token|key|secret|password)=([^&\s]+)/gi, '$1=[redacted]')
    .trim();
}

export function buildDiagnosticsReport(input: DiagnosticsInput): DiagnosticsReport {
  const { isEs } = input;
  const items: DiagnosticCheckItem[] = [];

  // 1. Web Audio Engine
  const audioStatus: DiagnosticStatus =
    input.audioContextState === 'running'
      ? 'ok'
      : input.audioContextState === 'closed' || input.audioContextState === 'unsupported'
        ? 'error'
        : input.audioContextState === 'suspended' || input.audioContextState === 'interrupted'
          ? 'warn'
          : 'idle';
  const audioLabelMap: Record<DiagnosticsInput['audioContextState'], string> = isEs
    ? {
        running: 'Activo',
        suspended: 'Suspendido',
        interrupted: 'Interrumpido',
        closed: 'Cerrado',
        uninitialized: 'En espera',
        unsupported: 'No compatible',
      }
    : {
        running: 'Running',
        suspended: 'Suspended',
        interrupted: 'Interrupted',
        closed: 'Closed',
        uninitialized: 'Standby',
        unsupported: 'Unsupported',
      };
  const srText = input.sampleRate ? `${(input.sampleRate / 1000).toFixed(1)} kHz` : '—';
  const latencyText = formatLatencyMs(input.outputLatencyMs ?? input.baseLatencyMs);
  items.push({
    id: 'audio-engine',
    label: isEs ? 'Motor de audio' : 'Audio engine',
    value: audioLabelMap[input.audioContextState],
    detail: sanitizeDiagnosticLabel(
      `${srText} · ${isEs ? 'latencia' : 'latency'} ${latencyText} · ${input.attachedDecks} decks${
        input.bypass ? ' · bypass' : ''
      }`
    ),
    status: audioStatus,
  });

  // 2. Browser Audio Capabilities
  const caps: string[] = [];
  if (input.offlineAudioSupported) caps.push('WAV');
  if (input.keylockSupported) caps.push('Keylock');
  if (input.audioWorkletSupported) caps.push('Worklet');
  items.push({
    id: 'audio-caps',
    label: isEs ? 'Capacidades DSP' : 'DSP capabilities',
    value: caps.length > 0 ? caps.join(' · ') : isEs ? 'Básicas' : 'Basic',
    detail: sanitizeDiagnosticLabel(
      input.offlineAudioSupported
        ? isEs
          ? 'Exportación 16/24/32-bit lista'
          : '16/24/32-bit export ready'
        : isEs
          ? 'OfflineAudioContext no disponible'
          : 'OfflineAudioContext unavailable'
    ),
    status: input.offlineAudioSupported ? 'ok' : 'warn',
  });

  // 3. Network connectivity
  items.push({
    id: 'network',
    label: isEs ? 'Conectividad' : 'Network',
    value: input.online
      ? isEs
        ? 'En línea'
        : 'Online'
      : isEs
        ? 'Sin conexión (modo local)'
        : 'Offline (local mode)',
    detail: input.online
      ? isEs
        ? 'Sincronización disponible'
        : 'Cloud sync available'
      : isEs
        ? 'Tu biblioteca local sigue operando'
        : 'Local library stays available',
    status: input.online ? 'ok' : 'warn',
  });

  // 4. Local storage health
  let storageStatus: DiagnosticStatus = 'ok';
  if (!input.storageSupported || input.storagePercentUsed >= 90) {
    storageStatus = input.storagePercentUsed >= 90 ? 'error' : 'warn';
  } else if (!input.storagePersisted || input.storagePercentUsed >= 75) {
    storageStatus = 'warn';
  }
  items.push({
    id: 'storage',
    label: isEs ? 'Almacenamiento IndexedDB' : 'IndexedDB storage',
    value: input.storageSupported
      ? `${input.storagePercentUsed.toFixed(1)}% ${isEs ? 'usado' : 'used'}`
      : isEs
        ? 'No soportado'
        : 'Unsupported',
    detail: input.storagePersisted
      ? isEs
        ? 'Persistencia protegida'
        : 'Persistent storage granted'
      : isEs
        ? 'Persistencia estándar'
        : 'Best-effort persistence',
    status: storageStatus,
  });

  // 5. Cloud Sync state (zero credentials/emails/tokens exposed)
  const syncStatus: DiagnosticStatus = input.cloudHasError
    ? 'error'
    : input.cloudConnected
      ? 'ok'
      : 'idle';
  items.push({
    id: 'cloud-sync',
    label: isEs ? 'Sincronización en nube' : 'Cloud sync',
    value: input.cloudHasError
      ? isEs
        ? 'Error de sincronización'
        : 'Sync error'
      : input.cloudSyncing
        ? isEs
          ? 'Sincronizando...'
          : 'Syncing...'
        : input.cloudConnected
          ? isEs
            ? 'Sesión activa'
            : 'Connected'
          : isEs
            ? 'Solo local'
            : 'Local only',
    detail: input.lastSyncedAt
      ? sanitizeDiagnosticLabel(
          `${isEs ? 'Última sync' : 'Last sync'}: ${new Date(input.lastSyncedAt).toLocaleTimeString()}`
        )
      : isEs
        ? 'Sin sincronización reciente'
        : 'No recent sync',
    status: syncStatus,
  });

  // 6. Library footprint
  items.push({
    id: 'library',
    label: isEs ? 'Biblioteca y ediciones' : 'Library & edits',
    value: `${input.localTrackCount} ${isEs ? 'pistas' : 'tracks'}`,
    detail: `${input.localPlaylistCount} playlists · ${input.automixEditCount} AutoMix`,
    status: 'ok',
  });

  const hasError = items.some((i) => i.status === 'error');
  const hasWarn = items.some((i) => i.status === 'warn');
  const overallStatus: DiagnosticStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';

  return {
    overallStatus,
    generatedAt: new Date().toISOString(),
    items,
  };
}

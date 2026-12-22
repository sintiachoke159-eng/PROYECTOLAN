import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  Files,
  GitCompareArrows,
  HardDrive,
  Laptop2,
  Loader2,
  LogOut,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
  ShieldCheck,
  Stethoscope,
  Timer,
  Trash2,
  Upload,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { usePlayer } from '../context/PlayerContext';
import {
  AUTOMIX_EDITS_UPDATED_EVENT,
  collectAllStoredTrackEdits,
} from '../services/automixEditState';
import {
  listCustomArtistProfiles,
  readSavedArtistsPhotoMap,
} from '../services/artistProfilesStore';
import {
  buildPortableBackup,
  getPortableBackupStats,
  isFirestoreQuotaError,
  parsePortableBackup,
  type PortableBackupStats,
  type PortableDataBackup,
} from '../services/dataBackup';
import { audioFxEngine } from '../services/audioFxEngine';
import { clearAllTrackAnalysisCache } from '../services/bpmDetector';
import { clearWaveformCache } from '../services/waveformExtractor';
import {
  buildDiagnosticsReport,
  type DiagnosticStatus,
} from '../services/diagnosticsService';
import { findDuplicateTracks } from '../services/duplicateFinder';
import { getLocalStorageEstimate, requestPersistentStorage } from '../services/localAudioStore';
import { computeStorageSummary, formatStorageBytes, type StorageSummary } from '../services/storageQuota';
import { AccessibilityPanelModal } from '../components/AccessibilityPanelModal';
import {
  applyAccessibilityToDocument,
  DEFAULT_ACCESSIBILITY_SETTINGS,
  getActiveAccessibilityCount,
  loadAccessibilityFromStorage,
  saveAccessibilityToStorage,
  type AccessibilitySettings,
} from '../services/accessibilitySettings';

const SLEEP_PRESETS = [null, 5, 15, 30, 45, 60] as const;

export const SettingsPage: React.FC = () => {
  const {
    configured,
    publicCatalogReady,
    configStatus,
    configError,
    authError,
    clearAuthError,
    publicClientId,
    envSource,
    redirectUri,
    authenticated,
    connecting,
    user,
    prefs,
    route,
    setLanguage,
    updatePrefs,
    recheckConfig,
    connectSpotify,
    navigate,
    notify,
    t,
  } = useAuth();
  const {
    cloudUser,
    cloudSyncing,
    lastSyncedAt,
    lastSnapshot,
    cloudError,
    signInCloud,
    signOutCloud,
    pullCloudSnapshot,
  } = useCloudSync();
  const {
    devices,
    sdkReady,
    sdkStatusMessage,
    refreshDevices,
    transferToDevice,
    localTracks,
    likedLocalIds,
    localPlaylists,
    localHistory,
    crossfadeSeconds,
    analyzeAllLocalTracks,
    sleepTimerMinutes,
    setSleepTimer,
    syncWithCloud,
    restorePortableData,
    removeLocalTrack,
    clearAllMusic,
  } = usePlayer();
  const [copiedUri, setCopiedUri] = useState<string | null>(null);
  const [showCloudData, setShowCloudData] = useState(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const [analyzingAll, setAnalyzingAll] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [checkingStorage, setCheckingStorage] = useState(false);
  const [protectingStorage, setProtectingStorage] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    backup: PortableDataBackup;
    stats: PortableBackupStats;
  } | null>(null);
  const [restoringImport, setRestoringImport] = useState(false);
  const [confirmDeleteTrackId, setConfirmDeleteTrackId] = useState<string | null>(null);
  const [deletingTrackId, setDeletingTrackId] = useState<string | null>(null);
  const [diagnosticsTick, setDiagnosticsTick] = useState(0);
  const [automixEditsVersion, setAutomixEditsVersion] = useState(0);
  const [accessibilityOpen, setAccessibilityOpen] = useState(false);
  const [a11ySettings, setA11ySettings] = useState<AccessibilitySettings>(() =>
    loadAccessibilityFromStorage()
  );
  const activeA11yCount = getActiveAccessibilityCount(a11ySettings);
  const handleChangeA11ySetting = useCallback(
    (key: keyof AccessibilitySettings, value: boolean) => {
      setA11ySettings((prev) => {
        const next = { ...prev, [key]: value };
        saveAccessibilityToStorage(next);
        applyAccessibilityToDocument(next);
        return next;
      });
    },
    []
  );
  const handleResetA11yDefaults = useCallback(() => {
    const next = { ...DEFAULT_ACCESSIBILITY_SETTINGS };
    setA11ySettings(next);
    saveAccessibilityToStorage(next);
    applyAccessibilityToDocument(next);
  }, []);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const backupSectionRef = useRef<HTMLElement | null>(null);
  const isEs = prefs.language === 'es';
  const localAutomixEditCount = useMemo(
    () => Object.keys(collectAllStoredTrackEdits()).length,
    [localTracks.length, automixEditsVersion, diagnosticsTick]
  );

  useEffect(() => {
    const handleEditsUpdated = () => setAutomixEditsVersion((v) => v + 1);
    window.addEventListener(AUTOMIX_EDITS_UPDATED_EVENT, handleEditsUpdated);
    return () => window.removeEventListener(AUTOMIX_EDITS_UPDATED_EVENT, handleEditsUpdated);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const duplicateScan = useMemo(
    () => findDuplicateTracks(localTracks, likedLocalIds),
    [localTracks, likedLocalIds]
  );

  const diagnosticsReport = useMemo(() => {
    const engineDiag = audioFxEngine.getDiagnostics();
    const offlineAudioSupported =
      typeof window !== 'undefined' &&
      ('OfflineAudioContext' in window || 'webkitOfflineAudioContext' in window);
    const audioWorkletSupported =
      typeof window !== 'undefined' &&
      typeof AudioContext !== 'undefined' &&
      'audioWorklet' in AudioContext.prototype;
    return buildDiagnosticsReport({
      isEs,
      audioContextState: engineDiag.contextState,
      sampleRate: engineDiag.sampleRate,
      baseLatencyMs: engineDiag.baseLatencyMs,
      outputLatencyMs: engineDiag.outputLatencyMs,
      attachedDecks: engineDiag.attachedDecks,
      bypass: engineDiag.bypass,
      keylockSupported: engineDiag.keylockSupported,
      offlineAudioSupported,
      audioWorkletSupported,
      online: isOnline,
      storageSupported: Boolean(storageSummary?.supported),
      storagePersisted: Boolean(storageSummary?.persisted),
      storagePercentUsed: storageSummary?.percentUsed ?? 0,
      cloudConnected: Boolean(cloudUser),
      cloudSyncing,
      cloudHasError: Boolean(cloudError),
      lastSyncedAt,
      localTrackCount: localTracks.length,
      localPlaylistCount: localPlaylists.length,
      automixEditCount: localAutomixEditCount,
    });
  }, [
    cloudError,
    cloudSyncing,
    cloudUser,
    diagnosticsTick,
    isEs,
    isOnline,
    lastSyncedAt,
    localAutomixEditCount,
    localPlaylists.length,
    localTracks.length,
    storageSummary,
  ]);

  const handleRefreshDiagnostics = async () => {
    await refreshStorageEstimate();
    setDiagnosticsTick((t) => t + 1);
  };

  const handleRemoveDuplicateTrack = async (trackId: string, trackName: string) => {
    setDeletingTrackId(trackId);
    try {
      await removeLocalTrack(trackId);
      setConfirmDeleteTrackId(null);
      notify(
        isEs
          ? `Copia duplicada eliminada: ${trackName}`
          : `Duplicate copy removed: ${trackName}`,
        'success'
      );
    } catch {
      notify(
        isEs ? 'No se pudo eliminar la copia duplicada.' : 'Could not delete duplicate copy.',
        'error'
      );
    } finally {
      setDeletingTrackId(null);
    }
  };

  const diagnosticStatusStyles: Record<DiagnosticStatus, string> = {
    ok: 'text-emerald-400',
    warn: 'text-amber-400',
    error: 'text-red-400',
    idle: 'text-[#b3b3b3]',
  };

  useEffect(() => {
    if (route.name === 'settings' && route.section === 'backup' && backupSectionRef.current) {
      backupSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [route]);

  const localAudioTotalBytes = useMemo(
    () => localTracks.reduce((sum, track) => sum + (Number(track.sizeBytes) || 0), 0),
    [localTracks]
  );

  const refreshStorageEstimate = useCallback(async () => {
    setCheckingStorage(true);
    try {
      const est = await getLocalStorageEstimate();
      setStorageSummary(computeStorageSummary(est));
    } finally {
      setCheckingStorage(false);
    }
  }, []);

  useEffect(() => {
    void refreshStorageEstimate();
  }, [refreshStorageEstimate, localTracks.length]);

  const handleClearAnalysisCache = () => {
    try {
      clearAllTrackAnalysisCache();
      clearWaveformCache();
      notify(
        isEs
          ? 'Caché DSP y formas de onda limpiadas. Tus canciones siguen intactas.'
          : 'DSP and waveform caches cleared. Your tracks remain intact.',
        'success'
      );
      setDiagnosticsTick((t) => t + 1);
      void refreshStorageEstimate();
    } catch {
      notify(isEs ? 'No se pudo limpiar la caché.' : 'Could not clear cache.', 'error');
    }
  };

  const handleRequestPersistentStorage = async () => {
    setProtectingStorage(true);
    try {
      const granted = await requestPersistentStorage();
      await refreshStorageEstimate();
      notify(
        granted
          ? isEs
            ? 'Almacenamiento local protegido en este navegador.'
            : 'Local storage is now protected in this browser.'
          : isEs
            ? 'El navegador mantiene el almacenamiento estándar por ahora. Descarga un respaldo JSON para mayor seguridad.'
            : 'The browser kept standard storage for now. Download a JSON backup for extra safety.',
        granted ? 'success' : 'info'
      );
    } finally {
      setProtectingStorage(false);
    }
  };

  const handleExportPortableJson = () => {
    try {
      const backup = buildPortableBackup({
        language: prefs.language,
        compactRows: prefs.compactRows,
        crossfadeSeconds,
        localPlaylists,
        localTracks,
        localHistory,
        automixEdits: collectAllStoredTrackEdits(),
        artistProfiles: listCustomArtistProfiles(),
        artistPhotoMap: readSavedArtistsPhotoMap(),
      });
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `drck-evento-datos-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(
        isEs
          ? `Respaldo descargado: ${backup.localPlaylists.length} playlists, ${backup.localTracksMeta.length} canciones y ${Object.keys(backup.automixEdits).length} ediciones AutoMix.`
          : `Backup downloaded: ${backup.localPlaylists.length} playlists, ${backup.localTracksMeta.length} tracks, and ${Object.keys(backup.automixEdits).length} AutoMix edits.`,
        'success'
      );
    } catch {
      notify(
        isEs ? 'No se pudo exportar el respaldo local.' : 'Could not export local backup.',
        'error'
      );
    }
  };

  const handleSelectImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parsePortableBackup(text, prefs.language);
      if (!parsed.ok) {
        notify(parsed.error, 'error');
        return;
      }
      setPendingImport({ fileName: file.name, backup: parsed.backup, stats: parsed.stats });
    } catch {
      notify(
        isEs ? 'No se pudo leer el archivo seleccionado.' : 'Could not read the selected file.',
        'error'
      );
    }
  };

  const handleConfirmRestoreImport = async () => {
    if (!pendingImport) return;
    setRestoringImport(true);
    try {
      const res = await restorePortableData(pendingImport.backup);
      updatePrefs({
        language: pendingImport.backup.prefs.language,
        compactRows: pendingImport.backup.prefs.compactRows,
      });
      setPendingImport(null);
      notify(
        isEs
          ? `Datos restaurados: ${res.playlistsAdded} playlists nuevas, ${res.playlistsUpdated} actualizadas, ${res.editsRestored} ediciones AutoMix y ${res.historyAdded} entradas de historial.`
          : `Data restored: ${res.playlistsAdded} new playlists, ${res.playlistsUpdated} updated, ${res.editsRestored} AutoMix edits, and ${res.historyAdded} history entries.`,
        'success'
      );
    } catch {
      notify(
        isEs ? 'No se pudieron restaurar los datos del respaldo.' : 'Could not restore data from backup.',
        'error'
      );
    } finally {
      setRestoringImport(false);
    }
  };

  const browserCallbackUri =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '';
  const redirectMismatch =
    Boolean(redirectUri && browserCallbackUri && redirectUri !== browserCallbackUri);

  const copyUri = async (value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedUri(value);
      setTimeout(() => setCopiedUri(null), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-8 pb-10 max-w-4xl">
      <div className="flex items-center gap-3">
        <SettingsIcon className="w-7 h-7 text-[#ff6b00]" />
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">{t.topbar.settings}</h1>
      </div>

      {/* Interface Preferences */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-6 space-y-5">
        <h2 className="font-display text-lg font-bold text-white">
          {prefs.language === 'es' ? 'Preferencias de interfaz' : 'Interface preferences'}
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-4 py-2 border-b border-white/[0.06]">
          <div>
            <div className="text-sm font-semibold text-white">
              {prefs.language === 'es' ? 'Idioma de la plataforma' : 'Platform language'}
            </div>
            <div className="text-xs text-[#c4c4c4]">
              {prefs.language === 'es' ? 'Cambia los textos de navegación y controles' : 'Switch UI copy language'}
            </div>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#161616]">
            <button
              type="button"
              onClick={() => setLanguage('es')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                prefs.language === 'es' ? 'bg-[#ff6b00] text-black' : 'text-white'
              }`}
            >
              Español
            </button>
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                prefs.language === 'en' ? 'bg-[#ff6b00] text-black' : 'text-white'
              }`}
            >
              English
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.06]">
          <div>
            <div className="text-sm font-semibold text-white">
              {prefs.language === 'es' ? 'Filas compactas en listas' : 'Compact tracklist density'}
            </div>
            <div className="text-xs text-[#c4c4c4]">
              {prefs.language === 'es' ? 'Muestra más canciones por pantalla' : 'Show more rows per viewport'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => updatePrefs({ compactRows: !prefs.compactRows })}
            className={`w-12 h-6 rounded-full transition-colors p-0.5 ${
              prefs.compactRows ? 'bg-[#ff6b00]' : 'bg-[#242424]'
            }`}
            aria-label="Alternar densidad compacta"
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                prefs.compactRows ? 'translate-x-6' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-white/[0.06]">
          <div>
            <div className="text-sm font-semibold text-white">
              {prefs.language === 'es' ? 'Menú lateral contraído' : 'Collapsed sidebar'}
            </div>
            <div className="text-xs text-[#c4c4c4]">
              {prefs.language === 'es' ? 'Maximiza el área de exploración' : 'Maximize browsing area'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => updatePrefs({ sidebarCollapsed: !prefs.sidebarCollapsed })}
            className={`w-12 h-6 rounded-full transition-colors p-0.5 ${
              prefs.sidebarCollapsed ? 'bg-[#ff6b00]' : 'bg-[#242424]'
            }`}
            aria-label="Alternar barra lateral"
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                prefs.sidebarCollapsed ? 'translate-x-6' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 py-2">
          <div>
            <div className="text-sm font-semibold text-white">
              {isEs ? 'Accesibilidad visual y lectores' : 'Visual & screen reader accessibility'}
            </div>
            <div className="text-xs text-[#c4c4c4]">
              {isEs
                ? 'Texto grande, alto contraste, menos animaciones y foco reforzado'
                : 'Large text, high contrast, reduced motion, and enhanced focus'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAccessibilityOpen(true)}
            className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition-colors shrink-0"
          >
            {isEs
              ? activeA11yCount > 0
                ? `Accesibilidad (${activeA11yCount})`
                : 'Accesibilidad'
              : activeA11yCount > 0
                ? `Accessibility (${activeA11yCount})`
                : 'Accessibility'}
          </button>
        </div>
      </section>

      {/* Save Data & Cloud Backup Hub */}
      <section
        id="guardar-datos"
        ref={backupSectionRef}
        className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/25 p-6 space-y-5 scroll-mt-20"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            {cloudUser ? (
              <Cloud className="w-5 h-5 text-[#ff6b00] shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <CloudOff className="w-5 h-5 text-[#c4c4c4] shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-white">
                {isEs ? 'Guardar datos y respaldo' : 'Save data & backup'}
              </h2>
              <p className="text-xs text-[#c4c4c4]">
                {isEs
                  ? 'Respalda tus playlists, ediciones AutoMix, favoritos, historial y preferencias en la nube o en un archivo JSON.'
                  : 'Back up your playlists, AutoMix edits, favorites, history, and preferences to the cloud or a JSON file.'}
              </p>
            </div>
          </div>
          {cloudUser ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const next = !showCloudData;
                  setShowCloudData(next);
                  if (next) await pullCloudSnapshot();
                }}
                className="h-9 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1.5"
              >
                {showCloudData ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showCloudData ? (isEs ? 'Ocultar datos' : 'Hide data') : isEs ? 'Ver datos' : 'View data'}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  setSavingCloud(true);
                  try {
                    await syncWithCloud({ force: true });
                  } finally {
                    setSavingCloud(false);
                  }
                }}
                disabled={savingCloud || cloudSyncing}
                className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                {savingCloud || cloudSyncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{savingCloud || cloudSyncing ? (isEs ? 'Guardando...' : 'Saving...') : isEs ? 'Guardar datos ahora' : 'Save data now'}</span>
              </button>
              <button
                type="button"
                onClick={signOutCloud}
                className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-red-500/20 text-xs font-semibold text-[#d4d4d4] hover:text-red-300 flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{isEs ? 'Salir' : 'Sign out'}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={cloudSyncing}
              onClick={() => void signInCloud()}
              className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer shrink-0 self-start sm:self-center"
            >
              {cloudSyncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cloud className="w-3.5 h-3.5" />}
              <span>{isEs ? 'Iniciar sesión con Google' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>

        {/* Local Portable Backup Export / Import */}
        <div className="rounded-xl bg-[#060606] border border-white/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-white">
                {isEs ? 'Copia de seguridad local (.json)' : 'Local backup file (.json)'}
              </div>
              <div className="text-xs text-[#c4c4c4] font-mono-tabular">
                {localTracks.length} {isEs ? 'canciones' : 'tracks'} · {localPlaylists.length} playlists · {localAutomixEditCount} AutoMix · {localHistory.length} {isEs ? 'historial' : 'history'}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportPortableJson}
                className="h-9 px-4 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isEs ? 'Descargar respaldo (.json)' : 'Download backup (.json)'}</span>
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                aria-label={isEs ? 'Seleccionar archivo de respaldo JSON' : 'Select JSON backup file'}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSelectImportFile(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="h-9 px-4 rounded-full bg-[#161616] hover:bg-[#242424] border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#ff6b00]" />
                <span>{isEs ? 'Restaurar archivo' : 'Restore file'}</span>
              </button>
            </div>
          </div>

          {pendingImport && (
            <div className="rounded-lg bg-[#141414] border border-[#ff6b00]/40 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs space-y-0.5 min-w-0">
                <div className="font-bold text-white truncate">
                  {isEs ? `Confirmar restauración: ${pendingImport.fileName}` : `Confirm restore: ${pendingImport.fileName}`}
                </div>
                <div className="text-[#d4d4d4] font-mono-tabular">
                  {pendingImport.stats.playlists} playlists · {pendingImport.stats.tracksMeta} {isEs ? 'metadatos' : 'tracks'} · {pendingImport.stats.automixEdits} AutoMix · {pendingImport.stats.history} {isEs ? 'historial' : 'history'} · {pendingImport.stats.artistProfiles} {isEs ? 'artistas' : 'artists'}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={restoringImport}
                  onClick={() => void handleConfirmRestoreImport()}
                  className="h-8 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {restoringImport ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>{isEs ? 'Restaurar datos' : 'Restore data'}</span>
                </button>
                <button
                  type="button"
                  disabled={restoringImport}
                  onClick={() => setPendingImport(null)}
                  className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                >
                  {t.common.cancel}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live Firestore Connection Info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[#060606] border border-white/[0.05] space-y-1">
            <div className="text-[#c4c4c4] flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-[#ff6b00]" />
              <span>{isEs ? 'Proyecto conectado' : 'Connected project'}</span>
            </div>
            <div className="font-mono-tabular text-white font-semibold truncate">
              {firebaseConfig.projectId}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#060606] border border-white/[0.05] space-y-1">
            <div className="text-[#c4c4c4]">Base de datos (Firestore)</div>
            <div className="font-mono-tabular text-[#ff6b00] font-semibold truncate">
              {firebaseConfig.firestoreDatabaseId}
            </div>
          </div>
        </div>

        <p className="text-xs text-[#c7c7c7] leading-relaxed">
          {isEs
            ? 'Sincroniza entre dispositivos tus playlists locales, etiquetas, fotos de artistas (enlaces), canciones favoritas, historial y crossfade. Por el límite de 1 MB de Firestore, los archivos de audio y video se conservan guardados en IndexedDB dentro de cada dispositivo.'
            : 'Syncs local playlists, tags, artist photo URLs, favorites, play history, and crossfade across devices. Due to Firestore’s 1 MB document limit, audio and video files remain stored locally in IndexedDB on each device.'}
        </p>

        {cloudUser && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[#060606] border border-white/[0.05] text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-white font-semibold truncate">
                {cloudUser.displayName || cloudUser.email} ({cloudUser.email})
              </span>
              <span className="text-[#ff6b00]">
                {lastSyncedAt
                  ? `${isEs ? 'Sincronizado' : 'Synced'}: ${new Date(lastSyncedAt).toLocaleString()}`
                  : isEs
                  ? 'Conectado'
                  : 'Connected'}
              </span>
            </div>

            {lastSnapshot && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
                <div className="p-3 rounded-xl bg-[#060606] border border-white/[0.05]">
                  <div className="font-display text-xl font-extrabold text-white">
                    {lastSnapshot.localMeta.length}
                  </div>
                  <div className="text-[11px] text-[#c4c4c4] mt-0.5">
                    {isEs ? 'Canciones' : 'Tracks'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#060606] border border-white/[0.05]">
                  <div className="font-display text-xl font-extrabold text-white">
                    {lastSnapshot.playlists.length}
                  </div>
                  <div className="text-[11px] text-[#c4c4c4] mt-0.5">Playlists</div>
                </div>
                <div className="p-3 rounded-xl bg-[#060606] border border-white/[0.05]">
                  <div className="font-display text-xl font-extrabold text-white">
                    {lastSnapshot.history.length}
                  </div>
                  <div className="text-[11px] text-[#c4c4c4] mt-0.5">
                    {isEs ? 'Historial' : 'History'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#060606] border border-white/[0.05]">
                  <div className="font-display text-xl font-extrabold text-white">
                    {(lastSnapshot.automixEdits || []).length}
                  </div>
                  <div className="text-[11px] text-[#c4c4c4] mt-0.5">AutoMix</div>
                </div>
              </div>
            )}

            {showCloudData && lastSnapshot && (
              <div className="rounded-xl bg-[#060606] border border-white/[0.08] p-4 space-y-4 text-xs max-h-80 overflow-y-auto">
                <div>
                  <div className="font-bold text-white mb-1.5">
                    {isEs ? 'Playlists en Firestore' : 'Playlists in Firestore'} (
                    {lastSnapshot.playlists.length})
                  </div>
                  {lastSnapshot.playlists.length === 0 ? (
                    <p className="text-[#a6a6a6]">
                      {isEs ? 'Sin playlists guardadas todavía.' : 'No playlists saved yet.'}
                    </p>
                  ) : (
                    <ul className="space-y-1 text-[#d4d4d4]">
                      {lastSnapshot.playlists.map((pl) => (
                        <li key={pl.id} className="flex justify-between gap-2">
                          <span className="truncate font-medium">{pl.name}</span>
                          <span className="text-[#a6a6a6] shrink-0">
                            {pl.trackIds.length} {isEs ? 'pistas' : 'tracks'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="pt-3 border-t border-white/[0.06]">
                  <div className="font-bold text-white mb-1.5">
                    {isEs ? 'Metadatos de canciones en Firestore' : 'Track metadata in Firestore'} (
                    {lastSnapshot.localMeta.length})
                  </div>
                  {lastSnapshot.localMeta.length === 0 ? (
                    <p className="text-[#a6a6a6]">
                      {isEs ? 'Sin metadatos guardados todavía.' : 'No track metadata saved yet.'}
                    </p>
                  ) : (
                    <ul className="space-y-1 text-[#d4d4d4]">
                      {lastSnapshot.localMeta.slice(0, 20).map((m) => (
                        <li key={m.trackId} className="flex justify-between gap-2">
                          <span className="truncate">
                            {m.name} <span className="text-[#a6a6a6]">· {m.artist}</span>
                          </span>
                          <span className={m.liked ? 'text-[#ff6b00] shrink-0' : 'text-[#a6a6a6] shrink-0'}>
                            {m.liked ? (isEs ? 'Favorita' : 'Liked') : '—'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {cloudError && (
          <div className="rounded-lg bg-red-950/35 border border-red-500/35 p-3 text-xs text-red-200 space-y-1">
            <p>{cloudError}</p>
            {isFirestoreQuotaError(cloudError) && (
              <a
                href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`}
                target="_blank"
                rel="noreferrer"
                className="inline-block text-[#ff9b52] underline font-semibold"
              >
                {isEs ? 'Ver cuota en Firebase Console' : 'View quota in Firebase Console'}
              </a>
            )}
          </div>
        )}
      </section>

      {/* Local Storage Quota (IndexedDB) */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-[#ff6b00]" />
            <h2 className="font-display text-lg font-bold text-white">
              {isEs ? 'Almacenamiento local (IndexedDB)' : 'Local storage (IndexedDB)'}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!storageSummary?.persisted && (
              <button
                type="button"
                onClick={() => void handleRequestPersistentStorage()}
                disabled={protectingStorage}
                className="h-8 px-3.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {protectingStorage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>{isEs ? 'Proteger datos' : 'Protect data'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void refreshStorageEstimate()}
              disabled={checkingStorage}
              className="h-8 px-3 rounded-full bg-[#161616] hover:bg-[#222222] text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingStorage ? 'animate-spin' : ''}`} />
              <span>{isEs ? 'Actualizar' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={handleClearAnalysisCache}
              className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5 text-[#ff6b00]" />
              <span>{isEs ? 'Limpiar caché DSP' : 'Clear DSP cache'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[#060606] border border-white/[0.05]">
            <div className="text-[#c4c4c4]">{isEs ? 'Audios locales' : 'Local audio'}</div>
            <div className="font-display text-xl font-extrabold text-white mt-0.5 font-mono-tabular">
              {formatStorageBytes(localAudioTotalBytes)}
            </div>
            <div className="text-[11px] text-[#a6a6a6] mt-0.5 font-mono-tabular">
              {localTracks.length} {isEs ? 'pistas' : 'tracks'}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#060606] border border-white/[0.05]">
            <div className="text-[#c4c4c4]">{isEs ? 'Uso del navegador' : 'Browser usage'}</div>
            <div className="font-display text-xl font-extrabold text-white mt-0.5 font-mono-tabular">
              {storageSummary?.supported ? formatStorageBytes(storageSummary.usageBytes) : '—'}
            </div>
            <div className="text-[11px] text-[#a6a6a6] mt-0.5 font-mono-tabular">
              {storageSummary?.supported && storageSummary.quotaBytes > 0
                ? `${isEs ? 'de' : 'of'} ${formatStorageBytes(storageSummary.quotaBytes)}`
                : isEs
                  ? 'Cuota no disponible'
                  : 'Quota unavailable'}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#060606] border border-white/[0.05]">
            <div className="text-[#c4c4c4]">{isEs ? 'Persistencia' : 'Persistence'}</div>
            <div
              className={`font-display text-base font-bold mt-1 ${
                storageSummary?.persisted ? 'text-emerald-400' : 'text-[#d4d4d4]'
              }`}
            >
              {storageSummary === null
                ? isEs
                  ? 'Comprobando...'
                  : 'Checking...'
                : storageSummary.persisted
                  ? isEs
                    ? 'Protegido'
                    : 'Protected'
                  : isEs
                    ? 'Estándar'
                    : 'Best effort'}
            </div>
            <div className="text-[11px] text-[#a6a6a6] mt-0.5">
              {storageSummary?.persisted
                ? isEs
                  ? 'El navegador evita borrar tus datos.'
                  : 'Browser avoids auto-evicting data.'
                : isEs
                  ? 'Se protege automáticamente al subir audio.'
                  : 'Protected automatically after uploading.'}
            </div>
          </div>
        </div>

        {storageSummary?.supported && storageSummary.quotaBytes > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#c4c4c4] font-mono-tabular">
              <span>{storageSummary.percentUsed.toFixed(1)}% {isEs ? 'utilizado' : 'used'}</span>
              <span>{formatStorageBytes(storageSummary.availableBytes)} {isEs ? 'disponible' : 'available'}</span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={Math.round(storageSummary.percentUsed)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={isEs ? 'Uso de almacenamiento local' : 'Local storage usage'}
              className="h-2 rounded-full bg-white/[0.08] overflow-hidden"
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  storageSummary.level === 'critical'
                    ? 'bg-red-500'
                    : storageSummary.level === 'warning'
                      ? 'bg-amber-400'
                      : 'bg-[#ff6b00]'
                }`}
                style={{ width: `${Math.max(storageSummary.usageBytes > 0 ? 1 : 0, storageSummary.percentUsed)}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Playback Controls: Audio Analysis & Sleep Timer */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-6 space-y-5">
        <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
          <Timer className="w-5 h-5 text-[#ff6b00]" />
          <span>{isEs ? 'Reproducción y temporizador' : 'Playback & sleep timer'}</span>
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-b border-white/[0.06]">
          <div>
            <div className="text-sm font-semibold text-white">
              {isEs ? 'Análisis musical (BPM, tonalidad y ánimo)' : 'Audio analysis (BPM, key & mood)'}
            </div>
            <div className="text-xs text-[#c4c4c4]">
              {isEs
                ? `Analiza tus ${localTracks.length} pistas locales para compararlas y mezclar armónicamente.`
                : `Analyze your ${localTracks.length} local tracks for comparison and harmonic mixing.`}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={analyzingAll || localTracks.length === 0}
              onClick={async () => {
                setAnalyzingAll(true);
                try {
                  await analyzeAllLocalTracks({ force: false });
                } finally {
                  setAnalyzingAll(false);
                }
              }}
              className="h-8 px-3.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {analyzingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Activity className="w-3.5 h-3.5" />
              )}
              <span>{analyzingAll ? (isEs ? 'Analizando...' : 'Analyzing...') : isEs ? 'Analizar biblioteca' : 'Analyze library'}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate({ name: 'analyze' })}
              className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <GitCompareArrows className="w-3.5 h-3.5 text-[#ff6b00]" />
              <span>{isEs ? 'Abrir análisis' : 'Open analyzer'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="text-sm font-semibold text-white">
            {isEs ? 'Temporizador de apagado automático' : 'Auto sleep timer'}
          </div>
          <div className="flex flex-wrap gap-2">
            {SLEEP_PRESETS.map((mins) => {
              const active = mins === null ? sleepTimerMinutes === null : sleepTimerMinutes === mins;
              return (
                <button
                  key={mins ?? 'off'}
                  type="button"
                  onClick={() => setSleepTimer(mins)}
                  className={`h-8 px-4 rounded-full text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#ff6b00] text-black'
                      : 'bg-[#161616] text-[#d4d4d4] hover:bg-[#222222] hover:text-white'
                  }`}
                >
                  {mins === null ? (isEs ? 'Apagado' : 'Off') : `${mins} min`}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-white">
              {isEs ? 'Vaciar interfaz y música' : 'Clear interface & music'}
            </div>
            <div className="text-xs text-[#c4c4c4]">
              {isEs
                ? 'Elimina todas las canciones guardadas, playlists locales, historial, cola y ajustes de Automix.'
                : 'Removes all saved songs, local playlists, history, queue, and Automix edits.'}
            </div>
          </div>
          {!confirmClearOpen ? (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="h-8 px-3.5 rounded-full bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isEs ? 'Vaciar todo' : 'Clear all'}</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={clearingAll}
                onClick={async () => {
                  setClearingAll(true);
                  try {
                    await clearAllMusic({ includeCloud: Boolean(cloudUser) });
                    setConfirmClearOpen(false);
                  } finally {
                    setClearingAll(false);
                  }
                }}
                className="h-8 px-3.5 rounded-full bg-red-600 hover:bg-red-500 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {clearingAll ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {cloudUser
                    ? isEs
                      ? 'Confirmar (local + nube)'
                      : 'Confirm (local + cloud)'
                    : isEs
                    ? 'Confirmar vaciado'
                    : 'Confirm clear'}
                </span>
              </button>
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setConfirmClearOpen(false)}
                className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold"
              >
                {t.common.cancel}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Duplicate Finder (never auto-deletes) */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <Files className="w-5 h-5 text-[#ff6b00] shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                {isEs ? 'Revisión de duplicados' : 'Duplicate review'}
              </h2>
              <p className="text-xs text-[#c4c4c4]">
                {isEs
                  ? 'Detecta archivos repetidos por tamaño, duración o metadatos. Nunca elimina canciones automáticamente.'
                  : 'Detects likely repeated files by size, duration, or metadata. Never deletes tracks automatically.'}
              </p>
            </div>
          </div>
          {duplicateScan.duplicateTrackCount > 0 && (
            <div className="text-xs font-mono-tabular text-amber-300 font-semibold">
              {duplicateScan.duplicateTrackCount}{' '}
              {isEs ? 'duplicados' : 'duplicates'}
              {duplicateScan.reclaimableBytes > 0
                ? ` · ${formatStorageBytes(duplicateScan.reclaimableBytes)} ${isEs ? 'recuperables' : 'reclaimable'}`
                : ''}
            </div>
          )}
        </div>

        {duplicateScan.groups.length === 0 ? (
          <div className="rounded-xl bg-[#060606] border border-white/[0.05] px-4 py-3.5 text-xs text-[#d4d4d4] flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              {isEs
                ? 'Sin archivos duplicados detectados en tu biblioteca local.'
                : 'No duplicate files detected in your local library.'}
            </span>
          </div>
        ) : (
          <div className="space-y-3">
            {duplicateScan.groups.slice(0, 12).map((group) => (
              <div
                key={group.key}
                className="rounded-xl bg-[#060606] border border-white/[0.06] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#a6a6a6]">
                  <span className="font-semibold text-white">
                    {group.tracks.length} {isEs ? 'copias similares' : 'similar copies'} ·{' '}
                    {group.reason === 'size_and_duration'
                      ? isEs
                        ? 'mismo tamaño y duración'
                        : 'matching size & duration'
                      : isEs
                        ? 'mismo título, artista y duración'
                        : 'matching title, artist & duration'}
                  </span>
                  {group.reclaimableBytes > 0 && (
                    <span className="font-mono-tabular">
                      {formatStorageBytes(group.reclaimableBytes)}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-white/[0.05]">
                  {group.tracks.map((track) => {
                    const isRecommended = track.id === group.recommendedKeepId;
                    const confirming = confirmDeleteTrackId === track.id;
                    const busy = deletingTrackId === track.id;
                    const durSec = Math.round((track.durationMs || 0) / 1000);
                    const durLabel =
                      durSec > 0
                        ? `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}`
                        : '—';
                    return (
                      <div
                        key={track.id}
                        className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-white font-semibold truncate">{track.name}</span>
                            {isRecommended && (
                              <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                                {isEs ? 'Conservar' : 'Keep'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#a6a6a6] font-mono-tabular truncate">
                            {track.artist || (isEs ? 'Sin artista' : 'Unknown artist')} · {durLabel} ·{' '}
                            {formatStorageBytes(track.sizeBytes || 0)}
                          </div>
                        </div>

                        {!confirming ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteTrackId(track.id)}
                            className="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-red-500/20 text-[#d4d4d4] hover:text-red-300 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{isEs ? 'Eliminar copia' : 'Remove copy'}</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveDuplicateTrack(track.id, track.name)}
                              className="h-7 px-3 rounded-full bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              {busy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                              <span>{isEs ? 'Confirmar' : 'Confirm'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteTrackId(null)}
                              className="h-7 px-2.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold"
                            >
                              {t.common.cancel}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* System Diagnostics Panel (read-only metrics, zero secrets) */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <Stethoscope className="w-5 h-5 text-[#ff6b00] shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                {isEs ? 'Diagnóstico del sistema' : 'System diagnostics'}
              </h2>
              <p className="text-xs text-[#c4c4c4]">
                {isEs
                  ? 'Estado real del motor de audio, red, almacenamiento local y sincronización (sin credenciales ni tokens).'
                  : 'Live status of audio engine, network, local storage, and sync (no credentials or tokens exposed).'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleRefreshDiagnostics()}
            disabled={checkingStorage}
            className="h-8 px-3 rounded-full bg-[#161616] hover:bg-[#222222] text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingStorage ? 'animate-spin' : ''}`} />
            <span>{isEs ? 'Actualizar diagnóstico' : 'Refresh diagnostics'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {diagnosticsReport.items.map((item) => (
            <div
              key={item.id}
              className="p-3.5 rounded-xl bg-[#060606] border border-white/[0.05] space-y-1 min-w-0"
            >
              <div className="text-[#a6a6a6] flex items-center justify-between gap-2">
                <span className="truncate">{item.label}</span>
                <span className={`text-[10px] font-bold uppercase ${diagnosticStatusStyles[item.status]}`}>
                  {item.status === 'ok'
                    ? 'OK'
                    : item.status === 'warn'
                      ? isEs
                        ? 'Aviso'
                        : 'Warn'
                      : item.status === 'error'
                        ? 'Error'
                        : isEs
                          ? 'Espera'
                          : 'Idle'}
                </span>
              </div>
              <div className="font-mono-tabular text-sm font-bold text-white truncate">
                {item.value}
              </div>
              {item.detail && (
                <div className="text-[11px] text-[#9e9e9e] font-mono-tabular truncate">
                  {item.detail}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Google Drive Synchronization */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-white">
              {isEs ? 'Sincronización con Google Drive' : 'Google Drive Synchronization'}
            </h2>
            <p className="text-xs text-[#c4c4c4] mt-1">
              {isEs
                ? 'Spotify fue eliminado permanentemente. Toda tu biblioteca se sincroniza mediante Google Drive y audio local.'
                : 'Spotify has been permanently removed. Your library syncs through Google Drive and local audio.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate({ name: 'drive' })}
            className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold transition-colors cursor-pointer"
          >
            {isEs ? 'Abrir Google Drive' : 'Open Google Drive'}
          </button>
        </div>
      </section>

      <AccessibilityPanelModal
        open={accessibilityOpen}
        onClose={() => setAccessibilityOpen(false)}
        settings={a11ySettings}
        onChangeSetting={handleChangeA11ySetting}
        onResetDefaults={handleResetA11yDefaults}
        isEs={isEs}
      />
    </div>
  );
};

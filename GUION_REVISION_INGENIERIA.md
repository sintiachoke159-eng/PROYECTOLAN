# Guion Maestro de Revisión Técnica — *DRCK EVENTO / RMZ_VEVTO DRIVE*

> **Documento actualizado para revisión con ingeniero de software / arquitecto frontend, audio & nube.**  
> Cubre: arquitectura general, sistema visual, almacenamiento en 4 capas (IndexedDB, `localStorage`, Firestore y Google Drive), autenticación OAuth / `AccessGate` / reintento automático (`CloudSyncContext`), motor de audio en tiempo real y exportación WAV, backend Express, seguridad, mapa de módulos actual, pruebas verificadas y roadmap priorizado.  
> **Fecha de corte:** 21 de diciembre de 2026  
> **Volumen auditado:** **81,069 líneas** TypeScript/TSX/CSS (`17` páginas, `49` componentes, `48` servicios + `30` archivos de test, `5` contextos, `server.ts` + `server/googleDriveProxy.ts`).

---

## Agenda sugerida de la reunión (45–60 min)

| Bloque | Tiempo | Tema |
| --- | --- | --- |
| 1 | 5 min | Resumen ejecutivo, stack y entornos activos |
| 2 | 5 min | Sistema visual, color, tipografía y panel táctil flotante (`FloatingPad`) |
| 3 | 12 min | Almacenamiento en 4 capas (IndexedDB, `localStorage`, Firestore, Google Drive) |
| 4 | 10 min | Google Auth OAuth, `AccessGate`, estado unificado y reintento automático |
| 5 | 10 min | Temporizadores, Web Audio API en tiempo real, análisis DSP y exportación WAV |
| 6 | 8 min | Backend (`server.ts`, `googleDriveProxy.ts`), reglas Firestore y seguridad |
| 7 | 5 min | Diagnóstico de calidad, suite de pruebas (`159/159`) y roadmap priorizado |

---

## 1. Resumen Ejecutivo y Stack Tecnológico

**Qué es la plataforma:** Aplicación web SPA orientada a DJs, eventos y curación musical directamente desde el navegador. Incluye escritorio y explorador de archivos estilo Windows, doble deck con AutoMix multipista, análisis BPM/tonalidad/Camelot/espectro D3, exportación a **WAV 16-bit**, panel táctil flotante estilo Android (*YouTube, Google, Spotify*), sincronización de metadatos con **Cloud Firestore** y respaldo/sincronización bidireccional automática con **Google Drive**.

**Stack verificado (`package.json`):**
- **Frontend:** React `19.0.1`, TypeScript `7.0.2`, Vite `8.3.0`, Tailwind CSS `4.3.3` (`@tailwindcss/vite`).
- **Visualización, iconos y animación:** `d3` (`7.9.2`), `lucide-react` (`0.546.0`), `motion` (`12.23.24`).
- **Backend / Proxy:** Express `4.21.2` ejecutado con `tsx server.ts` (en desarrollo monta Vite middleware; en producción sirve `dist/`).
- **Nube / Auth / Drive:** Firebase `13.5.1` (Authentication con Google + Cloud Firestore Enterprise Edition) + Google Drive API v3 (`https://www.googleapis.com/auth/drive.file`).
- **Calidad y reglas:** `@firebase/eslint-plugin-security-rules` (`0.0.2`), `eslint` (`10.17.0`), `tsx --test` (`node:test`).
- **Dependencia declarada no central en UI actual:** `@google/genai` (`2.4.0`).

**Entornos y configuración actual:**
- **Proyecto Firebase / Google Cloud:** `mythical-hangout-1zbz0` (`authDomain: mythical-hangout-1zbz0.firebaseapp.com`).
- **Base de datos Firestore:** `ai-studio-rmzvevtodrive-35b78c0e-a413-4ccb-ad60-e76beb84e760`.
- **Desarrollo:** `https://ais-dev-hqasvuvqx42qwesb36v7wj-453814251842.us-east1.run.app`
- **Compartido / Preview:** `https://ais-pre-hqasvuvqx42qwesb36v7wj-453814251842.us-east1.run.app`

---

## 2. Sistema Visual, Color, Tipografía y Panel Táctil (`FloatingPad`)

### A. Paleta base (negro puro OLED + acento naranja)
| Token CSS | Valor Hex | Uso principal |
| --- | --- | --- |
| `--bg-canvas` | `#000000` | Fondo raíz (`html`, `body`, `#root`) |
| `--bg-panel` | `#060606` | Paneles laterales y contenedores base |
| `--bg-elevated` | `#0d0d0d` | Superficies elevadas / modales / controles |
| `--bg-hover` | `#161616` | Estados hover y selección sutil |
| `--accent-spotify` | `#ff6b00` | Acento primario de marca, selección y controles activos |
| `--accent-spotify-hover` | `#ff8224` | Hover del acento primario |
| `--text-primary` | `#ffffff` | Texto principal |
| `--text-muted` | `#c4c4c4` | Texto secundario y metadatos |

### B. Paleta semántica del Editor Automix (Hot Cues)
- `IN`: `#22c55e` (verde) · `DROP`: `#ff6b00` (naranja marca) · `OUT`: `#38bdf8` (celeste)
- `C1`: `#f59e0b` (ámbar) · `C2`: `#a855f7` (violeta) · `C3`: `#ec4899` (rosa) · `C4`: `#14b8a6` (turquesa)

### C. Tipografías cargadas (`index.html`)
- **Display / Títulos:** `Outfit` (500–800)
- **Interfaz / Cuerpo:** `Plus Jakarta Sans` (400–700)
- **Tiempos / BPM / Contadores:** `JetBrains Mono` (400–600) con `font-variant-numeric: tabular-nums`

### D. Panel táctil flotante (`FloatingPad.tsx`) y capas `z-index`
- Proporción vertical exacta `9:16` (`1080×1920`), arrastrable y redimensionable dentro del viewport, con estado persistido en `localStorage` (`floatingPadState.ts`).
- Mini-apps integradas: **YouTube**, **Google** (acceso directo con Drive y sincronización automática al iniciar) y **Spotify**.
- **Monitor Google Drive (`CloudBackupStatusWidget.tsx`):** renderizado mediante `createPortal(..., document.body)` en `z-[45]` para abrirse siempre **por encima** de `FloatingPad` (`z-40`) y por debajo de modales/toasts (`z-50`).

### E. Inconsistencia de marca detectada
- `metadata.json` declara **`RMZ_VEVTO DRIVE `** (con descripción *RUIZ K11 STUDIO AI DJ*), mientras `index.html`, la barra lateral y la estructura de carpetas en Drive usan **`DRCK EVENTO`**, y varias claves de almacenamiento heredadas conservan el prefijo `sensi_*`. Conviene unificar nombres visibles manteniendo compatibilidad con las claves existentes.

---

## 3. Arquitectura de Almacenamiento en 4 Capas

La plataforma separa binarios pesados, estado de interfaz, metadatos en Firestore y respaldo real en Google Drive.

### Capa 1: IndexedDB — Binarios locales (`src/services/localAudioStore.ts`)
- Base de datos `sensi-spotify-local-audio` (v1) con object stores `tracks` (metadatos `LocalAudioTrack`) y `blobs` (`ArrayBuffer` + `mimeType`, más visuales `${trackId}:visual`).
- Ejecuta `navigator.storage.persist()` tras guardar archivos y cuenta con `storageQuota.ts` / `verifyLocalAudioBlobs()`.

### Capa 2: `localStorage` — Preferencias, estado táctil, cachés y sesión OAuth de Drive
Principales grupos de claves activas en `src/`:
- **Audio / Automix:** `drck_evento_eq_v1`, `drck_automix_fx_v1`, `drck_automix_deck_fx_v1`, `drck_automix_edits_v1_*`, `drck_automix_remote_edits_v1`, `drck_automix_order_v1_*`, `drck_automix_session_v1`, `drck_transition_mode_v1`, `drck_evento_videos_v1`.
- **Análisis DSP / reconocimiento:** `sensi_track_analysis_v2`, `sensi_bpm_cache_v1`, `drck_staging_analysis_cache_v1`, `drck_track_recognize_cache_v1`, `drck_waveform_notes_v1_*`, `drck_waveform_tool_feedback_v1`.
- **Interfaz / explorador / biblioteca:** `sensi_spotify_prefs_v1`, `sensi_spotify_offline_snapshots_v1`, `sensi_local_playlists_v1`, `sensi_local_history_v1`, `sensi_crossfade_seconds_v1`, `sensi_bpm_sync_enabled_v1`, `drck_queue_width_v1`, `drck_dj_col_weights_v1`, `drck_staging_col_weights_v1`, `drck_home_controls_pos_v1`, `drck_home_custom_layout_v1`, `drck_home_custom_layout_v2`, `drck_home_hero_height_v1`, `drck_live_built_list_v1`.
- **Artistas / estado de sincronización:** `deezer_artistas_fotos_v1`, `artistas_solo_seleccionados`, `drck_custom_artist_profiles_v1`, `drive_emptied_v1`, `drive_skip_cloud_pull_v1`, `drck_drive_last_backup_hash_v1`, `drck_drive_oauth_session_v1` *(token OAuth efímero scoped por `uid`; nunca se guarda en Firestore)*.

### Capa 3: Cloud Firestore — Metadatos, historial, estado Drive y control de acceso (`firestore.rules`)
- **Principio:** nunca almacena blobs binarios de audio ni tokens OAuth.
- **Colecciones y subcolecciones activas (default-deny global):**
  1. `/users/{userId}` — perfil de usuario (`list` prohibido).
  2. `/users/{userId}/localMeta/{trackId}` — metadatos de canciones locales.
  3. `/users/{userId}/localPlaylists/{playlistId}` — playlists sincronizadas.
  4. `/users/{userId}/playHistory/{entryId}` — historial inmutable.
  5. `/users/{userId}/audioCatalog/{entryId}` — catálogo ligero sincronizado.
  6. `/users/{userId}/automixEdits/{editId}` — ediciones no destructivas de Automix.
  7. `/users/{userId}/playbackState/{stateId}` — continuidad de reproducción.
  8. `/users/{userId}/driveConfig/{configId}` — IDs de carpetas y configuración de respaldo.
  9. `/users/{userId}/driveSyncRecords/{recordId}` — registro de sincronización por archivo.
  10. `/users/{userId}/driveBackups/{backupId}` — índice de snapshots automáticos/manuales.
  11. `/appConfig/{configId}` — configuración global de bloqueo (`access`).
  12. `/accessUsers/{entryId}` — control de acceso indexado por **hash SHA-256** del email en minúsculas.
- **Reglas desplegadas:** `/firestore.rules` (701 líneas) desplegado activamente en `ai-studio-rmzvevtodrive-35b78c0e-a413-4ccb-ad60-e76beb84e760`, validado con `@firebase/eslint-plugin-security-rules`.

### Capa 4: Google Drive API v3 (`GoogleDriveContext.tsx`, `googleDriveService.ts`, `driveSyncEngine.ts`)
- Scope único mínimo: `https://www.googleapis.com/auth/drive.file`.
- Jerarquía automática idempotente bajo **`DRCK EVENTO`**:
  - `PROJECTS/` (`DJ PROJECTS`, `VIDEO PROJECTS`, `AUDIO PROJECTS`)
  - `MEDIA/` (`MUSIC`, `VIDEOS`, `IMAGES`, `OTHER`)
  - `BACKUPS/` (`AUTOMATIC`, `MANUAL`)
  - `PLAYLISTS/`, `EXPORTS/`, `METADATA/`
- Sincronización bidireccional con detección de duplicados por hash SHA-256, resolución explícita de conflictos (sin sobrescritura silenciosa), subida reanudable y respaldos automáticos/manuales con poda de versiones antiguas.

---

## 4. Google Auth OAuth, `AccessGate` y Reintento Automático (`CloudSyncContext`)

### A. Flujo unificado de inicio de sesión y token OAuth
- **`Sidebar.tsx`, `FloatingPad.tsx` y `AccessGate.tsx`** invocan `drive.connectDrive()` directamente dentro del gesto del usuario (`signInWithPopup` con `DRIVE_SCOPE`, `include_granted_scopes: 'true'` y `login_hint`), evitando el bloqueo de redirecciones OAuth en iframes.
- **`CloudSyncContext.tsx`** captura inmediatamente el `accessToken` de `GoogleAuthProvider.credentialFromResult(cred)` en `signInCloud` y `getRedirectResult`, lo persiste en memoria/`localStorage` acotado al `uid` (`setInMemoryDriveAccessToken`) y emite `token_acquired` para acelerar el arranque automático de `GoogleDriveContext` sin una segunda ventana.
- **Al recargar con sesión activa:** si el token restaurado sigue vigente y existen `folderIds.root`, `GoogleDriveContext` dispara `runBidirectionalSync({ silent: true, skipEnsureFolders: true })` automáticamente.
- **Respaldo ante `403: access_denied`:** si Google bloquea `drive.file` por modo *Prueba*, tanto `AccessGate` como `FloatingPad` ofrecen el botón secundario **«Entrar sin Google Drive»** (`signInCloud({ withDrive: false })`) para no bloquear el acceso a usuarios autorizados o administradores.

### B. Módulo puro de clasificación, backoff y estado unificado (`src/services/cloudSyncStatus.ts`)
- `classifyGoogleAuthError(err)`: distingue `access_denied`, `popup_blocked`, `popup_closed`, `cancelled`, `unauthorized_domain`, `iframe_storage`, `network` y `operation_not_allowed`. Define `canOpenNewTab` (`false` en `access_denied` para no mostrar un enlace engañoso) y `shouldOfferBasicSignInFallback` (`true` en `access_denied`).
- `isRetryableSyncError(err)`: **no reintenta** fallos de permisos/auth (`401`, `403`, `permission-denied`, `access_denied`, `not_allowlisted`); **sí reintenta** errores transitorios de red, `unavailable`, `deadline-exceeded`, `429` y `5xx`.
- `computeRetryDelayMs(attempt)`: backoff exponencial acotado (`3 s → 6 s → 12 s → 24 s`, máx. `30 s`, `MAX_AUTO_RETRIES = 4`).
- `shouldProactivelyRefreshDriveToken(expiresAtMs)`: detecta tokens próximos a expirar con buffer de `120 s`.
- `deriveCloudSyncIndicator(...)`: fuente única de verdad para el indicador visual compartido en `AccessGate`, `FloatingPad` y `CloudBackupStatusWidget` (`Sin conexión`, `Conectando...`, `Sincronizando...`, `Reintentando (X/4)...`, `Permiso Drive caducado`, `Error de sincronización`, `Sincronizado con Drive`).

### C. Reintento silencioso sin interrupciones táctiles
- Ante fallos transitorios en `pullCloudSnapshot()`, `CloudSyncContext` programa reintentos automáticos en segundo plano **sin lanzar toasts ni modales** que interrumpan los controles táctiles.
- Escucha eventos `online`, `offline` y `visibilitychange` para actualizar el estado inmediatamente y reanudar la sincronización al recuperar la red o volver a la pestaña.

### D. Acción externa pendiente en Google Cloud Console (`403: access_denied`)
- El proyecto **`mythical-hangout-1zbz0`** tiene la pantalla de consentimiento OAuth en modo **Prueba (Testing)**. Mientras permanezca así, Google devuelve `Error 403: access_denied` a cualquier cuenta que no esté dada de alta como tester (como `lilianafc258@gmail.com`).
- **Solución definitiva:** con la cuenta propietaria, abrir `https://console.cloud.google.com/apis/credentials/consent?project=mythical-hangout-1zbz0` → **Público (Audience)** → **Usuarios de prueba (Test users)** → añadir los correos autorizados (o **Publicar app** si se completará la verificación de Google para `drive.file`).

---

## 5. Motor de Audio en Tiempo Real, Análisis DSP y Exportación WAV

- **Cadena DSP (`src/services/audioFxEngine.ts`, 1,393 líneas):** `HTMLAudioElement(s)` → reducción vocal Mid/Side (<180 Hz preservados) → `preGain` auto-normalizado → EQ 5 bandas (`60 / 230 / 910 / 3.6k / 12k Hz`, ±12 dB) → filtro pasa-altos de limpieza → filtro DJ → Delay/Echo y Convolver Reverb (`1.9 s`) → `StereoPanner` → `DynamicsCompressor` → `AnalyserNode` (`fftSize: 512`) → `masterGain`. Bus independiente para 8 SFX sintetizados.
- **Análisis offline (`bpmDetector.ts`, `waveformExtractor.ts`, `waveformAnalyzer.ts`):** BPM, claridad rítmica, puntos `cue`/`outro`, cromagrama Goertzel + perfiles Krumhansl-Schmuckler (Camelot), energía, espectro D3 y forma de onda RGB de 3 bandas.
- **Exportador WAV (`wavExporter.ts`):** `OfflineAudioContext` estéreo a `44.1 kHz` con `muteGate` independiente (`8 ms` de rampa) y codificación RIFF/WAVE PCM 16-bit cancelable vía `AbortSignal`.
- **Progreso desacoplado:** `PlaybackProgressContext.tsx` separa las actualizaciones de progreso del árbol principal de `PlayerContext.tsx`.

---

## 6. Backend (`server.ts`, `server/googleDriveProxy.ts`) y Seguridad

- **`server.ts` (581 líneas):** `/api/health`, `/api/artist-photo`, `/api/song-visual`, `/api/lyrics`, rutas de autenticación/sesión y `/api/admin/spotify/revoke-all` protegido por Bearer Firebase ID Token.
- **`server/googleDriveProxy.ts` (965 líneas):** proxy y soporte del lado servidor para operaciones con Google Drive.
- **Control de acceso (`accessAllowlist.ts`, `accessService.ts`, `firestore.rules`):** lista blanca de **15 correos autorizados** (incluye `lilianafc258@gmail.com`) y **2 administradores** (`yanep721@gmail.com`, `gugup4087@gmail.com`), con doble validación cliente + reglas Firestore.
- **Hallazgos pendientes de endurecimiento:**
  1. `src/firebase.ts` aún ejecuta `getDocFromServer(doc(db, 'test', 'connection'))` al arrancar (bloqueado por default-deny en `firestore.rules`).
  2. Los correos admin siguen declarados en código (`accessAllowlist.ts`, `firestore.rules`, `server.ts`); conviene evaluar Custom Claims de Firebase a futuro.
  3. Actualizar `security_spec.md` para documentar las 6 subcolecciones nuevas (`audioCatalog`, `automixEdits`, `playbackState`, `driveConfig`, `driveSyncRecords`, `driveBackups`).

---

## 7. Mapa Actual de Módulos Principales (Top 20 por Líneas)

| Líneas | Archivo | Rol |
| ---: | --- | --- |
| 4,388 | `src/components/AutomixEditor.tsx` | Editor multipista, canvas, cues, fades, SNAP, atajos |
| 4,200 | `src/context/PlayerContext.tsx` | Estado global de reproducción, crossfade, cola, local + nube |
| 2,976 | `src/pages/DownloadsPage.tsx` | Gestión DJ / tabla avanzada / columnas ajustables |
| 2,751 | `src/pages/LibraryPage.tsx` | Biblioteca local, subida masiva, filtros, Automix |
| 2,452 | `src/context/GoogleDriveContext.tsx` | Conexión OAuth Drive, carpetas, cola de subida, sync bidireccional y respaldos |
| 2,050 | `src/pages/HomePage.tsx` | Escritorio principal y accesos rápidos |
| 1,933 | `src/components/explorer/LocalDriveCView.tsx` | Vista Disco local (C:) y herramientas Drive |
| 1,493 | `src/components/AutomixProPanels.tsx` | Paneles Edición, FX, SFX, Fade/Offset |
| 1,481 | `src/components/SpectralUnitAnalyzer.tsx` | Analizador espectral de unidad |
| 1,393 | `src/services/audioFxEngine.ts` | Motor DSP Web Audio + SFX sintetizados |
| 1,307 | `src/services/cloudSyncService.ts` | Sync Firestore + reintento con `getIdToken(true)` |
| 1,272 | `src/pages/SettingsPage.tsx` | Configuración, idioma, almacenamiento y nube |
| 1,173 | `src/pages/AnalyzePage.tsx` | Análisis BPM/Camelot/compatibilidad armónica |
| 1,172 | `src/services/googleDriveService.ts` | API Drive v3, caché 12s, sesión token scoped por `uid` |
| 1,116 | `src/components/D3SpectrumAnalyzer.tsx` | Analizador de espectro D3 en vivo |
| 1,100 | `src/pages/WaveformViewerPage.tsx` | Visor avanzado de forma de onda |
| 1,086 | `src/services/musicAnalysis.ts` | Rueda Camelot, compatibilidad armónica, mood y similitud |
| 1,078 | `src/components/LivePlaybackRadar.tsx` | Radar de reproducción en vivo |
| 1,023 | `src/components/RemixFolderCard.tsx` | Tarjetas de carpetas de remixes |
| 997 | `src/components/WindowsExplorerNav.tsx` | Navegación tipo Explorador de Windows |

**Contextos (`5`, 7,894 líneas totales):** `PlayerContext` (4,200), `GoogleDriveContext` (2,452), `CloudSyncContext` (631), `AuthContext` (593), `PlaybackProgressContext` (18).  
**Páginas (`17`, 14,243 líneas totales):** además de las listadas arriba, incluye `SearchPage` (509), `AdminPage` (416), `ProfilePage` (382), `ExplorePage` (300), `PlaylistPage` (263), `AlbumPage` (245), `WorkspacePage` (238), `ArtistPage` (235), `HistoryPage` (217), `GoogleDrivePage` (74), `ExplorerSectionPage` (42).  
**Componentes recientes clave:** `FloatingPad` (949), `CloudBackupStatusWidget` (portal `z-[45]`), `AccessGate`.

---

## 8. Estado Actual de Pruebas y Verificación (21 dic 2026)

- **Pruebas unitarias (`npx --yes tsx --test src/services/*.test.ts`):** **159 / 159 aprobadas** en **30 archivos de test** (`0` fallos).
  - Incluye: `accessAllowlist.test.ts`, `androidMiniApps.test.ts`, `cloudSyncDiff.test.ts`, `cloudSyncStatus.test.ts`, `driveCloudHydration.test.ts`, `drivePanelsHelper.test.ts`, `driveSyncEngine.test.ts`, `floatingPadState.test.ts`, `automixEditState.test.ts`, `automixTransitionEngine.test.ts`, `audioFxPresets.test.ts`, `musicAnalysis.test.ts`, `storageQuota.test.ts`, `wavExporter.test.ts`, `workspaceConfig.test.ts`, entre otros.
- **Compilación (`vite build`) y tipado (`tsc --noEmit`):** aprobados sin errores.
- **Reglas Firestore (`eslint firestore.rules` + despliegue):** desplegadas y alineadas en `ai-studio-rmzvevtodrive-35b78c0e-a413-4ccb-ad60-e76beb84e760`.
- **Verificación visual en navegador (`playwright-cli`, `1440×900`):** 0 errores y 0 advertencias de consola; verificado el flujo de `FloatingPad` Google, reacción instantánea a `offline`/`online` y apertura del popover `Monitor Google Drive` por encima del panel táctil.
- **Límite de prueba:** el flujo OAuth interactivo completo de Google no puede completarse dentro del navegador headless sin credenciales reales.

---

## 9. Roadmap Priorizado Actualizado

| Prioridad | Acción | Impacto | Esfuerzo |
| --- | --- | --- | --- |
| **P0 (Externo)** | Añadir correos autorizados en **Usuarios de prueba** (o publicar app) en Google Cloud Console (`mythical-hangout-1zbz0`) | Elimina `403: access_denied` en Drive | Bajo |
| **P0 (Rápido)** | Eliminar `getDocFromServer(doc(db, 'test', 'connection'))` de `src/firebase.ts` | Cero lecturas bloqueadas al arrancar | Bajo |
| **P0 (Docs)** | Sincronizar `security_spec.md` con las 6 subcolecciones nuevas de `firestore.rules` | Auditoría de seguridad al día | Bajo |
| **P1 (Alto)** | Unificar marca visible (`RMZ_VEVTO DRIVE` vs `DRCK EVENTO`) manteniendo claves legadas | Coherencia de producto | Bajo |
| **P1 (Alto)** | Migrar `drck_automix_edits_v1_*` y `deezer_artistas_fotos_v1` de `localStorage` a IndexedDB | Evita saturar cuota de 5–10 MB | Medio |
| **P2 (Escala)** | Modularizar `AutomixEditor.tsx` (4,388 l.), `PlayerContext.tsx` (4,200 l.) y `GoogleDriveContext.tsx` (2,452 l.) | Mantenibilidad y menor riesgo de regresiones | Alto |
| **P2 (Escala)** | Mover análisis BPM/Camelot y codificación WAV a Web Workers | Cero bloqueos de UI en sesiones grandes | Medio–Alto |
| **P2 (Seguridad)** | Evaluar Custom Claims de Firebase para reemplazar correos admin hardcodeados | Gestión centralizada de roles | Medio |

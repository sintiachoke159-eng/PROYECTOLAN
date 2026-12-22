import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FilePlus2,
  FileText,
  FolderOpen,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  appendGoogleDocText,
  createGoogleDoc,
  getGoogleDoc,
  listGoogleDocs,
  openGooglePicker,
  trashDriveFile,
  WorkspaceApiError,
  type GoogleDocContent,
  type WorkspaceDriveDoc,
} from '../../services/workspaceService';
import { WorkspaceConfirmModal } from './WorkspaceConfirmModal';

interface DocsPickerPanelProps {
  isEs: boolean;
  onAuthError: (message: string) => void;
}

export const DocsPickerPanel: React.FC<DocsPickerPanelProps> = ({ isEs, onAuthError }) => {
  const [docs, setDocs] = useState<WorkspaceDriveDoc[]>([]);
  const [pickedFiles, setPickedFiles] = useState<WorkspaceDriveDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedDoc, setSelectedDoc] = useState<GoogleDocContent | null>(null);
  const [selectedMeta, setSelectedMeta] = useState<WorkspaceDriveDoc | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);

  const [newDocTitle, setNewDocTitle] = useState('');
  const [appendText, setAppendText] = useState('');
  const [busy, setBusy] = useState(false);

  const [confirmAction, setConfirmAction] = useState<
    | { type: 'create'; title: string }
    | { type: 'append'; doc: GoogleDocContent; text: string }
    | { type: 'trash'; file: WorkspaceDriveDoc }
    | null
  >(null);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listGoogleDocs({ pageSize: 25 });
      setDocs(items);
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load Google Docs.');
    } finally {
      setLoading(false);
    }
  }, [onAuthError]);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const handleOpenDoc = async (file: WorkspaceDriveDoc) => {
    setSelectedMeta(file);
    setLoadingDoc(true);
    setError(null);
    setNotice(null);
    try {
      const content = await getGoogleDoc(file.id);
      setSelectedDoc(content);
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to read document.');
      setSelectedDoc(null);
    } finally {
      setLoadingDoc(false);
    }
  };

  const handleOpenPicker = async () => {
    setError(null);
    setNotice(null);
    try {
      const chosen = await openGooglePicker({
        title: isEs ? 'Seleccionar archivo de Google Drive' : 'Select file from Google Drive',
      });
      if (!chosen || chosen.length === 0) return;
      setPickedFiles(chosen);
      const firstDoc = chosen.find(
        (f) => f.mimeType === 'application/vnd.google-apps.document',
      );
      if (firstDoc) {
        await handleOpenDoc(firstDoc);
      }
      setNotice(
        isEs
          ? `Se seleccionaron ${chosen.length} archivo(s) con Google Picker.`
          : `Selected ${chosen.length} file(s) via Google Picker.`,
      );
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to open Google Picker.');
    }
  };

  const executeConfirmed = async () => {
    if (!confirmAction) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (confirmAction.type === 'create') {
        const created = await createGoogleDoc(confirmAction.title);
        setNewDocTitle('');
        setNotice(
          isEs
            ? `Documento creado: "${created.title}".`
            : `Created document: "${created.title}".`,
        );
        await loadDocs();
        const meta: WorkspaceDriveDoc = {
          id: created.documentId,
          name: created.title,
          mimeType: 'application/vnd.google-apps.document',
          webViewLink: `https://docs.google.com/document/d/${created.documentId}/edit`,
        };
        await handleOpenDoc(meta);
      } else if (confirmAction.type === 'append') {
        await appendGoogleDocText(
          confirmAction.doc.documentId,
          confirmAction.text,
          confirmAction.doc.endIndex,
        );
        setAppendText('');
        setNotice(isEs ? 'Texto agregado al documento.' : 'Text appended to document.');
        const refreshed = await getGoogleDoc(confirmAction.doc.documentId);
        setSelectedDoc(refreshed);
      } else {
        await trashDriveFile(confirmAction.file.id);
        setNotice(
          isEs
            ? `"${confirmAction.file.name}" movido a la papelera.`
            : `"${confirmAction.file.name}" moved to Trash.`,
        );
        setDocs((prev) => prev.filter((d) => d.id !== confirmAction.file.id));
        if (selectedMeta?.id === confirmAction.file.id) {
          setSelectedMeta(null);
          setSelectedDoc(null);
        }
      }
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Docs action failed.');
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenPicker()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#ff6b00] px-4 py-2 text-xs font-bold text-black hover:bg-[#ff852e]"
          >
            <FolderOpen className="h-4 w-4" />
            {isEs ? 'Abrir Google Picker' : 'Open Google Picker'}
          </button>
          <button
            type="button"
            onClick={() => void loadDocs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-white/85 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {isEs ? 'Actualizar' : 'Refresh'}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const title = newDocTitle.trim();
            if (!title) return;
            setConfirmAction({ type: 'create', title });
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={newDocTitle}
            onChange={(e) => setNewDocTitle(e.target.value)}
            placeholder={isEs ? 'Título del nuevo Doc...' : 'New Doc title...'}
            className="w-48 rounded-xl border border-white/10 bg-[#0d0d0d] px-3 py-2 text-xs text-white placeholder-white/40 outline-none focus:border-[#ff6b00] sm:w-56"
          />
          <button
            type="submit"
            disabled={!newDocTitle.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-40"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            {isEs ? 'Crear' : 'Create'}
          </button>
        </form>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => void loadDocs()}
            className="font-semibold text-red-300 underline"
          >
            {isEs ? 'Reintentar' : 'Retry'}
          </button>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-200">
          {notice}
        </div>
      )}

      {pickedFiles.length > 0 && (
        <div className="rounded-2xl border border-[#ff6b00]/30 bg-[#ff6b00]/5 p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#ff9b52]">
            {isEs ? 'Seleccionados con Google Picker' : 'Picked via Google Picker'}
          </h3>
          <div className="mt-2.5 flex flex-col gap-2">
            {pickedFiles.map((file) => (
              <div
                key={file.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0d0d0d] px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-white">{file.name}</p>
                  <p className="truncate text-white/45">{file.mimeType}</p>
                </div>
                <div className="flex items-center gap-2">
                  {file.mimeType === 'application/vnd.google-apps.document' && (
                    <button
                      type="button"
                      onClick={() => void handleOpenDoc(file)}
                      className="rounded-lg bg-white/10 px-2.5 py-1 font-semibold text-white hover:bg-white/15"
                    >
                      {isEs ? 'Abrir Doc' : 'Open Doc'}
                    </button>
                  )}
                  {file.webViewLink && (
                    <a
                      href={file.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-white/80 hover:bg-white/10"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Drive
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(260px,340px)_1fr]">
        {/* Docs list */}
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b0b]">
          {loading ? (
            <div className="flex flex-col divide-y divide-white/[0.06]">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-2 p-3.5">
                  <div className="h-3.5 w-3/4 animate-pulse rounded bg-white/10" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-white/[0.06]" />
                </div>
              ))}
            </div>
          ) : docs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <FileText className="h-7 w-7 text-white/30" />
              <p className="text-sm font-medium text-white/70">
                {isEs ? 'No hay documentos aún.' : 'No documents found.'}
              </p>
              <p className="text-xs text-white/45">
                {isEs
                  ? 'Crea un nuevo Google Doc o selecciona uno con Picker.'
                  : 'Create a new Google Doc or choose one with Picker.'}
              </p>
            </div>
          ) : (
            <div className="max-h-[520px] divide-y divide-white/[0.06] overflow-y-auto">
              {docs.map((doc) => {
                const active = selectedMeta?.id === doc.id;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => void handleOpenDoc(doc)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                      active ? 'bg-[#ff6b00]/15' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <FileText className="h-4 w-4 shrink-0 text-[#ff852e]" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-white">
                        {doc.name}
                      </p>
                      {doc.modifiedTime && (
                        <p className="truncate text-[11px] text-white/45">
                          {new Date(doc.modifiedTime).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Viewer & Append */}
        <div className="min-h-[360px] rounded-2xl border border-white/10 bg-[#0b0b0b] p-5">
          {loadingDoc ? (
            <div className="space-y-3">
              <div className="h-6 w-2/3 animate-pulse rounded bg-white/10" />
              <div className="mt-4 h-44 w-full animate-pulse rounded bg-white/[0.05]" />
            </div>
          ) : selectedDoc && selectedMeta ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-bold text-white">{selectedDoc.title}</h2>
                </div>
                <div className="flex items-center gap-2">
                  {selectedMeta.webViewLink && (
                    <a
                      href={selectedMeta.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-white/85 hover:bg-white/10"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Docs
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ type: 'trash', file: selectedMeta })}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {isEs ? 'Papelera' : 'Trash'}
                  </button>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-white/[0.07] bg-black/40 p-4">
                {selectedDoc.text ? (
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-white/85">
                    {selectedDoc.text}
                  </pre>
                ) : (
                  <p className="text-xs italic text-white/45">
                    {isEs ? 'Este documento está vacío.' : 'This document is empty.'}
                  </p>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!appendText.trim()) return;
                  setConfirmAction({
                    type: 'append',
                    doc: selectedDoc,
                    text: appendText.trim(),
                  });
                }}
                className="flex flex-col gap-2.5 border-t border-white/10 pt-3"
              >
                <label className="text-xs font-semibold text-white/70">
                  {isEs ? 'Agregar texto al final del documento' : 'Append text to end of document'}
                </label>
                <textarea
                  rows={3}
                  value={appendText}
                  onChange={(e) => setAppendText(e.target.value)}
                  placeholder={isEs ? 'Escribe notas o setlist...' : 'Write notes or setlist...'}
                  className="rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!appendText.trim()}
                    className="rounded-xl bg-[#ff6b00] px-4 py-2 text-xs font-bold text-black hover:bg-[#ff852e] disabled:opacity-40"
                  >
                    {isEs ? 'Agregar texto' : 'Append text'}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-2 text-center">
              <FileText className="h-8 w-8 text-white/25" />
              <p className="text-sm text-white/60">
                {isEs
                  ? 'Selecciona un documento para leerlo o editarlo.'
                  : 'Select a document to read or append text.'}
              </p>
            </div>
          )}
        </div>
      </div>

      <WorkspaceConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'create'
            ? isEs
              ? '¿Crear documento en Google Docs?'
              : 'Create Google Doc?'
            : confirmAction?.type === 'append'
              ? isEs
                ? '¿Agregar texto al documento?'
                : 'Append text to document?'
              : isEs
                ? '¿Mover documento a la papelera?'
                : 'Move document to Trash?'
        }
        description={
          confirmAction?.type === 'create'
            ? isEs
              ? `Se creará un documento vacío llamado "${confirmAction.title}".`
              : `A new empty document titled "${confirmAction.title}" will be created.`
            : confirmAction?.type === 'append'
              ? isEs
                ? `Se agregará el texto indicado al final de "${confirmAction.doc.title}".`
                : `Your text will be appended to the end of "${confirmAction.doc.title}".`
              : isEs
                ? `Se moverá "${confirmAction?.file.name ?? ''}" a la papelera de Google Drive.`
                : `"${confirmAction?.file.name ?? ''}" will be moved to Google Drive Trash.`
        }
        confirmLabel={
          busy
            ? isEs
              ? 'Procesando...'
              : 'Working...'
            : confirmAction?.type === 'trash'
              ? isEs
                ? 'Mover a papelera'
                : 'Move to Trash'
              : isEs
                ? 'Confirmar'
                : 'Confirm'
        }
        cancelLabel={isEs ? 'Cancelar' : 'Cancel'}
        destructive={confirmAction?.type === 'trash'}
        busy={busy}
        onConfirm={() => void executeConfirmed()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Mail,
  RefreshCw,
  Search,
  Send,
  Trash2,
  PenSquare,
  ArrowLeft,
} from 'lucide-react';
import {
  getGmailMessage,
  listGmailMessages,
  sendGmailMessage,
  trashGmailMessage,
  WorkspaceApiError,
  type GmailMessageDetail,
  type GmailMessageSummary,
} from '../../services/workspaceService';
import { WorkspaceConfirmModal } from './WorkspaceConfirmModal';

interface GmailPanelProps {
  isEs: boolean;
  onAuthError: (message: string) => void;
}

export const GmailPanel: React.FC<GmailPanelProps> = ({ isEs, onAuthError }) => {
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<GmailMessageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [composing, setComposing] = useState(false);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<
    | { type: 'send' }
    | { type: 'trash'; message: GmailMessageSummary }
    | null
  >(null);
  const [busy, setBusy] = useState(false);

  const loadInbox = useCallback(
    async (queryText: string) => {
      setLoading(true);
      setError(null);
      try {
        const items = await listGmailMessages({ q: queryText, maxResults: 20 });
        setMessages(items);
      } catch (err) {
        if (err instanceof WorkspaceApiError && err.requiresReauth) {
          onAuthError(err.message);
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load Gmail messages.');
      } finally {
        setLoading(false);
      }
    },
    [onAuthError],
  );

  useEffect(() => {
    void loadInbox(activeQuery);
  }, [activeQuery, loadInbox]);

  const handleOpenMessage = async (msg: GmailMessageSummary) => {
    setComposing(false);
    setSelectedId(msg.id);
    setLoadingDetail(true);
    setError(null);
    try {
      const detail = await getGmailMessage(msg.id);
      setSelectedDetail(detail);
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to open message.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const executeConfirmed = async () => {
    if (!confirmAction) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (confirmAction.type === 'send') {
        await sendGmailMessage({ to: to.trim(), subject: subject.trim(), body });
        setNotice(isEs ? 'Correo enviado correctamente.' : 'Email sent successfully.');
        setTo('');
        setSubject('');
        setBody('');
        setComposing(false);
        await loadInbox(activeQuery);
      } else {
        await trashGmailMessage(confirmAction.message.id);
        setNotice(
          isEs ? 'Mensaje movido a la papelera.' : 'Message moved to trash.',
        );
        if (selectedId === confirmAction.message.id) {
          setSelectedId(null);
          setSelectedDetail(null);
        }
        setMessages((prev) => prev.filter((m) => m.id !== confirmAction.message.id));
      }
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Gmail action failed.');
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(searchInput);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#0d0d0d] px-3 py-2"
        >
          <Search className="h-4 w-4 shrink-0 text-white/45" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isEs ? 'Buscar correos en Gmail...' : 'Search Gmail messages...'}
            className="w-full min-w-0 bg-transparent text-sm text-white placeholder-white/40 outline-none"
          />
          <button
            type="submit"
            className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/15"
          >
            {isEs ? 'Buscar' : 'Search'}
          </button>
        </form>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadInbox(activeQuery)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-white/85 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {isEs ? 'Actualizar' : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={() => {
              setComposing(true);
              setSelectedId(null);
              setSelectedDetail(null);
              setNotice(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#ff6b00] px-3.5 py-2 text-xs font-bold text-black hover:bg-[#ff852e]"
          >
            <PenSquare className="h-3.5 w-3.5" />
            {isEs ? 'Redactar' : 'Compose'}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => void loadInbox(activeQuery)}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(280px,380px)_1fr]">
        {/* Message List */}
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b0b]">
          {loading ? (
            <div className="flex flex-col divide-y divide-white/[0.06]">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="space-y-2 p-3.5">
                  <div className="h-3.5 w-2/3 animate-pulse rounded bg-white/10" />
                  <div className="h-3 w-full animate-pulse rounded bg-white/[0.06]" />
                </div>
              ))}
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <Mail className="h-7 w-7 text-white/30" />
              <p className="text-sm font-medium text-white/70">
                {isEs ? 'No se encontraron correos.' : 'No emails found.'}
              </p>
              <p className="text-xs text-white/45">
                {isEs
                  ? 'Prueba otra búsqueda o redacta un mensaje nuevo.'
                  : 'Try another search or compose a new email.'}
              </p>
            </div>
          ) : (
            <div className="max-h-[560px] divide-y divide-white/[0.06] overflow-y-auto">
              {messages.map((msg) => {
                const active = selectedId === msg.id && !composing;
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => void handleOpenMessage(msg)}
                    className={`flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors ${
                      active ? 'bg-[#ff6b00]/15' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[#ff9b52]">
                        {msg.from || (isEs ? 'Sin remitente' : 'Unknown sender')}
                      </span>
                    </div>
                    <span className="truncate text-sm font-semibold text-white">
                      {msg.subject}
                    </span>
                    <span className="line-clamp-2 text-xs text-white/55">
                      {msg.snippet}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Detail / Compose Pane */}
        <div className="min-h-[360px] rounded-2xl border border-white/10 bg-[#0b0b0b] p-5">
          {composing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!to.trim() || !subject.trim()) return;
                setConfirmAction({ type: 'send' });
              }}
              className="flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white">
                  {isEs ? 'Nuevo correo' : 'New Email'}
                </h2>
                <button
                  type="button"
                  onClick={() => setComposing(false)}
                  className="inline-flex items-center gap-1 text-xs text-white/60 hover:text-white"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {isEs ? 'Cancelar' : 'Cancel'}
                </button>
              </div>
              <input
                type="email"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder={isEs ? 'Para (correo electrónico)' : 'To (email address)'}
                className="rounded-xl border border-white/10 bg-[#121212] px-3.5 py-2.5 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
              />
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={isEs ? 'Asunto' : 'Subject'}
                className="rounded-xl border border-white/10 bg-[#121212] px-3.5 py-2.5 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
              />
              <textarea
                rows={10}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={isEs ? 'Escribe tu mensaje...' : 'Write your message...'}
                className="resize-y rounded-xl border border-white/10 bg-[#121212] px-3.5 py-2.5 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-xl bg-[#ff6b00] px-4 py-2 text-sm font-bold text-black hover:bg-[#ff852e]"
                >
                  <Send className="h-4 w-4" />
                  {isEs ? 'Enviar correo' : 'Send Email'}
                </button>
              </div>
            </form>
          ) : loadingDetail ? (
            <div className="space-y-3">
              <div className="h-6 w-2/3 animate-pulse rounded bg-white/10" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-white/[0.07]" />
              <div className="mt-6 h-40 w-full animate-pulse rounded bg-white/[0.05]" />
            </div>
          ) : selectedDetail ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <h2 className="text-lg font-bold text-white">
                    {selectedDetail.subject}
                  </h2>
                  <p className="text-xs text-white/70">
                    <strong className="text-white/90">{isEs ? 'De:' : 'From:'}</strong>{' '}
                    {selectedDetail.from}
                  </p>
                  {selectedDetail.to && (
                    <p className="text-xs text-white/60">
                      <strong className="text-white/80">{isEs ? 'Para:' : 'To:'}</strong>{' '}
                      {selectedDetail.to}
                    </p>
                  )}
                  {selectedDetail.date && (
                    <p className="text-xs text-white/45">{selectedDetail.date}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmAction({ type: 'trash', message: selectedDetail })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {isEs ? 'Mover a papelera' : 'Move to trash'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-white/85">
                {selectedDetail.bodyText}
              </pre>
            </div>
          ) : (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-2 text-center">
              <Mail className="h-8 w-8 text-white/25" />
              <p className="text-sm text-white/60">
                {isEs
                  ? 'Selecciona un correo para leerlo o pulsa Redactar.'
                  : 'Select a message to read or click Compose.'}
              </p>
            </div>
          )}
        </div>
      </div>

      <WorkspaceConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'send'
            ? isEs
              ? '¿Enviar este correo?'
              : 'Send this email?'
            : isEs
              ? '¿Mover correo a la papelera?'
              : 'Move email to trash?'
        }
        description={
          confirmAction?.type === 'send'
            ? isEs
              ? `Para: ${to.trim()}\nAsunto: ${subject.trim()}`
              : `To: ${to.trim()}\nSubject: ${subject.trim()}`
            : isEs
              ? `Se moverá a la papelera el mensaje:\n"${confirmAction?.message.subject ?? ''}"`
              : `This message will be moved to Trash:\n"${confirmAction?.message.subject ?? ''}"`
        }
        confirmLabel={
          busy
            ? isEs
              ? 'Procesando...'
              : 'Working...'
            : confirmAction?.type === 'send'
              ? isEs
                ? 'Enviar ahora'
                : 'Send now'
              : isEs
                ? 'Mover a papelera'
                : 'Move to trash'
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

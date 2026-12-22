import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Settings,
} from 'lucide-react';
import { CHAT_CONFIG_CONSOLE_URL } from '../../services/workspaceConfig';
import {
  createChatSpace,
  listChatMessages,
  listChatSpaces,
  sendChatMessage,
  WorkspaceApiError,
  type ChatMessage,
  type ChatSpace,
} from '../../services/workspaceService';
import { WorkspaceConfirmModal } from './WorkspaceConfirmModal';

interface ChatPanelProps {
  isEs: boolean;
  onAuthError: (message: string) => void;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({ isEs, onAuthError }) => {
  const [spaces, setSpaces] = useState<ChatSpace[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<ChatSpace | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [setupRequiredUrl, setSetupRequiredUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newSpaceName, setNewSpaceName] = useState('');
  const [messageText, setMessageText] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'create_space'; displayName: string }
    | { type: 'send_message'; space: ChatSpace; text: string }
    | null
  >(null);

  const loadSpaces = useCallback(async () => {
    setLoadingSpaces(true);
    setError(null);
    setSetupRequiredUrl(null);
    try {
      const items = await listChatSpaces();
      setSpaces(items);
    } catch (err) {
      if (err instanceof WorkspaceApiError) {
        if (err.requiresReauth) {
          onAuthError(err.message);
          return;
        }
        if (err.isChatSetupIssue) {
          setSetupRequiredUrl(err.consoleUrl ?? CHAT_CONFIG_CONSOLE_URL);
          setError(err.message);
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Failed to load Google Chat spaces.');
    } finally {
      setLoadingSpaces(false);
    }
  }, [onAuthError]);

  useEffect(() => {
    void loadSpaces();
  }, [loadSpaces]);

  const loadMessages = useCallback(
    async (space: ChatSpace) => {
      setSelectedSpace(space);
      setLoadingMessages(true);
      setError(null);
      try {
        const items = await listChatMessages(space.name);
        setMessages(items);
      } catch (err) {
        if (err instanceof WorkspaceApiError) {
          if (err.requiresReauth) {
            onAuthError(err.message);
            return;
          }
          if (err.isChatSetupIssue) {
            setSetupRequiredUrl(err.consoleUrl ?? CHAT_CONFIG_CONSOLE_URL);
          }
        }
        setError(err instanceof Error ? err.message : 'Failed to load messages.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [onAuthError],
  );

  const executeConfirmed = async () => {
    if (!confirmAction) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (confirmAction.type === 'create_space') {
        const created = await createChatSpace(confirmAction.displayName);
        setNewSpaceName('');
        setNotice(
          isEs
            ? `Espacio creado: "${created.displayName ?? confirmAction.displayName}".`
            : `Space created: "${created.displayName ?? confirmAction.displayName}".`,
        );
        await loadSpaces();
        await loadMessages(created);
      } else {
        await sendChatMessage(confirmAction.space.name, confirmAction.text);
        setMessageText('');
        setNotice(isEs ? 'Mensaje enviado.' : 'Message sent.');
        await loadMessages(confirmAction.space);
      }
    } catch (err) {
      if (err instanceof WorkspaceApiError) {
        if (err.requiresReauth) {
          onAuthError(err.message);
          return;
        }
        if (err.isChatSetupIssue) {
          setSetupRequiredUrl(err.consoleUrl ?? CHAT_CONFIG_CONSOLE_URL);
        }
      }
      setError(err instanceof Error ? err.message : 'Google Chat action failed.');
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  if (setupRequiredUrl) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-amber-500/35 bg-amber-500/10 p-6">
        <div className="flex items-start gap-3">
          <Settings className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-3">
            <h2 className="text-base font-bold text-white">
              {isEs
                ? 'Configuración previa requerida para Google Chat'
                : 'One-time setup required for Google Chat'}
            </h2>
            <p className="text-sm leading-relaxed text-amber-100/85">
              {isEs
                ? 'La API de Google Chat devolvió que la app de Chat aún no está configurada o la cuenta no cumple los requisitos. Para usar Google Chat se necesitan dos condiciones:'
                : 'The Google Chat API reported that the Chat app is not configured yet or the account is ineligible. Google Chat requires two prerequisites:'}
            </p>
            <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-amber-100/80">
              <li>
                {isEs
                  ? 'Usar una cuenta de Google Workspace de empresa/educación (las cuentas personales @gmail.com no están soportadas).'
                  : 'A Business/Enterprise Google Workspace account (consumer @gmail.com accounts are not supported).'}
              </li>
              <li>
                {isEs
                  ? 'Completar manualmente una única vez la configuración de la app en Google Cloud Console (nombre, avatar y descripción).'
                  : 'Complete the one-time Chat app configuration in Google Cloud Console (name, avatar URL, and description).'}
              </li>
            </ul>
            {error && <p className="text-xs text-amber-200/70">{error}</p>}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <a
                href={setupRequiredUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#ff6b00] px-4 py-2 text-xs font-bold text-black hover:bg-[#ff852e]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {isEs ? 'Abrir Google Cloud Console' : 'Open Google Cloud Console'}
              </a>
              <button
                type="button"
                onClick={() => void loadSpaces()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/15"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {isEs ? 'Reintentar' : 'Retry'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => void loadSpaces()}
          disabled={loadingSpaces}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-white/85 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingSpaces ? 'animate-spin' : ''}`} />
          {isEs ? 'Actualizar espacios' : 'Refresh spaces'}
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newSpaceName.trim()) return;
            setConfirmAction({ type: 'create_space', displayName: newSpaceName.trim() });
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={newSpaceName}
            onChange={(e) => setNewSpaceName(e.target.value)}
            placeholder={isEs ? 'Nuevo espacio...' : 'New space name...'}
            className="w-44 rounded-xl border border-white/10 bg-[#0d0d0d] px-3 py-2 text-xs text-white placeholder-white/40 outline-none focus:border-[#ff6b00] sm:w-52"
          />
          <button
            type="submit"
            disabled={!newSpaceName.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#ff6b00] px-3 py-2 text-xs font-bold text-black hover:bg-[#ff852e] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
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
            onClick={() => void loadSpaces()}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(240px,300px)_1fr]">
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b0b]">
          {loadingSpaces ? (
            <div className="space-y-3 p-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-9 animate-pulse rounded-lg bg-white/10" />
              ))}
            </div>
          ) : spaces.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <MessageSquare className="h-7 w-7 text-white/30" />
              <p className="text-sm font-medium text-white/70">
                {isEs ? 'No hay espacios disponibles.' : 'No Chat spaces found.'}
              </p>
            </div>
          ) : (
            <div className="max-h-[480px] divide-y divide-white/[0.06] overflow-y-auto">
              {spaces.map((space) => {
                const active = selectedSpace?.name === space.name;
                return (
                  <button
                    key={space.name}
                    type="button"
                    onClick={() => void loadMessages(space)}
                    className={`flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors ${
                      active ? 'bg-[#ff6b00]/15' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <MessageSquare className="h-4 w-4 shrink-0 text-[#ff852e]" />
                    <span className="truncate text-sm font-semibold text-white">
                      {space.displayName || space.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex min-h-[360px] flex-col rounded-2xl border border-white/10 bg-[#0b0b0b]">
          {selectedSpace ? (
            <>
              <div className="border-b border-white/10 px-4 py-3">
                <h2 className="text-sm font-bold text-white">
                  {selectedSpace.displayName || selectedSpace.name}
                </h2>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {loadingMessages ? (
                  <div className="space-y-3">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-12 w-3/4 animate-pulse rounded-xl bg-white/10" />
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <p className="py-10 text-center text-xs text-white/45">
                    {isEs ? 'Sin mensajes en este espacio.' : 'No messages in this space yet.'}
                  </p>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.name}
                      className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-white/50">
                        <span className="font-semibold text-[#ff9b52]">
                          {msg.sender?.displayName || msg.sender?.name || 'Member'}
                        </span>
                        {msg.createTime && (
                          <span>{new Date(msg.createTime).toLocaleString()}</span>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-white/85">
                        {msg.text || ''}
                      </p>
                    </div>
                  ))
                )}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!messageText.trim()) return;
                  setConfirmAction({
                    type: 'send_message',
                    space: selectedSpace,
                    text: messageText.trim(),
                  });
                }}
                className="flex items-center gap-2 border-t border-white/10 p-3"
              >
                <input
                  type="text"
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder={isEs ? 'Escribe un mensaje...' : 'Write a message...'}
                  className="flex-1 rounded-xl border border-white/10 bg-[#121212] px-3.5 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
                />
                <button
                  type="submit"
                  disabled={!messageText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#ff6b00] px-4 py-2 text-xs font-bold text-black hover:bg-[#ff852e] disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  {isEs ? 'Enviar' : 'Send'}
                </button>
              </form>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <MessageSquare className="h-8 w-8 text-white/25" />
              <p className="text-sm text-white/60">
                {isEs
                  ? 'Selecciona un espacio de Google Chat.'
                  : 'Select a Google Chat space.'}
              </p>
            </div>
          )}
        </div>
      </div>

      <WorkspaceConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'create_space'
            ? isEs
              ? '¿Crear espacio en Google Chat?'
              : 'Create Google Chat space?'
            : isEs
              ? '¿Enviar mensaje al espacio?'
              : 'Send message to space?'
        }
        description={
          confirmAction?.type === 'create_space'
            ? isEs
              ? `Se creará el espacio "${confirmAction.displayName}".`
              : `A new space named "${confirmAction.displayName}" will be created.`
            : isEs
              ? `Destino: ${confirmAction?.space.displayName || confirmAction?.space.name || ''}\nMensaje: ${confirmAction?.text ?? ''}`
              : `Space: ${confirmAction?.space.displayName || confirmAction?.space.name || ''}\nMessage: ${confirmAction?.text ?? ''}`
        }
        confirmLabel={busy ? (isEs ? 'Procesando...' : 'Working...') : isEs ? 'Confirmar' : 'Confirm'}
        cancelLabel={isEs ? 'Cancelar' : 'Cancel'}
        busy={busy}
        onConfirm={() => void executeConfirmed()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};

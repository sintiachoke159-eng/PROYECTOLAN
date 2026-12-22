import React from 'react';
import { AlertTriangle, Loader2, RefreshCw, Unlink, X } from 'lucide-react';

export interface DriveConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

export const GoogleSignInButton: React.FC<{
  label?: string;
  busy?: boolean;
  onClick: () => void;
  size?: 'sm' | 'md';
}> = ({ label = 'Iniciar sesión con Google', busy = false, onClick, size = 'md' }) => (
  <button
    type="button"
    disabled={busy}
    onClick={onClick}
    className={`inline-flex items-center justify-center gap-2.5 rounded-lg border border-[#dadce0] bg-white font-semibold text-[#1f1f1f] shadow-sm transition-colors hover:bg-[#f1f3f4] focus:outline-none focus:ring-2 focus:ring-[#4285f4]/60 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer ${
      size === 'sm' ? 'h-9 px-3.5 text-xs' : 'h-10 px-4 text-sm'
    }`}
  >
    {busy ? (
      <Loader2 className="h-4 w-4 animate-spin text-[#4285f4]" />
    ) : (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        aria-hidden="true"
        className="h-4 w-4 shrink-0"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
    )}
    <span>{label}</span>
  </button>
);

export const DriveReconnectBanner: React.FC<{
  visible: boolean;
  busy?: boolean;
  email?: string | null;
  onReconnect: () => void;
  onDisconnect?: () => void;
}> = ({ visible, busy, email, onReconnect, onDisconnect }) => {
  if (!visible) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <div>
          <p className="font-semibold text-amber-200">
            El permiso temporal de Google Drive caducó
          </p>
          <p className="text-xs text-amber-100/80">
            Tu sesión de {email || 'Google'} sigue abierta y tus datos cacheados están a salvo.
            Reconecta para sincronizar o desvincula Google Drive si está bloqueado.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onReconnect}
          className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-3.5 py-2 text-xs font-semibold text-black transition hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Reconectar Drive
        </button>
        {onDisconnect && (
          <button
            type="button"
            disabled={busy}
            onClick={onDisconnect}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-400/35 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-500/20 disabled:opacity-60 cursor-pointer"
          >
            <Unlink className="h-3.5 w-3.5" />
            Desvincular Drive
          </button>
        )}
      </div>
    </div>
  );
};

export const DriveConfirmDialog: React.FC<{
  state: DriveConfirmState | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ state, busy, onCancel, onConfirm }) => {
  if (!state) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-confirm-title"
    >
      <div className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#111115] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                state.danger ? 'bg-red-500/15 text-red-300' : 'bg-cyan-500/15 text-cyan-300'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <h3 id="drive-confirm-title" className="text-base font-semibold text-white">
              {state.title}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Cerrar confirmación"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-zinc-300">{state.description}</p>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition disabled:opacity-60 ${
              state.danger
                ? 'bg-red-600 text-white hover:bg-red-500'
                : 'bg-cyan-500 text-black hover:bg-cyan-400'
            }`}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

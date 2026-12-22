import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useAuth();

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-24 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none max-sm:right-3 max-sm:left-3 max-sm:w-auto"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.type === 'success' ? CheckCircle2 : toast.type === 'error' || toast.type === 'warning' ? AlertCircle : Info;
        const accent =
          toast.type === 'success'
            ? 'text-[#ff6b00]'
            : toast.type === 'error'
            ? 'text-red-400'
            : toast.type === 'warning'
            ? 'text-amber-300'
            : 'text-sky-300';

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-xl bg-[#131313] border border-white/10 shadow-2xl text-xs text-white"
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${accent}`} />
            <p className="flex-1 leading-relaxed">{toast.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Cerrar aviso"
              className="text-[#c4c4c4] hover:text-white shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

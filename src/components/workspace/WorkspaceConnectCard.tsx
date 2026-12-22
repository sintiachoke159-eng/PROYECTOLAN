import React from 'react';
import {
  CalendarDays,
  CheckSquare,
  FileText,
  FolderOpen,
  Mail,
  MessageSquare,
  ShieldAlert,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';

interface WorkspaceConnectCardProps {
  isEs: boolean;
  reason?: 'disconnected' | 'expired' | 'upgrade_scopes';
  connecting: boolean;
  errorMessage?: string | null;
  onConnect: () => void;
}

export const WorkspaceConnectCard: React.FC<WorkspaceConnectCardProps> = ({
  isEs,
  reason = 'disconnected',
  connecting,
  errorMessage,
  onConnect,
}) => {
  const services = [
    {
      icon: Mail,
      title: 'Gmail',
      desc: isEs
        ? 'Leer correos, redactar, enviar y mover a papelera.'
        : 'Read mail, compose, send, and trash messages.',
    },
    {
      icon: FolderOpen,
      title: 'Google Picker',
      desc: isEs
        ? 'Seleccionar archivos de Google Drive desde tu cuenta.'
        : 'Pick files directly from your Google Drive.',
    },
    {
      icon: FileText,
      title: 'Google Docs',
      desc: isEs
        ? 'Listar, leer, crear y agregar texto a documentos.'
        : 'List, read, create, and append text to docs.',
    },
    {
      icon: MessageSquare,
      title: 'Google Chat',
      desc: isEs
        ? 'Ver espacios y enviar mensajes (requiere cuenta Workspace).'
        : 'Browse spaces and post messages (Workspace account required).',
    },
    {
      icon: CalendarDays,
      title: 'Google Calendar',
      desc: isEs
        ? 'Consultar eventos próximos, crear, editar y eliminar.'
        : 'View upcoming events, create, edit, and delete.',
    },
    {
      icon: CheckSquare,
      title: 'Google Tasks',
      desc: isEs
        ? 'Gestionar listas, completar tareas y crear pendientes.'
        : 'Manage lists, complete tasks, and add to-dos.',
    },
  ];

  const subtitle =
    reason === 'expired'
      ? isEs
        ? 'Tu token temporal de sesión expiró. Vuelve a iniciar sesión para acceder a tus datos de Google Workspace.'
        : 'Your in-memory session token expired. Sign in again to access your Google Workspace data.'
      : reason === 'upgrade_scopes'
        ? isEs
          ? 'Tu sesión actual solo autorizó Google Drive. Conecta con Google para habilitar Gmail, Picker, Docs, Chat, Calendar y Tasks.'
          : 'Your current session only granted Google Drive. Connect with Google to authorize Gmail, Picker, Docs, Chat, Calendar, and Tasks.'
        : isEs
          ? 'Conecta tu cuenta de Google para gestionar Gmail, Drive Picker, Docs, Chat, Calendar y Tasks directamente desde tu cabina. El token solo vive en memoria.'
          : 'Connect your Google account to manage Gmail, Drive Picker, Docs, Chat, Calendar, and Tasks right from your studio. The token stays strictly in memory.';

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center justify-center px-4 py-10 sm:py-16">
      <div className="w-full rounded-2xl border border-white/10 bg-[#0b0b0b] p-6 sm:p-10">
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#ff6b00]/30 bg-[#ff6b00]/15 text-[#ff852e]">
            <Mail className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Google Workspace
          </h1>
          <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-white/65">
            {subtitle}
          </p>

          {errorMessage && (
            <div className="mt-5 flex w-full max-w-xl items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-left text-xs leading-relaxed text-red-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="mt-6">
            <GoogleSignInButton
              label={
                connecting
                  ? isEs
                    ? 'Conectando...'
                    : 'Connecting...'
                  : isEs
                    ? 'Iniciar sesión con Google'
                    : 'Sign in with Google'
              }
              loading={connecting}
              onClick={onConnect}
            />
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((svc) => {
            const Icon = svc.icon;
            return (
              <div
                key={svc.title}
                className="flex flex-col gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Icon className="h-4 w-4 shrink-0 text-[#ff852e]" />
                  <span>{svc.title}</span>
                </div>
                <p className="text-xs leading-relaxed text-white/55">{svc.desc}</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

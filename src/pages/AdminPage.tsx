import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import {
  ADMIN_EMAILS,
  ALLOWED_EMAILS,
  deleteAccessUser,
  listAccessUsers,
  saveAccessConfig,
  upsertAccessUser,
  type AccessUserEntry,
  type AccessUserStatus,
} from '../services/accessService';

export const AdminPage: React.FC = () => {
  const { prefs, notify } = useAuth();
  const {
    cloudUser,
    isAdmin,
    accessConfig,
    signInCloud,
    refreshAccessConfig,
  } = useCloudSync();

  const isEs = prefs.language === 'es';

  const [locked, setLocked] = useState(accessConfig.locked);
  const [requireAllowlist, setRequireAllowlist] = useState(accessConfig.requireAllowlist);
  const [lockMessage, setLockMessage] = useState(accessConfig.lockMessage);
  const [savingConfig, setSavingConfig] = useState(false);

  const [entries, setEntries] = useState<AccessUserEntry[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newStatus, setNewStatus] = useState<AccessUserStatus>('allowed');
  const [savingUser, setSavingUser] = useState(false);

  useEffect(() => {
    setLocked(accessConfig.locked);
    setRequireAllowlist(accessConfig.requireAllowlist);
    setLockMessage(accessConfig.lockMessage);
  }, [accessConfig]);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    try {
      const list = await listAccessUsers();
      setEntries(list);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cargar la lista de usuarios.', 'error');
    } finally {
      setLoadingUsers(false);
    }
  }, [isAdmin, notify]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-5">
        <div className="mx-auto w-14 h-14 rounded-full bg-[#ff6b00]/15 border border-[#ff6b00]/40 flex items-center justify-center text-[#ff6b00]">
          <ShieldCheck className="w-7 h-7" />
        </div>
        <h1 className="font-display text-2xl font-extrabold text-white">
          {isEs ? 'Panel de administrador restringido' : 'Admin panel restricted'}
        </h1>
        <p className="text-sm text-[#c4c4c4] leading-relaxed">
          {isEs
            ? 'Inicia sesión con la cuenta de administrador verificada para controlar el bloqueo de acceso y los usuarios de DRCK EVENTO.'
            : 'Sign in with the verified administrator account to manage access lock and users.'}
        </p>
        {!cloudUser && (
          <button
            type="button"
            onClick={() => void signInCloud()}
            className="h-12 px-6 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black font-bold text-sm transition-colors"
          >
            {isEs ? 'Iniciar sesión con Google' : 'Sign in with Google'}
          </button>
        )}
      </div>
    );
  }

  const handleSaveConfig = async (nextLocked = locked, nextAllowlist = requireAllowlist) => {
    setSavingConfig(true);
    try {
      await saveAccessConfig({
        locked: nextLocked,
        requireAllowlist: nextAllowlist,
        lockMessage,
      });
      await refreshAccessConfig();
      notify(
        isEs ? 'Control de acceso guardado en Firestore.' : 'Access control saved.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando configuración.', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setSavingUser(true);
    try {
      await upsertAccessUser(newEmail, newStatus, newLabel);
      setNewEmail('');
      setNewLabel('');
      await loadUsers();
      notify(isEs ? 'Usuario actualizado.' : 'User entry updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo guardar el usuario.', 'error');
    } finally {
      setSavingUser(false);
    }
  };

  const handleToggleUser = async (entry: AccessUserEntry) => {
    const nextStatus: AccessUserStatus = entry.status === 'blocked' ? 'allowed' : 'blocked';
    try {
      await upsertAccessUser(entry.emailLower, nextStatus, entry.label);
      await loadUsers();
      notify(
        nextStatus === 'blocked'
          ? isEs ? `${entry.emailLower} bloqueado.` : `${entry.emailLower} blocked.`
          : isEs ? `${entry.emailLower} autorizado.` : `${entry.emailLower} allowed.`,
        'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cambiar el estado.', 'error');
    }
  };

  const handleDeleteUser = async (entry: AccessUserEntry) => {
    try {
      await deleteAccessUser(entry.id);
      await loadUsers();
      notify(isEs ? 'Usuario eliminado de la lista.' : 'User removed.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo eliminar.', 'error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-10">
      <section className="rounded-2xl bg-[#0a0a0a] border border-[#ff6b00]/35 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#ff6b00]">
            <ShieldCheck className="w-4 h-4" />
            <span>DRCK EVENTO · Admin</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            {isEs ? 'Panel de acceso y control' : 'Access & control panel'}
          </h1>
          <p className="text-xs text-[#c4c4c4]">
            {cloudUser?.email}
          </p>
        </div>
      </section>

      {/* Global Lock & Allowlist Controls */}
      <section className="rounded-2xl bg-[#080808] border border-white/10 p-6 space-y-5">
        <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
          {locked ? <Lock className="w-5 h-5 text-[#ff6b00]" /> : <Unlock className="w-5 h-5 text-white" />}
          <span>{isEs ? 'Bloqueo global de la app' : 'Global app lock'}</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={savingConfig}
            onClick={() => {
              const next = !locked;
              setLocked(next);
              void handleSaveConfig(next, requireAllowlist);
            }}
            className={`min-h-[68px] p-4 rounded-xl border text-left transition-colors flex items-center justify-between gap-3 ${
              locked
                ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                : 'bg-[#101010] border-white/15 text-white hover:border-[#ff6b00]/60'
            }`}
          >
            <div>
              <div className="text-sm font-extrabold">
                {locked
                  ? isEs ? 'App bloqueada' : 'App locked'
                  : isEs ? 'App abierta' : 'App unlocked'}
              </div>
              <div className={`text-xs mt-0.5 ${locked ? 'text-black/80' : 'text-[#c4c4c4]'}`}>
                {isEs
                  ? 'Solo tú entras cuando está bloqueada'
                  : 'Only you can enter when locked'}
              </div>
            </div>
            {locked ? <Lock className="w-5 h-5 shrink-0" /> : <Unlock className="w-5 h-5 shrink-0" />}
          </button>

          <button
            type="button"
            disabled={savingConfig}
            onClick={() => {
              const next = !requireAllowlist;
              setRequireAllowlist(next);
              void handleSaveConfig(locked, next);
            }}
            className={`min-h-[68px] p-4 rounded-xl border text-left transition-colors flex items-center justify-between gap-3 ${
              requireAllowlist
                ? 'bg-white border-white text-black'
                : 'bg-[#101010] border-white/15 text-white hover:border-white/40'
            }`}
          >
            <div>
              <div className="text-sm font-extrabold">
                {requireAllowlist
                  ? isEs ? 'Solo lista autorizada' : 'Allowlist only'
                  : isEs ? 'Acceso general activo' : 'Open access'}
              </div>
              <div className={`text-xs mt-0.5 ${requireAllowlist ? 'text-black/80' : 'text-[#c4c4c4]'}`}>
                {isEs
                  ? 'Restringe el uso a correos aprobados'
                  : 'Restrict access to approved emails'}
              </div>
            </div>
            <Users className="w-5 h-5 shrink-0" />
          </button>
        </div>

        <div className="space-y-2">
          <label htmlFor="drck-lock-msg" className="text-xs font-semibold text-[#d4d4d4] block">
            {isEs ? 'Mensaje al bloquear (opcional)' : 'Lock screen message (optional)'}
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="drck-lock-msg"
              type="text"
              maxLength={240}
              value={lockMessage}
              onChange={(e) => setLockMessage(e.target.value)}
              placeholder={
                isEs
                  ? 'Ej: Cabina privada durante el evento.'
                  : 'Ex: Private booth during the event.'
              }
              className="flex-1 h-11 px-4 rounded-xl bg-black border border-white/15 text-sm text-white placeholder:text-[#8c8c8c] focus:outline-none focus:border-[#ff6b00]"
            />
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig(locked, requireAllowlist)}
              className="h-11 px-5 rounded-xl bg-[#ff6b00] hover:bg-[#ff8224] text-black font-bold text-sm transition-colors disabled:opacity-60 shrink-0"
            >
              {isEs ? 'Guardar mensaje' : 'Save message'}
            </button>
          </div>
        </div>
      </section>

      {/* Users Allowlist / Blocklist */}
      <section className="rounded-2xl bg-[#080808] border border-white/10 p-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-[#ff6b00]" />
            <span>{isEs ? 'Usuarios autorizados y bloqueados' : 'Allowed & blocked users'}</span>
          </h2>
          <button
            type="button"
            onClick={() => void loadUsers()}
            aria-label={isEs ? 'Recargar usuarios' : 'Refresh users'}
            className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/15 text-white flex items-center justify-center transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loadingUsers ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <form onSubmit={(e) => void handleAddUser(e)} className="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr_auto_auto] gap-2.5">
          <input
            type="email"
            required
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder={isEs ? 'correo@ejemplo.com' : 'user@example.com'}
            className="h-11 px-3.5 rounded-xl bg-black border border-white/15 text-sm text-white placeholder:text-[#8c8c8c] focus:outline-none focus:border-[#ff6b00]"
          />
          <input
            type="text"
            maxLength={80}
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder={isEs ? 'Nombre o rol (opcional)' : 'Name/role (optional)'}
            className="h-11 px-3.5 rounded-xl bg-black border border-white/15 text-sm text-white placeholder:text-[#8c8c8c] focus:outline-none focus:border-[#ff6b00]"
          />
          <select
            value={newStatus}
            onChange={(e) => setNewStatus(e.target.value as AccessUserStatus)}
            aria-label={isEs ? 'Estado de acceso' : 'Access status'}
            className="h-11 px-3 rounded-xl bg-black border border-white/15 text-sm text-white focus:outline-none focus:border-[#ff6b00]"
          >
            <option value="allowed">{isEs ? 'Autorizado' : 'Allowed'}</option>
            <option value="blocked">{isEs ? 'Bloqueado' : 'Blocked'}</option>
          </select>
          <button
            type="submit"
            disabled={savingUser}
            className="h-11 px-5 rounded-xl bg-[#ff6b00] hover:bg-[#ff8224] text-black font-bold text-sm flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            <span>{isEs ? 'Añadir' : 'Add'}</span>
          </button>
        </form>

        <div className="rounded-xl bg-[#0a0a0a] border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-[#ff9b52]">
              {isEs
                ? `Cuentas autorizadas por defecto (${ALLOWED_EMAILS.length})`
                : `Pre-authorized accounts (${ALLOWED_EMAILS.length})`}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
            {ALLOWED_EMAILS.map((email) => {
              const isEntryAdmin = (ADMIN_EMAILS as readonly string[]).includes(email);
              return (
                <div
                  key={email}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black border border-white/[0.08] text-xs"
                >
                  <span className="text-[#e5e5e5] truncate">{email}</span>
                  {isEntryAdmin && (
                    <span className="text-[10px] font-bold uppercase text-[#ff6b00] shrink-0">
                      Admin
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          {entries.length === 0 ? (
            <p className="text-xs text-[#a6a6a6] py-6 text-center border border-dashed border-white/10 rounded-xl">
              {isEs
                ? 'Sin bloqueos adicionales. Añade un correo arriba solo si necesitas bloquear una cuenta.'
                : 'No extra overrides. Add an email above only if you need to block an account.'}
            </p>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[#101010] border border-white/10"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white truncate">{entry.emailLower}</div>
                  {entry.label && (
                    <div className="text-xs text-[#c4c4c4] truncate">{entry.label}</div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleUser(entry)}
                    className={`h-10 px-3.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      entry.status === 'blocked'
                        ? 'bg-[#ff6b00] text-black hover:bg-[#ff8224]'
                        : 'bg-white text-black hover:bg-[#e5e5e5]'
                    }`}
                  >
                    {entry.status === 'blocked' ? (
                      <>
                        <Ban className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Bloqueado' : 'Blocked'}</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Autorizado' : 'Allowed'}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteUser(entry)}
                    aria-label={isEs ? `Eliminar ${entry.emailLower}` : `Delete ${entry.emailLower}`}
                    className="w-10 h-10 rounded-full border border-white/15 text-[#c4c4c4] hover:text-white hover:border-white/40 flex items-center justify-center transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};

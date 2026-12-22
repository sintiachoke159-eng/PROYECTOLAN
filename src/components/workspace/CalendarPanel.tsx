import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { formatEventTimeRange } from '../../services/workspaceConfig';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  updateCalendarEvent,
  WorkspaceApiError,
  type CalendarEvent,
} from '../../services/workspaceService';
import { WorkspaceConfirmModal } from './WorkspaceConfirmModal';

interface CalendarPanelProps {
  isEs: boolean;
  onAuthError: (message: string) => void;
}

function toLocalDateTimeInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultStartEnd(): { start: string; end: string } {
  const start = new Date();
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return {
    start: toLocalDateTimeInput(start.toISOString()),
    end: toLocalDateTimeInput(end.toISOString()),
  };
}

export const CalendarPanel: React.FC<CalendarPanelProps> = ({ isEs, onAuthError }) => {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const initialTimes = defaultStartEnd();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [summary, setSummary] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [startLocal, setStartLocal] = useState(initialTimes.start);
  const [endLocal, setEndLocal] = useState(initialTimes.end);

  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'save' }
    | { type: 'delete'; event: CalendarEvent }
    | null
  >(null);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listCalendarEvents({ maxResults: 25 });
      setEvents(items);
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load Calendar events.');
    } finally {
      setLoading(false);
    }
  }, [onAuthError]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const resetForm = () => {
    const times = defaultStartEnd();
    setEditingId(null);
    setSummary('');
    setLocation('');
    setDescription('');
    setStartLocal(times.start);
    setEndLocal(times.end);
  };

  const handleEdit = (ev: CalendarEvent) => {
    setEditingId(ev.id);
    setSummary(ev.summary ?? '');
    setLocation(ev.location ?? '');
    setDescription(ev.description ?? '');
    if (ev.start?.dateTime) setStartLocal(toLocalDateTimeInput(ev.start.dateTime));
    if (ev.end?.dateTime) setEndLocal(toLocalDateTimeInput(ev.end.dateTime));
    setNotice(null);
  };

  const executeConfirmed = async () => {
    if (!confirmAction) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (confirmAction.type === 'save') {
        const startDate = new Date(startLocal);
        const endDate = new Date(endLocal);
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
          throw new Error(isEs ? 'Fechas inválidas.' : 'Invalid start/end dates.');
        }
        if (endDate <= startDate) {
          throw new Error(
            isEs
              ? 'La hora de fin debe ser posterior al inicio.'
              : 'End time must be after start time.',
          );
        }
        const payload = {
          summary: summary.trim(),
          location: location.trim(),
          description: description.trim(),
          startIso: startDate.toISOString(),
          endIso: endDate.toISOString(),
        };
        if (editingId) {
          await updateCalendarEvent(editingId, payload);
          setNotice(isEs ? 'Evento actualizado.' : 'Event updated.');
        } else {
          await createCalendarEvent(payload);
          setNotice(isEs ? 'Evento creado.' : 'Event created.');
        }
        resetForm();
        await loadEvents();
      } else {
        await deleteCalendarEvent(confirmAction.event.id);
        setNotice(isEs ? 'Evento eliminado.' : 'Event deleted.');
        setEvents((prev) => prev.filter((e) => e.id !== confirmAction.event.id));
        if (editingId === confirmAction.event.id) resetForm();
      }
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Calendar action failed.');
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-white">
          {isEs ? 'Próximos eventos' : 'Upcoming Events'}
        </h2>
        <button
          type="button"
          onClick={() => void loadEvents()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-white/85 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          {isEs ? 'Actualizar' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => void loadEvents()}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_minmax(280px,360px)]">
        {/* Events List */}
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b0b]">
          {loading ? (
            <div className="space-y-3 p-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-white/10" />
              ))}
            </div>
          ) : events.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <CalendarDays className="h-7 w-7 text-white/30" />
              <p className="text-sm font-medium text-white/70">
                {isEs ? 'No tienes eventos próximos.' : 'No upcoming events.'}
              </p>
            </div>
          ) : (
            <div className="max-h-[540px] divide-y divide-white/[0.06] overflow-y-auto">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.02]"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-semibold text-white">
                      {ev.summary || (isEs ? '(Sin título)' : '(Untitled)')}
                    </p>
                    <p className="text-xs text-[#ff9b52]">
                      {formatEventTimeRange(ev.start, ev.end, isEs ? 'es' : 'en')}
                    </p>
                    {ev.location && (
                      <p className="flex items-center gap-1 text-xs text-white/55">
                        <MapPin className="h-3 w-3 shrink-0" />
                        <span className="truncate">{ev.location}</span>
                      </p>
                    )}
                    {ev.description && (
                      <p className="line-clamp-2 text-xs text-white/50">
                        {ev.description}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleEdit(ev)}
                      aria-label={isEs ? 'Editar evento' : 'Edit event'}
                      className="rounded-lg border border-white/10 p-1.5 text-white/65 hover:bg-white/10 hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction({ type: 'delete', event: ev })}
                      aria-label={isEs ? 'Eliminar evento' : 'Delete event'}
                      className="rounded-lg border border-red-500/25 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Create/Edit Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!summary.trim()) return;
            setConfirmAction({ type: 'save' });
          }}
          className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0b0b0b] p-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">
              {editingId
                ? isEs
                  ? 'Editar evento'
                  : 'Edit Event'
                : isEs
                  ? 'Nuevo evento'
                  : 'New Event'}
            </h3>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-white/60 hover:text-white"
              >
                {isEs ? 'Cancelar' : 'Cancel'}
              </button>
            )}
          </div>
          <input
            type="text"
            required
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder={isEs ? 'Título del evento' : 'Event title'}
            className="rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
          />
          <label className="text-[11px] font-medium text-white/55">
            {isEs ? 'Inicio' : 'Start'}
            <input
              type="datetime-local"
              required
              value={startLocal}
              onChange={(e) => setStartLocal(e.target.value)}
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-xs text-white outline-none focus:border-[#ff6b00]"
            />
          </label>
          <label className="text-[11px] font-medium text-white/55">
            {isEs ? 'Fin' : 'End'}
            <input
              type="datetime-local"
              required
              value={endLocal}
              onChange={(e) => setEndLocal(e.target.value)}
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-xs text-white outline-none focus:border-[#ff6b00]"
            />
          </label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder={isEs ? 'Ubicación (opcional)' : 'Location (optional)'}
            className="rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
          />
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={isEs ? 'Descripción (opcional)' : 'Description (optional)'}
            className="rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
          />
          <button
            type="submit"
            className="mt-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#ff6b00] px-4 py-2 text-xs font-bold text-black hover:bg-[#ff852e]"
          >
            <Plus className="h-3.5 w-3.5" />
            {editingId
              ? isEs
                ? 'Guardar cambios'
                : 'Save changes'
              : isEs
                ? 'Crear evento'
                : 'Create event'}
          </button>
        </form>
      </div>

      <WorkspaceConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'delete'
            ? isEs
              ? '¿Eliminar evento de Calendar?'
              : 'Delete Calendar event?'
            : editingId
              ? isEs
                ? '¿Guardar cambios del evento?'
                : 'Update Calendar event?'
              : isEs
                ? '¿Crear evento en Calendar?'
                : 'Create Calendar event?'
        }
        description={
          confirmAction?.type === 'delete'
            ? isEs
              ? `Se eliminará permanentemente "${confirmAction.event.summary || '(Sin título)'}".`
              : `"${confirmAction.event.summary || '(Untitled)'}" will be permanently deleted.`
            : isEs
              ? `Evento: ${summary.trim()}\nInicio: ${startLocal}\nFin: ${endLocal}`
              : `Event: ${summary.trim()}\nStart: ${startLocal}\nEnd: ${endLocal}`
        }
        confirmLabel={
          busy
            ? isEs
              ? 'Procesando...'
              : 'Working...'
            : confirmAction?.type === 'delete'
              ? isEs
                ? 'Eliminar'
                : 'Delete'
              : isEs
                ? 'Confirmar'
                : 'Confirm'
        }
        cancelLabel={isEs ? 'Cancelar' : 'Cancel'}
        destructive={confirmAction?.type === 'delete'}
        busy={busy}
        onConfirm={() => void executeConfirmed()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  createTask,
  deleteTask,
  listTaskLists,
  listTasks,
  updateTask,
  WorkspaceApiError,
  type TaskListSummary,
  type WorkspaceTask,
} from '../../services/workspaceService';
import { WorkspaceConfirmModal } from './WorkspaceConfirmModal';

interface TasksPanelProps {
  isEs: boolean;
  onAuthError: (message: string) => void;
}

export const TasksPanel: React.FC<TasksPanelProps> = ({ isEs, onAuthError }) => {
  const [taskLists, setTaskLists] = useState<TaskListSummary[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('');
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [loadingLists, setLoadingLists] = useState(true);
  const [loadingTasks, setLoadingTasks] = useState(false);

  const [newTitle, setNewTitle] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [confirmAction, setConfirmAction] = useState<
    | { type: 'create'; title: string; notes: string }
    | { type: 'toggle'; task: WorkspaceTask }
    | { type: 'delete'; task: WorkspaceTask }
    | null
  >(null);

  const loadTasksForList = useCallback(
    async (listId: string) => {
      if (!listId) return;
      setLoadingTasks(true);
      setError(null);
      try {
        const items = await listTasks(listId);
        setTasks(items);
      } catch (err) {
        if (err instanceof WorkspaceApiError && err.requiresReauth) {
          onAuthError(err.message);
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load tasks.');
      } finally {
        setLoadingTasks(false);
      }
    },
    [onAuthError],
  );

  const loadLists = useCallback(async () => {
    setLoadingLists(true);
    setError(null);
    try {
      const lists = await listTaskLists();
      setTaskLists(lists);
      if (lists.length > 0) {
        const nextId = lists.some((l) => l.id === selectedListId)
          ? selectedListId
          : lists[0].id;
        setSelectedListId(nextId);
        await loadTasksForList(nextId);
      } else {
        setSelectedListId('');
        setTasks([]);
      }
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load Google Task lists.');
    } finally {
      setLoadingLists(false);
    }
  }, [loadTasksForList, onAuthError, selectedListId]);

  useEffect(() => {
    void loadLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const executeConfirmed = async () => {
    if (!confirmAction || !selectedListId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (confirmAction.type === 'create') {
        await createTask(selectedListId, {
          title: confirmAction.title,
          notes: confirmAction.notes || undefined,
        });
        setNewTitle('');
        setNewNotes('');
        setNotice(isEs ? 'Tarea creada.' : 'Task created.');
        await loadTasksForList(selectedListId);
      } else if (confirmAction.type === 'toggle') {
        const nextStatus =
          confirmAction.task.status === 'completed' ? 'needsAction' : 'completed';
        await updateTask(selectedListId, confirmAction.task.id, { status: nextStatus });
        setNotice(
          nextStatus === 'completed'
            ? isEs
              ? 'Tarea marcada como completada.'
              : 'Task marked completed.'
            : isEs
              ? 'Tarea marcada como pendiente.'
              : 'Task reopened.',
        );
        await loadTasksForList(selectedListId);
      } else {
        await deleteTask(selectedListId, confirmAction.task.id);
        setNotice(isEs ? 'Tarea eliminada.' : 'Task deleted.');
        setTasks((prev) => prev.filter((t) => t.id !== confirmAction.task.id));
      }
    } catch (err) {
      if (err instanceof WorkspaceApiError && err.requiresReauth) {
        onAuthError(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Tasks action failed.');
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {taskLists.map((list) => (
            <button
              key={list.id}
              type="button"
              onClick={() => {
                setSelectedListId(list.id);
                void loadTasksForList(list.id);
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                selectedListId === list.id
                  ? 'bg-[#ff6b00] text-black'
                  : 'border border-white/10 bg-white/[0.04] text-white/75 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {list.title}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void loadLists()}
          disabled={loadingLists || loadingTasks}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-white/85 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingLists || loadingTasks ? 'animate-spin' : ''}`}
          />
          {isEs ? 'Actualizar' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => void loadLists()}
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

      {selectedListId && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newTitle.trim()) return;
            setConfirmAction({
              type: 'create',
              title: newTitle.trim(),
              notes: newNotes.trim(),
            });
          }}
          className="flex flex-col gap-2.5 rounded-2xl border border-white/10 bg-[#0b0b0b] p-4 sm:flex-row sm:items-center"
        >
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={isEs ? 'Nueva tarea...' : 'New task title...'}
            className="flex-1 rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
          />
          <input
            type="text"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            placeholder={isEs ? 'Notas (opcional)' : 'Notes (optional)'}
            className="sm:w-60 rounded-xl border border-white/10 bg-[#121212] px-3 py-2 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff6b00]"
          />
          <button
            type="submit"
            disabled={!newTitle.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#ff6b00] px-4 py-2 text-xs font-bold text-black hover:bg-[#ff852e] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            {isEs ? 'Agregar' : 'Add'}
          </button>
        </form>
      )}

      <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0b0b]">
        {loadingLists || loadingTasks ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-white/10" />
            ))}
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
            <CheckSquare className="h-7 w-7 text-white/30" />
            <p className="text-sm font-medium text-white/70">
              {isEs ? 'No hay tareas en esta lista.' : 'No tasks in this list.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {tasks.map((task) => {
              const completed = task.status === 'completed';
              return (
                <div
                  key={task.id}
                  className="flex items-start justify-between gap-3 px-4 py-3.5 hover:bg-white/[0.02]"
                >
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ type: 'toggle', task })}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        completed
                          ? 'border-[#ff6b00] bg-[#ff6b00] text-black'
                          : 'border-white/30 bg-transparent text-transparent hover:border-[#ff6b00]'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium ${
                          completed ? 'text-white/40 line-through' : 'text-white'
                        }`}
                      >
                        {task.title}
                      </p>
                      {task.notes && (
                        <p className="mt-0.5 text-xs text-white/50">{task.notes}</p>
                      )}
                      {task.due && (
                        <p className="mt-1 text-[11px] text-[#ff9b52]">
                          {new Date(task.due).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAction({ type: 'delete', task })}
                    aria-label={isEs ? 'Eliminar tarea' : 'Delete task'}
                    className="shrink-0 rounded-lg border border-red-500/25 bg-red-500/10 p-1.5 text-red-300 hover:bg-red-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <WorkspaceConfirmModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'delete'
            ? isEs
              ? '¿Eliminar esta tarea?'
              : 'Delete this task?'
            : confirmAction?.type === 'toggle'
              ? confirmAction.task.status === 'completed'
                ? isEs
                  ? '¿Reabrir esta tarea?'
                  : 'Reopen this task?'
                : isEs
                  ? '¿Marcar como completada?'
                  : 'Mark task completed?'
              : isEs
                ? '¿Crear esta tarea?'
                : 'Create this task?'
        }
        description={
          confirmAction?.type === 'create'
            ? confirmAction.title
            : confirmAction?.task.title ?? ''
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

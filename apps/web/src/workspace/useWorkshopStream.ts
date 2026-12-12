import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  Artisan,
  Task,
  TaskActivity,
  TaskArchiveFilter,
  TaskDetail,
  WorkshopEventEnvelope,
} from '@kobo/shared';
import type { WorkshopTransport } from '../api/transport';
import type {
  CelebrationRecord,
  ErrandTransitionRecord,
  FailureRecord,
  StatusBubbleRecord,
} from '../workshop/sceneProjection';

export function upsertTask(list: Task[], incoming: Task): Task[] {
  const idx = list.findIndex((t) => t.id === incoming.id);
  if (idx < 0) return [incoming, ...list];
  const copy = [...list];
  // Presence events carry a slim DTO for non-Foreman subscribers;
  // merge so Foreman-only fields already known (scopes, allowlist,
  // usage, hasApiKey) are not wiped by an absent field.
  copy[idx] = { ...list[idx], ...incoming };
  return copy;
}

export function stampTasksArchivedAt(
  list: Task[],
  ids: Set<string>,
  archivedAt: string | null,
): Task[] {
  let changed = false;
  const next = list.map((item) => {
    if (!ids.has(item.id) || item.archivedAt === archivedAt) return item;
    changed = true;
    return { ...item, archivedAt };
  });
  return changed ? next : list;
}

export function upsertArtisan(list: Artisan[], incoming: Artisan): Artisan[] {
  const idx = list.findIndex((a) => a.id === incoming.id);
  if (idx < 0) return [...list, incoming];
  const copy = [...list];
  // Presence events carry a slim DTO for non-Foreman subscribers;
  // merge so Foreman-only fields already known (scopes, allowlist,
  // usage, hasApiKey) are not wiped by an absent field.
  copy[idx] = { ...list[idx], ...incoming };
  return copy;
}

interface UseWorkshopStreamOptions {
  transport: WorkshopTransport;
  activeProjectId: string;
  archiveScope: TaskArchiveFilter;
  onReconnect: (projectId: string) => void;
  onRefreshTasks?: (projectId: string) => void;
  onRefreshScopedTasks?: (projectId: string, scope: TaskArchiveFilter) => void;
  onTelemetryEvent?: () => void;
  /** Every envelope, before state application (soundscape, Artisan Stream). */
  onEvent?: (envelope: WorkshopEventEnvelope) => void;
  setTasks: Dispatch<SetStateAction<Task[]>>;
  setScopedTasks: Dispatch<SetStateAction<Task[]>>;
  setArtisans: Dispatch<SetStateAction<Artisan[]>>;
  setSelectedTask: Dispatch<SetStateAction<TaskDetail | null>>;
}

export function useWorkshopStream({
  transport,
  activeProjectId,
  archiveScope,
  onReconnect,
  onRefreshTasks,
  onRefreshScopedTasks,
  onTelemetryEvent,
  onEvent,
  setTasks,
  setScopedTasks,
  setArtisans,
  setSelectedTask,
}: UseWorkshopStreamOptions) {
  const [streamStatus, setStreamStatus] = useState<'connected' | 'reconnecting'>('connected');
  const prevStreamStatusRef = useRef<'connected' | 'reconnecting'>('connected');
  const [bubbles, setBubbles] = useState<StatusBubbleRecord[]>([]);
  const [celebrations, setCelebrations] = useState<CelebrationRecord[]>([]);
  const [failures, setFailures] = useState<FailureRecord[]>([]);
  const [errands, setErrands] = useState<ErrandTransitionRecord[]>([]);
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const archiveScopeRef = useRef(archiveScope);
  archiveScopeRef.current = archiveScope;
  const onReconnectRef = useRef(onReconnect);
  onReconnectRef.current = onReconnect;
  const onRefreshTasksRef = useRef(onRefreshTasks);
  onRefreshTasksRef.current = onRefreshTasks;
  const onRefreshScopedTasksRef = useRef(onRefreshScopedTasks);
  onRefreshScopedTasksRef.current = onRefreshScopedTasks;
  const onTelemetryEventRef = useRef(onTelemetryEvent);
  onTelemetryEventRef.current = onTelemetryEvent;
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const reconnectStream = useCallback(() => {
    setReconnectNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!activeProjectId) return;
    const timers = timersRef.current;

    const scheduleTimer = (delayMs: number, fn: () => void) => {
      const handle = setTimeout(() => {
        timers.delete(handle);
        fn();
      }, delayMs);
      timers.add(handle);
    };

    const setArtisanErrand = (
      artisanHandle: string,
      taskId: string,
      phase: ErrandTransitionRecord['phase'],
      durationMs: number,
    ) => {
      const expiresAtMs = Date.now() + durationMs;
      setErrands((prev) => [
        ...prev.filter((e) => e.artisanHandle !== artisanHandle && e.expiresAtMs > Date.now()),
        { artisanHandle, taskId, phase, expiresAtMs },
      ]);
      scheduleTimer(durationMs + 20, () => {
        const now = Date.now();
        setErrands((prev) => prev.filter((e) => e.expiresAtMs > now));
      });
    };

    const unsubscribe = transport.subscribeEvents(
      activeProjectId,
      (envelope) => {
        onEventRef.current?.(envelope);
        const payload = envelope.payload as {
          task?: Task;
          artisan?: Artisan;
          activity?: TaskActivity;
          archivedIds?: string[];
          unarchivedIds?: string[];
        };
        if (envelope.type === 'task.archived' && payload.task) {
          const incomingTask = payload.task;
          const archivedSet = new Set(
            payload.archivedIds && payload.archivedIds.length > 0
              ? payload.archivedIds
              : [incomingTask.id],
          );
          if (incomingTask.projectId === activeProjectId) {
            setTasks((prev) => prev.filter((t) => !archivedSet.has(t.id)));
            const scope = archiveScopeRef.current;
            if (scope === 'archived' || scope === 'all') {
              setScopedTasks((prev) =>
                upsertTask(
                  stampTasksArchivedAt(prev, archivedSet, incomingTask.archivedAt),
                  incomingTask,
                ),
              );
              if (scope === 'archived' && archivedSet.size > 1) {
                onRefreshScopedTasksRef.current?.(activeProjectId, scope);
              }
            }
          }
          setSelectedTask((prev) => {
            if (!prev) return prev;
            const updatedSubtasks = prev.subtasks.some((s) => archivedSet.has(s.id))
              ? prev.subtasks.map((s) =>
                  archivedSet.has(s.id) ? { ...s, archivedAt: incomingTask.archivedAt } : s,
                )
              : prev.subtasks;
            if (prev.id === incomingTask.id) {
              return { ...prev, ...incomingTask, subtasks: updatedSubtasks };
            }
            if (archivedSet.has(prev.id)) {
              return { ...prev, archivedAt: incomingTask.archivedAt, subtasks: updatedSubtasks };
            }
            return updatedSubtasks !== prev.subtasks
              ? { ...prev, subtasks: updatedSubtasks }
              : prev;
          });
        } else if (envelope.type === 'task.unarchived' && payload.task) {
          const incomingTask = payload.task;
          const unarchivedSet = new Set(
            payload.unarchivedIds && payload.unarchivedIds.length > 0
              ? payload.unarchivedIds
              : [incomingTask.id],
          );
          if (incomingTask.projectId === activeProjectId) {
            setTasks((prev) => upsertTask(prev, incomingTask));
            if (unarchivedSet.size > 1) {
              onRefreshTasksRef.current?.(activeProjectId);
            }
            const scope = archiveScopeRef.current;
            if (scope === 'archived') {
              setScopedTasks((prev) => prev.filter((t) => !unarchivedSet.has(t.id)));
            } else if (scope === 'all') {
              setScopedTasks((prev) =>
                upsertTask(stampTasksArchivedAt(prev, unarchivedSet, null), incomingTask),
              );
              if (unarchivedSet.size > 1) {
                onRefreshScopedTasksRef.current?.(activeProjectId, scope);
              }
            }
          }
          setSelectedTask((prev) => {
            if (!prev) return prev;
            const updatedSubtasks = prev.subtasks.some((s) => unarchivedSet.has(s.id))
              ? prev.subtasks.map((s) => (unarchivedSet.has(s.id) ? { ...s, archivedAt: null } : s))
              : prev.subtasks;
            if (prev.id === incomingTask.id) {
              return { ...prev, ...incomingTask, subtasks: updatedSubtasks };
            }
            if (unarchivedSet.has(prev.id)) {
              return { ...prev, archivedAt: null, subtasks: updatedSubtasks };
            }
            return updatedSubtasks !== prev.subtasks
              ? { ...prev, subtasks: updatedSubtasks }
              : prev;
          });
        } else if (payload.task) {
          const incomingTask = payload.task;
          if (incomingTask.projectId === activeProjectId) {
            setTasks((prev) =>
              incomingTask.archivedAt
                ? prev.filter((t) => t.id !== incomingTask.id)
                : upsertTask(prev, incomingTask),
            );
            const scope = archiveScopeRef.current;
            if (scope === 'all') {
              setScopedTasks((prev) => upsertTask(prev, incomingTask));
            } else if (scope === 'archived') {
              setScopedTasks((prev) =>
                incomingTask.archivedAt
                  ? upsertTask(prev, incomingTask)
                  : prev.filter((t) => t.id !== incomingTask.id),
              );
            }
          }
          setSelectedTask((prev) => {
            if (!prev || prev.id !== incomingTask.id) return prev;
            const nextActivities =
              payload.activity && !prev.activities.some((a) => a.id === payload.activity!.id)
                ? [...prev.activities, payload.activity]
                : prev.activities;
            return { ...prev, ...incomingTask, activities: nextActivities };
          });
          if (envelope.type === 'task.claimed' && incomingTask.assigneeId) {
            const handle = incomingTask.assigneeId;
            setArtisanErrand(handle, incomingTask.id, 'pluck_scroll', 1400);
            scheduleTimer(1400, () => {
              setArtisanErrand(handle, incomingTask.id, 'carry_to_alcove', 2000);
            });
          }
          if (envelope.type === 'task.awaiting_review' && incomingTask.assigneeId) {
            setArtisanErrand(incomingTask.assigneeId, incomingTask.id, 'carry_to_review', 2000);
          }
          if (envelope.type === 'task.status_posted' && payload.activity) {
            const actorHandle = payload.activity.actorId || incomingTask.assigneeId;
            if (actorHandle) {
              setBubbles((prev) => [
                ...prev.filter((b) => b.expiresAtMs > Date.now()).slice(-15),
                {
                  artisanHandle: actorHandle,
                  taskId: incomingTask.id,
                  message: payload.activity!.message,
                  expiresAtMs: Date.now() + 10_000,
                },
              ]);
              scheduleTimer(10_050, () => {
                const now = Date.now();
                setBubbles((prev) => prev.filter((b) => b.expiresAtMs > now));
              });
            }
          }
          if (
            (envelope.type === 'task.completed' || envelope.type === 'task.auto_approved') &&
            incomingTask.assigneeId
          ) {
            const handle = incomingTask.assigneeId;
            setCelebrations((prev) => [
              ...prev.filter((c) => c.expiresAtMs > Date.now()).slice(-10),
              { artisanHandle: handle, expiresAtMs: Date.now() + 7_500 },
            ]);
            setArtisanErrand(handle, incomingTask.id, 'carry_to_shelf', 1800);
            scheduleTimer(7_550, () => {
              const now = Date.now();
              setCelebrations((prev) => prev.filter((c) => c.expiresAtMs > now));
            });
          }
          if (envelope.type === 'task.failed') {
            const actorHandle = payload.activity?.actorId || incomingTask.assigneeId;
            if (actorHandle) {
              setFailures((prev) => [
                ...prev.filter((f) => f.expiresAtMs > Date.now()).slice(-10),
                {
                  artisanHandle: actorHandle,
                  taskId: incomingTask.id,
                  expiresAtMs: Date.now() + 6_000,
                },
              ]);
              scheduleTimer(6_050, () => {
                const now = Date.now();
                setFailures((prev) => prev.filter((f) => f.expiresAtMs > now));
              });
            }
          }
        }
        if (
          envelope.type === 'task.unroutable' ||
          envelope.type === 'task.budget_exceeded' ||
          envelope.type === 'task.status_posted' ||
          envelope.type === 'task.completed' ||
          envelope.type === 'task.auto_approved' ||
          envelope.type === 'task.changes_requested' ||
          envelope.type === 'task.failed'
        ) {
          onTelemetryEventRef.current?.();
        }
        if (payload.artisan) {
          setArtisans((prev) => upsertArtisan(prev, payload.artisan!));
        }
      },
      (status) => {
        const wasReconnecting = prevStreamStatusRef.current === 'reconnecting';
        prevStreamStatusRef.current = status;
        setStreamStatus(status);
        if (wasReconnecting && status === 'connected') {
          onReconnectRef.current(activeProjectId);
        }
      },
    );

    return () => {
      unsubscribe();
      for (const handle of timers) {
        clearTimeout(handle);
      }
      timers.clear();
    };
  }, [
    transport,
    activeProjectId,
    reconnectNonce,
    setTasks,
    setScopedTasks,
    setArtisans,
    setSelectedTask,
  ]);

  return { streamStatus, bubbles, celebrations, failures, errands, reconnectStream };
}

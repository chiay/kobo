import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Artisan, Task, TaskActivity, TaskDetail } from '@kobo/shared';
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
  copy[idx] = incoming;
  return copy;
}

export function upsertArtisan(list: Artisan[], incoming: Artisan): Artisan[] {
  const idx = list.findIndex((a) => a.id === incoming.id);
  if (idx < 0) return [...list, incoming];
  const copy = [...list];
  copy[idx] = incoming;
  return copy;
}

interface UseWorkshopStreamOptions {
  transport: WorkshopTransport;
  activeProjectId: string;
  onReconnect: (projectId: string) => void;
  setTasks: Dispatch<SetStateAction<Task[]>>;
  setArtisans: Dispatch<SetStateAction<Artisan[]>>;
  setSelectedTask: Dispatch<SetStateAction<TaskDetail | null>>;
}

export function useWorkshopStream({
  transport,
  activeProjectId,
  onReconnect,
  setTasks,
  setArtisans,
  setSelectedTask,
}: UseWorkshopStreamOptions) {
  const [streamStatus, setStreamStatus] = useState<'connected' | 'reconnecting'>('connected');
  const prevStreamStatusRef = useRef<'connected' | 'reconnecting'>('connected');
  const [bubbles, setBubbles] = useState<StatusBubbleRecord[]>([]);
  const [celebrations, setCelebrations] = useState<CelebrationRecord[]>([]);
  const [failures, setFailures] = useState<FailureRecord[]>([]);
  const [errands, setErrands] = useState<ErrandTransitionRecord[]>([]);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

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
        const payload = envelope.payload as {
          task?: Task;
          artisan?: Artisan;
          activity?: TaskActivity;
        };
        if (payload.task) {
          const incomingTask = payload.task;
          if (incomingTask.projectId === activeProjectId) {
            setTasks((prev) => upsertTask(prev, incomingTask));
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
          if (envelope.type === 'task.completed' && incomingTask.assigneeId) {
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
        if (payload.artisan) {
          setArtisans((prev) => upsertArtisan(prev, payload.artisan!));
        }
      },
      (status) => {
        const wasReconnecting = prevStreamStatusRef.current === 'reconnecting';
        prevStreamStatusRef.current = status;
        setStreamStatus(status);
        if (wasReconnecting && status === 'connected') {
          onReconnect(activeProjectId);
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
  }, [transport, activeProjectId, onReconnect, setTasks, setArtisans, setSelectedTask]);

  return { streamStatus, bubbles, celebrations, failures, errands };
}

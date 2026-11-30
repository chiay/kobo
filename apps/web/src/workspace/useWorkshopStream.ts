import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Artisan, Task, TaskActivity, TaskDetail } from '@kobo/shared';
import type { WorkshopTransport } from '../api/transport';
import type {
  CelebrationRecord,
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

  useEffect(() => {
    if (!activeProjectId) return;
    return transport.subscribeEvents(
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
          if (envelope.type === 'task.status_posted' && payload.activity) {
            const actorHandle = payload.activity.actorId || incomingTask.assigneeId;
            if (actorHandle) {
              setBubbles((prev) => [
                ...prev.slice(-15),
                {
                  artisanHandle: actorHandle,
                  taskId: incomingTask.id,
                  message: payload.activity!.message,
                  expiresAtMs: Date.now() + 10_000,
                },
              ]);
            }
          }
          if (envelope.type === 'task.completed' && incomingTask.assigneeId) {
            setCelebrations((prev) => [
              ...prev.slice(-10),
              { artisanHandle: incomingTask.assigneeId!, expiresAtMs: Date.now() + 6_000 },
            ]);
          }
          if (envelope.type === 'task.failed') {
            const actorHandle = payload.activity?.actorId || incomingTask.assigneeId;
            if (actorHandle) {
              setFailures((prev) => [
                ...prev.slice(-10),
                {
                  artisanHandle: actorHandle,
                  taskId: incomingTask.id,
                  expiresAtMs: Date.now() + 6_000,
                },
              ]);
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
  }, [transport, activeProjectId, onReconnect, setTasks, setArtisans, setSelectedTask]);

  return { streamStatus, bubbles, celebrations, failures };
}

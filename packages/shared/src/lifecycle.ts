import type { TaskStatus } from './domain.js';

export const ALLOWED_TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ['ready', 'cancelled'],
  ready: ['pending', 'in_progress', 'cancelled'],
  in_progress: ['ready', 'awaiting_review', 'completed', 'failed', 'cancelled'],
  awaiting_review: ['in_progress', 'ready', 'completed', 'cancelled'],
  completed: [],
  failed: ['ready'],
  cancelled: ['ready'],
};

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_TASK_TRANSITIONS[from].includes(to);
}

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

export function computeSubtaskRollup(statuses: TaskStatus[]) {
  const rollup = {
    total: statuses.length,
    completed: 0,
    inProgress: 0,
    ready: 0,
    pending: 0,
    awaitingReview: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const s of statuses) {
    if (s === 'completed') rollup.completed++;
    else if (s === 'in_progress') rollup.inProgress++;
    else if (s === 'ready') rollup.ready++;
    else if (s === 'pending') rollup.pending++;
    else if (s === 'awaiting_review') rollup.awaitingReview++;
    else if (s === 'failed') rollup.failed++;
    else if (s === 'cancelled') rollup.cancelled++;
  }
  return rollup;
}

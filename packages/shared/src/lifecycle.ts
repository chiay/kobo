import { ARCHIVABLE_TASK_STATUSES, type ArchivableTaskStatus, type TaskStatus } from './domain.js';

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

export function isArchivableTaskStatus(status: TaskStatus): status is ArchivableTaskStatus {
  return (ARCHIVABLE_TASK_STATUSES as readonly string[]).includes(status);
}

export interface ClearShelfCandidate {
  id: string;
  parentTaskId: string | null;
  status: TaskStatus;
  archivedAt: string | null;
}

export interface ClearShelfEvaluation {
  eligibleCompletedIds: string[];
  archiveTargetIds: string[];
  skippedActiveParentCount: number;
}

/**
 * Evaluates which unarchived completed tasks can be archived in a Clear Shelf sweep
 * without leaving active tasks under an archived parent or hiding active descendants.
 */
export function evaluateClearShelf(tasks: readonly ClearShelfCandidate[]): ClearShelfEvaluation {
  const byId = new Map<string, ClearShelfCandidate>();
  const childrenByParent = new Map<string, ClearShelfCandidate[]>();

  for (const task of tasks) {
    if (task.archivedAt) continue;
    byId.set(task.id, task);
    if (task.parentTaskId) {
      const siblings = childrenByParent.get(task.parentTaskId) ?? [];
      siblings.push(task);
      childrenByParent.set(task.parentTaskId, siblings);
    }
  }

  const selfOrAncestorActive = new Map<string, boolean>();
  const hasSelfOrActiveAncestor = (startId: string): boolean => {
    const cached = selfOrAncestorActive.get(startId);
    if (cached !== undefined) return cached;

    const path: string[] = [];
    const inPath = new Set<string>();
    let cursor: string | null = startId;
    let result = false;

    while (cursor) {
      const memo = selfOrAncestorActive.get(cursor);
      if (memo !== undefined) {
        result = memo;
        break;
      }
      if (inPath.has(cursor)) {
        result = false;
        break;
      }
      const node = byId.get(cursor);
      if (!node) {
        result = false;
        break;
      }
      path.push(cursor);
      inPath.add(cursor);
      if (!isArchivableTaskStatus(node.status)) {
        result = true;
        break;
      }
      cursor = node.parentTaskId;
    }

    for (const id of path) {
      selfOrAncestorActive.set(id, result);
    }
    return result;
  };

  const subtreeHasActive = new Map<string, boolean>();
  const visitingSubtree = new Set<string>();
  const hasActiveInSubtree = (nodeId: string): { active: boolean; hitCycle: boolean } => {
    const cached = subtreeHasActive.get(nodeId);
    if (cached !== undefined) return { active: cached, hitCycle: false };

    const node = byId.get(nodeId);
    if (node && !isArchivableTaskStatus(node.status)) {
      subtreeHasActive.set(nodeId, true);
      return { active: true, hitCycle: false };
    }
    if (visitingSubtree.has(nodeId)) {
      return { active: false, hitCycle: true };
    }

    visitingSubtree.add(nodeId);
    let active = false;
    let hitCycle = false;
    for (const child of childrenByParent.get(nodeId) ?? []) {
      const res = hasActiveInSubtree(child.id);
      if (res.active) {
        active = true;
        break;
      }
      if (res.hitCycle) {
        hitCycle = true;
      }
    }
    visitingSubtree.delete(nodeId);

    if (active || !hitCycle) {
      subtreeHasActive.set(nodeId, active);
    }
    return { active, hitCycle };
  };

  const eligibleCompletedIds: string[] = [];
  const archiveTargetSet = new Set<string>();
  let skippedActiveParentCount = 0;

  for (const task of byId.values()) {
    if (task.status !== 'completed') continue;
    if (task.parentTaskId && hasSelfOrActiveAncestor(task.parentTaskId)) {
      skippedActiveParentCount += 1;
      continue;
    }
    if (hasActiveInSubtree(task.id).active) {
      continue;
    }
    eligibleCompletedIds.push(task.id);

    if (!archiveTargetSet.has(task.id)) {
      archiveTargetSet.add(task.id);
      const queue = [task.id];
      for (let head = 0; head < queue.length; head++) {
        const currentId = queue[head];
        for (const child of childrenByParent.get(currentId) ?? []) {
          if (archiveTargetSet.has(child.id)) continue;
          archiveTargetSet.add(child.id);
          queue.push(child.id);
        }
      }
    }
  }

  return {
    eligibleCompletedIds,
    archiveTargetIds: Array.from(archiveTargetSet),
    skippedActiveParentCount,
  };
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

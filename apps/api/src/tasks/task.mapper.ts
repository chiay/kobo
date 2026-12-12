import {
  createEmptyUsageRollup,
  type SubtaskSummary,
  type Task,
  type TaskActivity,
  type TaskSummary,
} from '@kobo/shared';
import type { TaskDocument } from './task.schema';
import type { TaskActivityDocument } from './task-activity.schema';

export function toTaskDto(doc: TaskDocument): Task {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId,
    parentTaskId: doc.parentTaskId ?? null,
    title: doc.title,
    description: doc.description ?? '',
    status: doc.status,
    priority: doc.priority,
    tags: doc.tags ?? [],
    requiredCapabilities: doc.requiredCapabilities ?? [],
    preferredCapabilities: doc.preferredCapabilities ?? [],
    routingMode: doc.routingMode ?? 'strict',
    blockedBy: doc.blockedBy ?? [],
    scheduledAt: doc.scheduledAt ? doc.scheduledAt.toISOString() : null,
    requireReview: Boolean(doc.requireReview),
    assigneeId: doc.assigneeId ?? null,
    leaseDurationSeconds: doc.leaseDurationSeconds ?? 900,
    leaseExpiresAt: doc.leaseExpiresAt ? doc.leaseExpiresAt.toISOString() : null,
    retryCount: doc.retryCount ?? 0,
    maxRetries: doc.maxRetries ?? 3,
    budgetUsd: doc.budgetUsd ?? null,
    usageTotals: doc.usageTotals ?? createEmptyUsageRollup(),
    unroutableNotifiedAt: doc.unroutableNotifiedAt ? doc.unroutableNotifiedAt.toISOString() : null,
    result: doc.result ?? null,
    reviewChecklist: doc.reviewChecklist ?? [],
    reviewRounds: doc.reviewRounds ?? [],
    revisionCount: doc.revisionCount ?? 0,
    preferredAssigneeId: doc.preferredAssigneeId ?? null,
    failureReason: doc.failureReason ?? null,
    archivedAt: doc.archivedAt ? doc.archivedAt.toISOString() : null,
    createdBy: doc.createdBy ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toTaskSummaryDto(doc: TaskDocument): TaskSummary {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId,
    parentTaskId: doc.parentTaskId ?? null,
    title: doc.title,
    status: doc.status,
    priority: doc.priority,
    tags: doc.tags ?? [],
    requiredCapabilities: doc.requiredCapabilities ?? [],
    preferredCapabilities: doc.preferredCapabilities ?? [],
    routingMode: doc.routingMode ?? 'strict',
    blockedBy: doc.blockedBy ?? [],
    requireReview: Boolean(doc.requireReview),
    assigneeId: doc.assigneeId ?? null,
    budgetUsd: doc.budgetUsd ?? null,
    totalCostUsd: doc.usageTotals?.totalCostUsd ?? 0,
    unroutableNotifiedAt: doc.unroutableNotifiedAt ? doc.unroutableNotifiedAt.toISOString() : null,
    revisionCount: doc.revisionCount ?? 0,
    archivedAt: doc.archivedAt ? doc.archivedAt.toISOString() : null,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toSubtaskSummaryDto(doc: TaskDocument, includeDescription = false): SubtaskSummary {
  return {
    id: doc._id.toString(),
    title: doc.title,
    status: doc.status,
    priority: doc.priority,
    assigneeId: doc.assigneeId ?? null,
    blockedBy: doc.blockedBy ?? [],
    archivedAt: doc.archivedAt ? doc.archivedAt.toISOString() : null,
    ...(includeDescription ? { description: doc.description ?? '' } : {}),
  };
}

export function toActivityDto(doc: TaskActivityDocument): TaskActivity {
  return {
    id: doc._id.toString(),
    taskId: doc.taskId,
    actorType: doc.actorType,
    actorId: doc.actorId,
    kind: doc.kind,
    message: doc.message,
    fromStatus: doc.fromStatus ?? null,
    toStatus: doc.toStatus ?? null,
    ...(doc.usage ? { usage: doc.usage } : {}),
    metadata: doc.metadata,
    createdAt: doc.createdAt.toISOString(),
  };
}

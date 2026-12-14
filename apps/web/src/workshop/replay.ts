import type {
  ProjectTimelineResponse,
  TaskSummary,
  TimelineEvent,
  WorkshopEventType,
} from '@kobo/shared';
import type { CelebrationRecord, FailureRecord, StatusBubbleRecord } from './sceneProjection';

/**
 * Time-Lapse Replay reconstruction (Living Workshop, ADR 0020).
 *
 * Pure projection of a Project Timeline at a cursor instant. The Timeline is
 * a bounded window (API caps Tasks/events), so reconstruction is approximate
 * by design and follows the API's actual assignee semantics, verified in
 * `apps/api/src/tasks/tasks.service.ts`:
 *
 * - Claim/assign (`ready -> in_progress`): assignee is the activity actor
 *   (canonical handle, also for Foreman assignment).
 * - `awaiting_review`, `completed` (direct, approved, or auto-approved),
 *   `failed` (explicit fail / budget guardrail), and `cancelled` KEEP the
 *   assignee — the scene projection relies on this to stand the Artisan at
 *   the Review Counter / celebrate / look flustered. (The spec sample
 *   cleared the assignee on `awaiting_review`; that would teleport the
 *   Artisan back to the Tea Hearth, so we deliberately deviate.)
 * - `ready`/`pending` clear the assignee (release, re-queue, lease expiry,
 *   changes-requested without resume, scheduler promotion). Changes
 *   requested WITH resume goes `awaiting_review -> in_progress` with the
 *   Foreman as actor, so the previous assignee is kept, not overwritten.
 * - `lease_expired` clears the assignee even when it exhausts retries into
 *   `failed` (the one failed path that nulls it in the API).
 * - `archived`/`unarchived` toggle `archivedAt` at the event instant;
 *   `status_post`/`comment`/`usage_recorded` and same-status `state_change`
 *   (edits, unroutable flag) do not move the Task. Unroutable/budget are
 *   visible through their messages (and budget failure via `failed`).
 *
 * Ghost avoidance: a Task only enters the stage at its first Timeline event
 * (its `created` event when the window includes it). Tasks whose creation
 * fell outside the fetched window therefore appear at their first recorded
 * activity inside the window rather than haunting the stage from the start.
 * Their pre-window status is seeded from that first event's `fromStatus`
 * (falling back to the summary status), but the present-day summary's
 * assignee/archivedAt are never leaked backwards: the seeded assignee is
 * null unless inferable from the first event itself (an Artisan actor on a
 * Task already `in_progress`/`awaiting_review`), and the seeded
 * `archivedAt` is null unless the first event is `unarchived` (the Task was
 * archived before the window, exact instant unknown). A non-Artisan actor
 * (`foreman`/`system`/`scheduler`/…) is never assigned: claim/assign
 * activities carry the assignee's handle as `actorId` even when
 * `actorType` is `foreman` (see `atomicClaimById`), while a
 * changes-requested resume carries the reviewer, so the previous assignee
 * is kept — or stays unknown (null) when it was never observed. Tasks with
 * no events in the window at all are omitted — the Replay shows the
 * recorded window, not today's roster.
 */

export const REPLAY_BUBBLE_TTL_MS = 4_000;
export const REPLAY_GAP_COMPRESS_THRESHOLD_MS = 30_000;
/** Real milliseconds a compressed idle gap takes to cross at 1x. */
export const REPLAY_GAP_COMPRESSED_MS = 2_000;
const CELEBRATION_TTL_MS = 7_500;
const FAILURE_TTL_MS = 6_000;

export interface ReplayStageSnapshot {
  tasks: TaskSummary[];
  /** Latest speech bubble per Artisan handle, within the TTL of the cursor. */
  activeBubbles: Record<string, { text: string; atMs: number }>;
  /** Scene-projection-shaped records (expiry in cursor time). */
  bubbles: StatusBubbleRecord[];
  celebrations: CelebrationRecord[];
  failures: FailureRecord[];
  /** Index of the last event at or before the cursor, -1 before the first. */
  activeEventIndex: number;
  cursorMs: number;
}

interface PreparedTimeline {
  eventMs: number[];
  rangeStartMs: number | null;
  summaryById: Map<string, TaskSummary>;
}

const preparedCache = new WeakMap<ProjectTimelineResponse, PreparedTimeline>();

function prepare(timeline: ProjectTimelineResponse): PreparedTimeline {
  const cached = preparedCache.get(timeline);
  if (cached) return cached;
  const eventMs = timeline.events.map((ev) => Date.parse(ev.timestamp));
  const rangeStartMs = timeline.rangeStart ? Date.parse(timeline.rangeStart) : null;
  const summaryById = new Map<string, TaskSummary>();
  for (const t of timeline.tasks) {
    summaryById.set(t.id, t);
  }
  const prepared = { eventMs, rangeStartMs, summaryById };
  preparedCache.set(timeline, prepared);
  return prepared;
}

/** Built-in actors that must never appear as a Task assignee in replay. */
const NON_ARTISAN_ACTOR_IDS = new Set(['foreman', 'viewer', 'system', 'health', 'scheduler']);

/**
 * The Artisan handle an event's actor identifies, or null for
 * Foreman/system actors. Claim/assign activities record the assignee's
 * handle as `actorId` (with `actorType: 'foreman'` for Foreman assignment),
 * so this keys off the id, not the type.
 */
function artisanHandleOf(ev: TimelineEvent): string | null {
  if (!ev.actorId || NON_ARTISAN_ACTOR_IDS.has(ev.actorId.toLowerCase())) return null;
  return ev.actorId;
}

/** Binary search: last event index with eventMs <= cursorMs, else -1. */
export function replayEventIndexAt(timeline: ProjectTimelineResponse, cursorMs: number): number {
  const { eventMs } = prepare(timeline);
  let lo = 0;
  let hi = eventMs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (eventMs[mid] <= cursorMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export function reconstructStageAt(
  timeline: ProjectTimelineResponse,
  cursorMs: number,
): ReplayStageSnapshot {
  const { eventMs, summaryById } = prepare(timeline);
  const activeEventIndex = replayEventIndexAt(timeline, cursorMs);

  const taskMap = new Map<string, TaskSummary>();
  const seedTask = (summary: TaskSummary, firstEvent: TimelineEvent): TaskSummary => {
    if (firstEvent.kind === 'created') {
      return {
        ...summary,
        status: firstEvent.toStatus ?? 'ready',
        assigneeId: null,
        archivedAt: null,
      };
    }
    // Creation outside the window: seed only what the first event itself
    // proves. The summary is present-day state — its assignee/archivedAt
    // must not leak into the past.
    const inferableAssignee =
      firstEvent.actorType === 'artisan' &&
      (firstEvent.fromStatus === 'in_progress' || firstEvent.fromStatus === 'awaiting_review')
        ? artisanHandleOf(firstEvent)
        : null;
    return {
      ...summary,
      status: firstEvent.fromStatus ?? summary.status,
      assigneeId: inferableAssignee,
      // `unarchived` proves the Task was archived before the window (the
      // event application below immediately clears this placeholder);
      // every other first event seeds unarchived, including `archived`.
      archivedAt: firstEvent.kind === 'unarchived' ? firstEvent.timestamp : null,
    };
  };

  const activeBubbles: Record<string, { text: string; atMs: number }> = {};
  const celebrations: CelebrationRecord[] = [];
  const failures: FailureRecord[] = [];

  for (let i = 0; i <= activeEventIndex; i++) {
    const ev = timeline.events[i];
    const evMs = eventMs[i];
    let task = taskMap.get(ev.taskId);
    if (!task) {
      const summary = summaryById.get(ev.taskId);
      if (!summary) continue;
      task = seedTask(summary, ev);
      taskMap.set(ev.taskId, task);
      // The seeding event itself is applied below like any other, except a
      // `created` event whose toStatus was already used as the seed.
      if (ev.kind === 'created') {
        if (ev.actorType === 'artisan' && cursorMs - evMs <= REPLAY_BUBBLE_TTL_MS) {
          activeBubbles[ev.actorId] = { text: ev.message, atMs: evMs };
        }
        continue;
      }
    }

    if (ev.kind === 'archived') {
      task.archivedAt = ev.timestamp;
    } else if (ev.kind === 'unarchived') {
      task.archivedAt = null;
    } else if (ev.toStatus && ev.toStatus !== ev.fromStatus) {
      const prevStatus = task.status;
      task.status = ev.toStatus;
      if (ev.toStatus === 'in_progress') {
        // Claim/assign from ready/pending: `actorId` is the assignee's
        // handle (even for Foreman assignment), unless it names a built-in
        // actor, in which case the assignee is unknown. Changes-requested
        // resume: actor is the reviewer, previous assignee resumes (and
        // stays unknown when never observed).
        if (prevStatus === 'ready' || prevStatus === 'pending') {
          task.assigneeId = artisanHandleOf(ev);
        } else if (!task.assigneeId && ev.actorType === 'artisan') {
          task.assigneeId = artisanHandleOf(ev);
        }
      } else if (ev.toStatus === 'ready' || ev.toStatus === 'pending') {
        task.assigneeId = null;
      } else if (ev.kind === 'lease_expired') {
        task.assigneeId = null;
      }
      // awaiting_review / completed / failed / cancelled keep the assignee.
      if (ev.kind === 'lease_expired' && ev.toStatus === 'failed') {
        task.assigneeId = null;
      }
    }

    if (ev.actorType === 'artisan' && cursorMs - evMs <= REPLAY_BUBBLE_TTL_MS) {
      activeBubbles[ev.actorId] = { text: ev.message, atMs: evMs };
    }
    if (
      ev.toStatus === 'completed' &&
      ev.fromStatus !== 'completed' &&
      task.assigneeId &&
      cursorMs - evMs <= CELEBRATION_TTL_MS
    ) {
      celebrations.push({
        artisanHandle: task.assigneeId,
        expiresAtMs: evMs + CELEBRATION_TTL_MS,
      });
    }
    if (
      ev.toStatus === 'failed' &&
      ev.fromStatus !== 'failed' &&
      cursorMs - evMs <= FAILURE_TTL_MS
    ) {
      const handle = ev.actorType === 'artisan' ? ev.actorId : task.assigneeId;
      if (handle) {
        failures.push({
          artisanHandle: handle,
          taskId: ev.taskId,
          expiresAtMs: evMs + FAILURE_TTL_MS,
        });
      }
    }
  }

  const bubbles: StatusBubbleRecord[] = Object.entries(activeBubbles).map(
    ([artisanHandle, bubble]) => ({
      artisanHandle,
      taskId: '',
      message: bubble.text,
      expiresAtMs: bubble.atMs + REPLAY_BUBBLE_TTL_MS,
    }),
  );

  return {
    tasks: Array.from(taskMap.values()),
    activeBubbles,
    bubbles,
    celebrations,
    failures,
    activeEventIndex,
    cursorMs,
  };
}

/**
 * Advance the replay cursor by `elapsedRealMs` of wall-clock playback at
 * `speed`, compressing idle gaps longer than 30s of timeline time so dead
 * air does not stall playback: a compressed gap costs
 * REPLAY_GAP_COMPRESSED_MS / speed real milliseconds to cross.
 *
 * The compression rate derives from the ORIGINAL inter-event gap (previous
 * event to next event), never from the remaining gap. Budgeting a fresh
 * compressed crossing for the remaining gap on every rAF frame would decay
 * exponentially (a 60s gap taking ~31s at 1x instead of 2s); with a fixed
 * rate, incremental frames cross in ~2s/speed total, and scrubbing into
 * the middle of a gap costs only the proportional remainder.
 */
export function advanceReplayCursor(
  timeline: ProjectTimelineResponse,
  cursorMs: number,
  elapsedRealMs: number,
  speed: number,
): number {
  if (elapsedRealMs <= 0 || speed <= 0) return cursorMs;
  const { eventMs, rangeStartMs } = prepare(timeline);
  let cursor = cursorMs;
  let remainingRealMs = elapsedRealMs;
  // Index of the first event strictly after the cursor.
  let nextIdx = replayEventIndexAt(timeline, cursor) + 1;
  while (remainingRealMs > 0) {
    if (nextIdx >= eventMs.length) {
      return cursor + remainingRealMs * speed;
    }
    const nextMs = eventMs[nextIdx];
    const remainingGapMs = nextMs - cursor;
    if (remainingGapMs <= 0) {
      nextIdx += 1;
      continue;
    }
    // Segment anchor: the previous event, or the window start when the
    // cursor sits before the first event.
    const segmentStartMs =
      nextIdx > 0 ? eventMs[nextIdx - 1] : Math.min(rangeStartMs ?? cursor, cursor);
    const originalGapMs = nextMs - segmentStartMs;
    // Timeline milliseconds advanced per real millisecond in this segment.
    const rate =
      originalGapMs > REPLAY_GAP_COMPRESS_THRESHOLD_MS
        ? (originalGapMs * speed) / REPLAY_GAP_COMPRESSED_MS
        : speed;
    const costRealMs = remainingGapMs / rate;
    if (remainingRealMs < costRealMs) {
      return cursor + remainingRealMs * rate;
    }
    remainingRealMs -= costRealMs;
    cursor = nextMs;
    nextIdx += 1;
  }
  return cursor;
}

/** Scrubber tick classification: emerald completed, amber review, rose failed. */
export function replayTickKind(
  ev: TimelineEvent,
): 'completed' | 'awaiting_review' | 'failed' | null {
  if (ev.kind === 'lease_expired') return 'failed';
  if (ev.toStatus === 'completed' && ev.fromStatus !== 'completed') return 'completed';
  if (ev.toStatus === 'awaiting_review' && ev.fromStatus !== 'awaiting_review')
    return 'awaiting_review';
  if (ev.toStatus === 'failed' && ev.fromStatus !== 'failed') return 'failed';
  return null;
}

/** Best-effort SSE event type for a Timeline event (soundscape during replay). */
export function workshopEventTypeForTimelineEvent(ev: TimelineEvent): WorkshopEventType | null {
  if (ev.kind === 'created') return 'task.created';
  if (ev.kind === 'status_post' || ev.kind === 'usage_recorded') return 'task.status_posted';
  if (ev.kind === 'archived') return 'task.archived';
  if (ev.kind === 'unarchived') return 'task.unarchived';
  if (ev.kind === 'review_requested') return 'task.awaiting_review';
  if (ev.kind === 'review_resolved') {
    if (ev.toStatus === 'completed') return 'task.completed';
    return 'task.changes_requested';
  }
  if (ev.toStatus && ev.toStatus !== ev.fromStatus) {
    switch (ev.toStatus) {
      case 'in_progress':
        return 'task.claimed';
      case 'awaiting_review':
        return 'task.awaiting_review';
      case 'completed':
        return 'task.completed';
      case 'failed':
        return 'task.failed';
      case 'cancelled':
        return 'task.cancelled';
      case 'ready':
        return 'task.ready';
      default:
        return null;
    }
  }
  return null;
}

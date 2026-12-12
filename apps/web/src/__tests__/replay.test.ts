import { describe, expect, it } from 'vitest';
import type { ProjectTimelineResponse, TaskSummary, TimelineEvent } from '@kobo/shared';
import {
  advanceReplayCursor,
  reconstructStageAt,
  replayTickKind,
  REPLAY_BUBBLE_TTL_MS,
} from '../workshop/replay';

const T0 = Date.parse('2026-12-11T10:00:00.000Z');
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

function summary(id: string, overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    projectId: 'proj-1',
    parentTaskId: null,
    title: `Task ${id}`,
    status: 'completed',
    priority: 1,
    tags: [],
    requiredCapabilities: [],
    preferredCapabilities: [],
    routingMode: 'strict',
    blockedBy: [],
    requireReview: true,
    assigneeId: 'smith',
    budgetUsd: null,
    totalCostUsd: 0,
    unroutableNotifiedAt: null,
    revisionCount: 0,
    archivedAt: null,
    updatedAt: at(60_000),
    ...overrides,
  };
}

function event(partial: Partial<TimelineEvent> & { timestamp: string }): TimelineEvent {
  return {
    id: `ev-${partial.timestamp}-${partial.kind ?? 'state_change'}`,
    taskId: 'task-1',
    taskTitle: 'Task task-1',
    actorType: 'artisan',
    actorId: 'smith',
    kind: 'state_change',
    message: 'event',
    fromStatus: null,
    toStatus: null,
    ...partial,
  };
}

function timeline(events: TimelineEvent[], tasks = [summary('task-1')]): ProjectTimelineResponse {
  return {
    projectId: 'proj-1',
    rangeStart: events[0]?.timestamp ?? null,
    rangeEnd: events[events.length - 1]?.timestamp ?? null,
    events,
    tasks,
    artisans: [],
  };
}

const lifecycle = timeline([
  event({
    timestamp: at(0),
    kind: 'created',
    actorType: 'foreman',
    actorId: 'foreman',
    toStatus: 'ready',
    message: 'created',
  }),
  event({
    timestamp: at(10_000),
    fromStatus: 'ready',
    toStatus: 'in_progress',
    message: 'claimed',
  }),
  event({
    timestamp: at(20_000),
    kind: 'status_post',
    fromStatus: 'in_progress',
    toStatus: 'in_progress',
    message: 'Tempering the blade',
  }),
  event({
    timestamp: at(30_000),
    kind: 'review_requested',
    fromStatus: 'in_progress',
    toStatus: 'awaiting_review',
    message: 'please review',
  }),
  event({
    timestamp: at(40_000),
    kind: 'review_resolved',
    actorType: 'foreman',
    actorId: 'foreman',
    fromStatus: 'awaiting_review',
    toStatus: 'completed',
    message: 'approved',
  }),
]);

describe('reconstructStageAt', () => {
  it('excludes tasks before their created event (no ghosts)', () => {
    const snap = reconstructStageAt(lifecycle, T0 - 1);
    expect(snap.tasks).toEqual([]);
    expect(snap.activeEventIndex).toBe(-1);
  });

  it('transitions created -> claimed -> status_post -> awaiting_review -> completed', () => {
    const created = reconstructStageAt(lifecycle, T0);
    expect(created.tasks[0]).toMatchObject({ status: 'ready', assigneeId: null });

    const claimed = reconstructStageAt(lifecycle, T0 + 10_000);
    expect(claimed.tasks[0]).toMatchObject({ status: 'in_progress', assigneeId: 'smith' });

    const posted = reconstructStageAt(lifecycle, T0 + 21_000);
    expect(posted.tasks[0].status).toBe('in_progress');
    expect(posted.activeBubbles.smith?.text).toBe('Tempering the blade');

    // Bubble TTL expires.
    const expired = reconstructStageAt(lifecycle, T0 + 20_000 + REPLAY_BUBBLE_TTL_MS + 1);
    expect(expired.activeBubbles.smith).toBeUndefined();

    // awaiting_review keeps the assignee (API semantics; scene projection
    // stands the Artisan at the Review Counter).
    const review = reconstructStageAt(lifecycle, T0 + 30_000);
    expect(review.tasks[0]).toMatchObject({ status: 'awaiting_review', assigneeId: 'smith' });

    const done = reconstructStageAt(lifecycle, T0 + 40_000);
    expect(done.tasks[0]).toMatchObject({ status: 'completed', assigneeId: 'smith' });
    expect(done.activeEventIndex).toBe(4);
    expect(done.celebrations.map((c) => c.artisanHandle)).toContain('smith');
  });

  it('handles changes_requested resume, ready release, and lease expiry', () => {
    const tl = timeline([
      event({
        timestamp: at(0),
        kind: 'created',
        toStatus: 'ready',
        actorType: 'foreman',
        actorId: 'foreman',
      }),
      event({ timestamp: at(1_000), fromStatus: 'ready', toStatus: 'in_progress' }),
      event({
        timestamp: at(2_000),
        kind: 'review_requested',
        fromStatus: 'in_progress',
        toStatus: 'awaiting_review',
      }),
      // Changes requested with resume: Foreman actor, smith keeps the task.
      event({
        timestamp: at(3_000),
        kind: 'review_resolved',
        actorType: 'foreman',
        actorId: 'foreman',
        fromStatus: 'awaiting_review',
        toStatus: 'in_progress',
      }),
      // Lease expiry back to ready clears the assignee.
      event({
        timestamp: at(4_000),
        kind: 'lease_expired',
        actorType: 'system',
        actorId: 'scheduler',
        fromStatus: 'in_progress',
        toStatus: 'ready',
      }),
    ]);
    expect(reconstructStageAt(tl, T0 + 3_000).tasks[0]).toMatchObject({
      status: 'in_progress',
      assigneeId: 'smith',
    });
    expect(reconstructStageAt(tl, T0 + 4_000).tasks[0]).toMatchObject({
      status: 'ready',
      assigneeId: null,
    });
  });

  it('lease_expired into failed clears assignee; explicit fail keeps it', () => {
    const leaseTl = timeline([
      event({
        timestamp: at(0),
        kind: 'created',
        toStatus: 'ready',
        actorType: 'foreman',
        actorId: 'foreman',
      }),
      event({ timestamp: at(1_000), fromStatus: 'ready', toStatus: 'in_progress' }),
      event({
        timestamp: at(2_000),
        kind: 'lease_expired',
        actorType: 'system',
        actorId: 'scheduler',
        fromStatus: 'in_progress',
        toStatus: 'failed',
      }),
    ]);
    expect(reconstructStageAt(leaseTl, T0 + 2_000).tasks[0]).toMatchObject({
      status: 'failed',
      assigneeId: null,
    });

    const failTl = timeline([
      event({
        timestamp: at(0),
        kind: 'created',
        toStatus: 'ready',
        actorType: 'foreman',
        actorId: 'foreman',
      }),
      event({ timestamp: at(1_000), fromStatus: 'ready', toStatus: 'in_progress' }),
      event({ timestamp: at(2_000), fromStatus: 'in_progress', toStatus: 'failed' }),
    ]);
    const snap = reconstructStageAt(failTl, T0 + 2_000);
    expect(snap.tasks[0]).toMatchObject({ status: 'failed', assigneeId: 'smith' });
    expect(snap.failures.map((f) => f.artisanHandle)).toContain('smith');
  });

  it('seeds tasks whose creation is outside the window at first activity', () => {
    const tl = timeline(
      [
        event({
          timestamp: at(5_000),
          kind: 'status_post',
          fromStatus: 'in_progress',
          toStatus: 'in_progress',
          message: 'mid-flight',
        }),
      ],
      // Present-day summary: different assignee, archived today. Neither
      // may leak into the seeded past; the assignee is inferred from the
      // Artisan actor on an in_progress Task instead.
      [
        summary('task-1', {
          status: 'completed',
          assigneeId: 'present-day-artisan',
          archivedAt: at(999_000),
        }),
      ],
    );
    expect(reconstructStageAt(tl, T0).tasks).toEqual([]);
    expect(reconstructStageAt(tl, T0 + 5_000).tasks[0]).toMatchObject({
      status: 'in_progress',
      assigneeId: 'smith',
      archivedAt: null,
    });
  });

  it('does not leak present assignee/archivedAt when not inferable from the first event', () => {
    const tl = timeline(
      [
        event({
          timestamp: at(5_000),
          kind: 'review_resolved',
          actorType: 'foreman',
          actorId: 'foreman',
          fromStatus: 'awaiting_review',
          toStatus: 'completed',
          message: 'approved',
        }),
      ],
      [summary('task-1', { assigneeId: 'smith', archivedAt: at(50_000) })],
    );
    expect(reconstructStageAt(tl, T0 + 5_000).tasks[0]).toMatchObject({
      status: 'completed',
      assigneeId: null,
      archivedAt: null,
    });

    // First event `archived`: archivedAt is the event instant, never the
    // present-day summary value. First event `unarchived`: cleared.
    const archivedTl = timeline(
      [
        event({
          timestamp: at(5_000),
          kind: 'archived',
          actorType: 'foreman',
          actorId: 'foreman',
          fromStatus: 'completed',
          toStatus: 'completed',
        }),
      ],
      [summary('task-1', { archivedAt: at(50_000) })],
    );
    expect(reconstructStageAt(archivedTl, T0 + 5_000).tasks[0].archivedAt).toBe(at(5_000));

    const unarchivedTl = timeline(
      [
        event({
          timestamp: at(5_000),
          kind: 'unarchived',
          actorType: 'foreman',
          actorId: 'foreman',
          fromStatus: 'completed',
          toStatus: 'completed',
        }),
      ],
      [summary('task-1', { archivedAt: null })],
    );
    expect(reconstructStageAt(unarchivedTl, T0 + 5_000).tasks[0].archivedAt).toBeNull();
  });

  it('never assigns foreman/system; Foreman assign carries the assignee handle', () => {
    const created = event({
      timestamp: at(0),
      kind: 'created',
      actorType: 'foreman',
      actorId: 'foreman',
      toStatus: 'ready',
    });
    // Real assign semantics (atomicClaimById): actorType foreman, but
    // actorId is the assignee's handle.
    const assignTl = timeline([
      created,
      event({
        timestamp: at(1_000),
        actorType: 'foreman',
        actorId: 'smith',
        fromStatus: 'ready',
        toStatus: 'in_progress',
        message: 'Task claimed by smith',
      }),
    ]);
    expect(reconstructStageAt(assignTl, T0 + 1_000).tasks[0]).toMatchObject({
      status: 'in_progress',
      assigneeId: 'smith',
    });

    // A foreman/system actor id itself must never become the assignee.
    for (const actorId of ['foreman', 'system', 'scheduler']) {
      const tl = timeline([
        created,
        event({
          timestamp: at(1_000),
          actorType: actorId === 'foreman' ? 'foreman' : 'system',
          actorId,
          fromStatus: 'ready',
          toStatus: 'in_progress',
        }),
      ]);
      expect(reconstructStageAt(tl, T0 + 1_000).tasks[0]).toMatchObject({
        status: 'in_progress',
        assigneeId: null,
      });
    }

    // Changes-requested resume as the first observed event: previous
    // assignee unknown, reviewer must not be assigned.
    const resumeTl = timeline(
      [
        event({
          timestamp: at(5_000),
          kind: 'review_resolved',
          actorType: 'foreman',
          actorId: 'foreman',
          fromStatus: 'awaiting_review',
          toStatus: 'in_progress',
        }),
      ],
      [summary('task-1', { assigneeId: 'smith' })],
    );
    expect(reconstructStageAt(resumeTl, T0 + 5_000).tasks[0]).toMatchObject({
      status: 'in_progress',
      assigneeId: null,
    });
  });

  it('omits tasks with no events in the window and toggles archivedAt', () => {
    const tl = timeline(
      [
        event({
          timestamp: at(0),
          kind: 'created',
          toStatus: 'ready',
          actorType: 'foreman',
          actorId: 'foreman',
        }),
        event({
          timestamp: at(1_000),
          kind: 'archived',
          actorType: 'foreman',
          actorId: 'foreman',
          fromStatus: 'ready',
          toStatus: 'ready',
        }),
        event({
          timestamp: at(2_000),
          kind: 'unarchived',
          actorType: 'foreman',
          actorId: 'foreman',
          fromStatus: 'ready',
          toStatus: 'ready',
        }),
      ],
      [summary('task-1'), summary('task-ghost')],
    );
    expect(reconstructStageAt(tl, T0 + 1_000).tasks).toHaveLength(1);
    expect(reconstructStageAt(tl, T0 + 1_000).tasks[0].archivedAt).toBe(at(1_000));
    expect(reconstructStageAt(tl, T0 + 2_000).tasks[0].archivedAt).toBeNull();
  });
});

describe('advanceReplayCursor gap compression', () => {
  const tl = timeline([
    event({ timestamp: at(0), kind: 'created', toStatus: 'ready' }),
    event({ timestamp: at(10 * 60_000), fromStatus: 'ready', toStatus: 'in_progress' }),
    event({
      timestamp: at(10 * 60_000 + 5_000),
      kind: 'status_post',
      fromStatus: 'in_progress',
      toStatus: 'in_progress',
    }),
  ]);

  it('compresses idle gaps over 30s instead of stalling', () => {
    // 2s of real playback at 1x crosses the whole 10-minute gap.
    expect(advanceReplayCursor(tl, T0, 2_000, 1)).toBe(T0 + 10 * 60_000);
    // Half that interpolates halfway across the compressed gap.
    expect(advanceReplayCursor(tl, T0, 1_000, 1)).toBe(T0 + 5 * 60_000);
  });

  it('advances normally within dense events at speed', () => {
    const start = T0 + 10 * 60_000;
    expect(advanceReplayCursor(tl, start, 1_000, 2)).toBe(start + 2_000);
    expect(advanceReplayCursor(tl, start, 10_000, 1)).toBe(start + 10_000);
  });

  it('crosses a 60s gap in ~2s/speed under incremental rAF frames', () => {
    // Regression: budgeting a fresh compressed crossing for the remaining
    // gap every frame decayed exponentially (~31s at 1x for a 60s gap).
    const gapTl = timeline([
      event({ timestamp: at(0), kind: 'created', toStatus: 'ready' }),
      event({ timestamp: at(60_000), fromStatus: 'ready', toStatus: 'in_progress' }),
    ]);
    const frameMs = 16.7;
    for (const [speed, expectedMs] of [
      [1, 2_000],
      [5, 400],
    ] as const) {
      let cursor = T0;
      let frames = 0;
      while (cursor < T0 + 60_000 && frames < 10_000) {
        cursor = advanceReplayCursor(gapTl, cursor, frameMs, speed);
        frames += 1;
      }
      const crossingMs = frames * frameMs;
      expect(cursor).toBeGreaterThanOrEqual(T0 + 60_000);
      // Within one frame of the intended compressed crossing time.
      expect(crossingMs).toBeGreaterThanOrEqual(expectedMs - frameMs);
      expect(crossingMs).toBeLessThanOrEqual(expectedMs + frameMs);
    }
  });

  it('scrubbing into the middle of a gap costs only the proportional remainder', () => {
    const gapTl = timeline([
      event({ timestamp: at(0), kind: 'created', toStatus: 'ready' }),
      event({ timestamp: at(60_000), fromStatus: 'ready', toStatus: 'in_progress' }),
    ]);
    // Halfway through the gap: half the 2s compressed cost remains at 1x.
    expect(advanceReplayCursor(gapTl, T0 + 30_000, 1_000, 1)).toBe(T0 + 60_000);
    expect(advanceReplayCursor(gapTl, T0 + 30_000, 500, 1)).toBe(T0 + 45_000);
    // Incremental frames from the scrub point agree.
    let cursor = T0 + 30_000;
    for (let i = 0; i < 60; i++) cursor = advanceReplayCursor(gapTl, cursor, 16.7, 1);
    expect(cursor).toBeGreaterThan(T0 + 59_000);
    expect(cursor).toBeLessThanOrEqual(T0 + 60_000 + 16.7 * 30);
  });
});

describe('replayTickKind', () => {
  it('classifies completed / awaiting_review / failed / lease_expired', () => {
    expect(
      replayTickKind(event({ timestamp: at(0), fromStatus: 'in_progress', toStatus: 'completed' })),
    ).toBe('completed');
    expect(
      replayTickKind(
        event({
          timestamp: at(0),
          kind: 'review_requested',
          fromStatus: 'in_progress',
          toStatus: 'awaiting_review',
        }),
      ),
    ).toBe('awaiting_review');
    expect(
      replayTickKind(event({ timestamp: at(0), fromStatus: 'in_progress', toStatus: 'failed' })),
    ).toBe('failed');
    expect(
      replayTickKind(
        event({
          timestamp: at(0),
          kind: 'lease_expired',
          fromStatus: 'in_progress',
          toStatus: 'ready',
        }),
      ),
    ).toBe('failed');
    expect(
      replayTickKind(
        event({
          timestamp: at(0),
          kind: 'status_post',
          fromStatus: 'in_progress',
          toStatus: 'in_progress',
        }),
      ),
    ).toBeNull();
  });
});

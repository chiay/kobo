import { describe, expect, it } from 'vitest';
import type { WorkshopEventEnvelope } from '@kobo/shared';
import {
  ARTISAN_STREAM_ENTRY_CAP,
  mergeStreamEntries,
  realStreamEntryFromEnvelope,
  shouldRefetchStreamForEnvelope,
  type StreamEntry,
} from '../components/ArtisanStreamDrawer';

const T0 = Date.parse('2026-12-11T10:00:00.000Z');
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

function activity(partial: Partial<StreamEntry> & { id: string }): StreamEntry {
  return {
    taskId: 'task-1',
    actorType: 'artisan',
    actorId: 'smith',
    kind: 'state_change',
    message: 'event',
    fromStatus: null,
    toStatus: null,
    createdAt: at(0),
    ...partial,
  };
}

function envelope(partial: Partial<WorkshopEventEnvelope>): WorkshopEventEnvelope {
  return {
    eventId: 'evt-1',
    type: 'task.completed',
    projectId: 'proj-1',
    timestamp: at(0),
    payload: {},
    ...partial,
  };
}

describe('mergeStreamEntries', () => {
  it('dedupes by real activity id only; rapid claim->complete both retained', () => {
    const claimed = activity({
      id: 'act-claim',
      message: 'Task claimed by smith',
      fromStatus: 'ready',
      toStatus: 'in_progress',
      createdAt: at(0),
    });
    // Same task, same kind, 500ms later — the old fuzzy dedupe dropped this.
    const completed = activity({
      id: 'act-complete',
      message: 'Task completed',
      fromStatus: 'in_progress',
      toStatus: 'completed',
      createdAt: at(500),
    });
    const merged = mergeStreamEntries([claimed], [completed, { ...claimed }]);
    expect(merged.map((e) => e.id)).toEqual(['act-claim', 'act-complete']);
  });

  it('keeps existing entries when a refetch brings nothing new', () => {
    const existing = [activity({ id: 'act-1', taskTitle: 'Forge lantern' })];
    const merged = mergeStreamEntries(existing, [activity({ id: 'act-1', taskTitle: undefined })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].taskTitle).toBe('Forge lantern');
    expect(mergeStreamEntries(existing, [])).toEqual(existing);
  });

  it('sorts chronologically and caps to the latest entries', () => {
    const many = Array.from({ length: ARTISAN_STREAM_ENTRY_CAP + 50 }, (_, i) =>
      activity({ id: `act-${i}`, createdAt: at(i * 1_000) }),
    );
    const merged = mergeStreamEntries([], [...many].reverse());
    expect(merged).toHaveLength(ARTISAN_STREAM_ENTRY_CAP);
    expect(merged[0].id).toBe('act-50');
    expect(merged[merged.length - 1].id).toBe(`act-${ARTISAN_STREAM_ENTRY_CAP + 49}`);
  });
});

describe('realStreamEntryFromEnvelope / shouldRefetchStreamForEnvelope', () => {
  it('never synthesizes an entry from assignee inference', () => {
    // Foreman archives/completes smith's task: payload has only { task }.
    const env = envelope({
      type: 'task.archived',
      payload: { task: { id: 'task-1', title: 'Forge lantern', assigneeId: 'smith' } },
    });
    expect(realStreamEntryFromEnvelope(env, 'smith', 'artisan-id-1')).toBeNull();
    expect(shouldRefetchStreamForEnvelope(env, 'smith', 'artisan-id-1')).toBe(true);
  });

  it('appends a real activity for this Artisan (handle or id) without refetch', () => {
    const byHandle = envelope({
      type: 'task.status_posted',
      payload: {
        task: { id: 'task-1', title: 'Forge lantern' },
        activity: activity({ id: 'act-post', kind: 'status_post', message: 'Tempering' }),
      },
    });
    expect(realStreamEntryFromEnvelope(byHandle, 'smith', 'artisan-id-1')).toMatchObject({
      id: 'act-post',
      taskTitle: 'Forge lantern',
    });
    expect(shouldRefetchStreamForEnvelope(byHandle, 'smith', 'artisan-id-1')).toBe(false);

    const byId = envelope({
      type: 'task.status_posted',
      payload: { activity: activity({ id: 'act-post-2', actorId: 'artisan-id-1' }) },
    });
    expect(realStreamEntryFromEnvelope(byId, 'smith', 'artisan-id-1')?.id).toBe('act-post-2');
  });

  it('refetches for task events carrying another actor activity; ignores presence', () => {
    const other = envelope({
      type: 'task.status_posted',
      payload: { activity: activity({ id: 'act-other', actorId: 'jones' }) },
    });
    expect(realStreamEntryFromEnvelope(other, 'smith', 'artisan-id-1')).toBeNull();
    expect(shouldRefetchStreamForEnvelope(other, 'smith', 'artisan-id-1')).toBe(true);

    const presence = envelope({ type: 'artisan.presence', payload: {} });
    expect(shouldRefetchStreamForEnvelope(presence, 'smith', 'artisan-id-1')).toBe(false);

    // Created/release/lease-expiry style events (task.* without activity)
    // all schedule a refetch so server attribution decides.
    for (const type of ['task.created', 'task.ready', 'task.claimed', 'task.failed'] as const) {
      expect(shouldRefetchStreamForEnvelope(envelope({ type }), 'smith', undefined)).toBe(true);
    }
  });
});

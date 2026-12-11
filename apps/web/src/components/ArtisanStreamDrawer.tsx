import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, X } from 'lucide-react';
import type {
  ActivityKind,
  ArtisanActivityFeedResponse,
  Task,
  TaskActivity,
  WorkshopEventEnvelope,
  WorkshopEventType,
} from '@kobo/shared';
import { useWorkshop } from '../workspace/WorkshopContext';
import { ArtisanPortrait } from './ArtisanPortrait';
import { useFocusTrap } from './useFocusTrap';

/**
 * Artisan Stream drawer (Living Workshop, ADR 0020): one Artisan's activity
 * feed, loaded from GET /api/artisans/:handle/activities, then kept live by
 * SSE. Most SSE payloads carry only `{ task }` (status posts also carry the
 * real `activity`), so live entries are synthesized from the envelope and
 * deduplicated against the initial load by activity id when available, else
 * by task + kind + near-identical timestamp.
 */

const LIVE_EVENT_KINDS: Partial<Record<WorkshopEventType, ActivityKind>> = {
  'task.created': 'created',
  'task.claimed': 'state_change',
  'task.status_posted': 'status_post',
  'task.awaiting_review': 'review_requested',
  'task.completed': 'state_change',
  'task.auto_approved': 'review_resolved',
  'task.changes_requested': 'review_resolved',
  'task.failed': 'state_change',
  'task.budget_exceeded': 'state_change',
  'task.cancelled': 'state_change',
  'task.archived': 'archived',
  'task.unarchived': 'unarchived',
};

interface StreamEntry extends TaskActivity {
  taskTitle?: string;
}

function entryFromEnvelope(
  envelope: WorkshopEventEnvelope,
  handle: string,
  artisanId: string | undefined,
): StreamEntry | null {
  const kind = LIVE_EVENT_KINDS[envelope.type];
  if (!kind) return null;
  const payload = envelope.payload as { task?: Task; activity?: TaskActivity };
  const activity = payload.activity;
  if (activity) {
    if (activity.actorId !== handle && activity.actorId !== artisanId) return null;
    return { ...activity, taskTitle: payload.task?.title };
  }
  const task = payload.task;
  if (!task || task.assigneeId !== handle) return null;
  return {
    id: `sse:${envelope.eventId}`,
    taskId: task.id,
    taskTitle: task.title,
    actorType: 'artisan',
    actorId: handle,
    kind,
    message: task.title,
    fromStatus: null,
    toStatus: task.status,
    createdAt: envelope.timestamp,
  };
}

function isDuplicate(entry: StreamEntry, existing: StreamEntry[]): boolean {
  return existing.some((other) => {
    if (other.id === entry.id) return true;
    if (other.taskId !== entry.taskId) return false;
    const timeDiff = Math.abs(Date.parse(other.createdAt) - Date.parse(entry.createdAt));
    if (timeDiff > 2_000) return false;
    return (
      other.kind === entry.kind ||
      (entry.kind === 'state_change' && other.kind === 'review_resolved') ||
      (entry.kind === 'review_resolved' && other.kind === 'state_change')
    );
  });
}

export function ArtisanStreamDrawer() {
  const { t, i18n } = useTranslation();
  const { state, actions } = useWorkshop();
  const handle = state.artisanStreamHandle;
  const [feed, setFeed] = useState<ArtisanActivityFeedResponse | null>(null);
  const [entries, setEntries] = useState<StreamEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [pinned, setPinned] = useState(true);
  const asideRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  pinnedRef.current = pinned;
  // Actions identity changes with live state; the load/subscribe effect must
  // only rerun when the target Artisan changes, or live entries would reset.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const close = useCallback(() => actions.closeArtisanStream(), [actions]);
  useFocusTrap(asideRef, Boolean(handle), close);

  const fallbackArtisan = useMemo(
    () => state.artisans.find((a) => a.handle === handle) ?? null,
    [state.artisans, handle],
  );
  const artisan = feed?.artisan ?? fallbackArtisan;

  useEffect(() => {
    if (!handle) return;
    let cancelled = false;
    let loaded = false;
    const buffered: WorkshopEventEnvelope[] = [];
    setFeed(null);
    setEntries([]);
    setLoading(true);
    setLoadError(false);
    setPinned(true);
    pinnedRef.current = true;

    // Subscribe before fetching so no live event is lost in the gap;
    // buffered envelopes are merged (and deduplicated) after the load.
    const unsubscribe = actionsRef.current.subscribeWorkshopEvents((envelope) => {
      if (!loaded) {
        buffered.push(envelope);
        return;
      }
      setEntries((prev) => {
        const entry = entryFromEnvelope(envelope, handle, fallbackArtisan?.id);
        if (!entry || isDuplicate(entry, prev)) return prev;
        return [...prev, entry];
      });
    });

    actionsRef.current
      .fetchArtisanActivities(handle)
      .then((fetched) => {
        if (cancelled) return;
        loaded = true;
        if (!fetched) {
          setLoadError(true);
          return;
        }
        setFeed(fetched);
        const initial: StreamEntry[] = [...fetched.activities].reverse();
        const merged = [...initial];
        for (const envelope of buffered) {
          const entry = entryFromEnvelope(envelope, handle, fetched.artisan.id);
          if (entry && !isDuplicate(entry, merged)) merged.push(entry);
        }
        merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setEntries(merged);
      })
      .catch(() => {
        if (!cancelled) {
          loaded = true;
          setLoadError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      unsubscribe();
    };
    // fallbackArtisan id is only a matching hint; refetching on roster
    // changes would reset the stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle]);

  // Auto-scroll while pinned to the bottom.
  useEffect(() => {
    const list = listRef.current;
    if (list && pinnedRef.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [entries]);

  if (!handle) return null;

  const activeTasks =
    feed?.activeTasks ??
    state.tasks
      .filter(
        (task) =>
          task.assigneeId === handle &&
          (task.status === 'in_progress' || task.status === 'awaiting_review'),
      )
      .map((task) => ({ id: task.id, title: task.title, status: task.status }));

  const taskTitleById = new Map<string, string>();
  for (const task of state.tasks) taskTitleById.set(task.id, task.title);
  for (const task of feed?.activeTasks ?? []) taskTitleById.set(task.id, task.title);

  const handleScroll = () => {
    const list = listRef.current;
    if (!list) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    setPinned(nearBottom);
  };

  const jumpToLatest = () => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
    setPinned(true);
  };

  const openTask = (taskId: string) => {
    close();
    void actions.openTask(taskId);
  };

  const formatTime = (iso: string) =>
    new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));

  return (
    <div className="fixed inset-0 z-[60]">
      <button
        type="button"
        aria-label={t('modal.closeTitle', { title: t('workshop.stream.title') })}
        onClick={close}
        className="absolute inset-0 h-full w-full cursor-default bg-stone-950/70"
      />
      <aside
        ref={asideRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('workshop.stream.ariaLabel', { handle })}
        className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-amber-800/60 bg-stone-900 shadow-2xl"
      >
        <header className="border-b border-stone-800 px-4 py-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {artisan && (
                <ArtisanPortrait
                  config={artisan.spriteConfig}
                  handle={artisan.handle}
                  size={48}
                  animated
                  label={t('atelier.portraitAria', { name: artisan.name })}
                />
              )}
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 truncate text-base font-semibold text-amber-100">
                  <Activity className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                  {artisan?.name ?? handle}
                  <span className="rounded-full border border-emerald-600/70 bg-emerald-950/70 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                    {t('workshop.stream.liveBadge')}
                  </span>
                </h2>
                <p className="truncate font-mono text-xs text-stone-400">
                  @{handle}
                  {artisan && (
                    <>
                      {' · '}
                      {t(`presence.${artisan.presenceStatus}`)}
                    </>
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label={t('modal.closeTitle', { title: t('workshop.stream.title') })}
              onClick={close}
              className="rounded-md p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {artisan && artisan.capabilities.length > 0 && (
            <div
              aria-label={t('workshop.stream.capabilitiesAria')}
              className="mt-2.5 flex flex-wrap gap-1"
            >
              {artisan.capabilities.map((capability) => (
                <span
                  key={capability}
                  className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[11px] text-stone-300"
                >
                  {capability}
                </span>
              ))}
            </div>
          )}

          <div className="mt-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-200">
              {t('workshop.stream.activeTasks')}
            </h3>
            {activeTasks.length === 0 ? (
              <p className="mt-1 text-xs text-stone-500">{t('workshop.stream.noActiveTasks')}</p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {activeTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => openTask(task.id)}
                    className="max-w-full truncate rounded-full border border-amber-600/60 bg-amber-950/60 px-2.5 py-1 text-xs text-amber-100 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    {task.title}
                    <span className="ml-1.5 font-mono text-[10px] text-amber-300">
                      {t(`status.${task.status}`)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </header>

        <div className="relative min-h-0 flex-1">
          <div
            ref={listRef}
            onScroll={handleScroll}
            role="log"
            aria-label={t('workshop.stream.logAria', { handle })}
            className="h-full overflow-y-auto p-3"
          >
            {loading && entries.length === 0 ? (
              <p className="px-1 py-2 text-sm text-stone-400">{t('workshop.stream.loading')}</p>
            ) : loadError && entries.length === 0 ? (
              <p className="px-1 py-2 text-sm text-rose-300">{t('workshop.stream.loadError')}</p>
            ) : entries.length === 0 ? (
              <p className="px-1 py-2 text-sm text-stone-400">{t('workshop.stream.empty')}</p>
            ) : (
              <ol className="space-y-2">
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => openTask(entry.taskId)}
                      aria-label={t('workshop.stream.openTaskAria', {
                        title: entry.taskTitle ?? taskTitleById.get(entry.taskId) ?? entry.taskId,
                      })}
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3.5 py-2.5 text-left transition hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400"
                    >
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-stone-400">
                        <span className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-amber-200">
                          {t(`activityKind.${entry.kind}`)}
                        </span>
                        {entry.toStatus && (
                          <span className="font-mono">{t(`status.${entry.toStatus}`)}</span>
                        )}
                        <time dateTime={entry.createdAt}>{formatTime(entry.createdAt)}</time>
                      </span>
                      <span className="mt-1 block break-words text-sm text-stone-100">
                        {entry.message}
                      </span>
                      {(entry.taskTitle ?? taskTitleById.get(entry.taskId)) &&
                        entry.message !== (entry.taskTitle ?? taskTitleById.get(entry.taskId)) && (
                          <span className="mt-0.5 block truncate text-xs text-stone-500">
                            {entry.taskTitle ?? taskTitleById.get(entry.taskId)}
                          </span>
                        )}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
          {!pinned && entries.length > 0 && (
            <button
              type="button"
              onClick={jumpToLatest}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-amber-500 bg-amber-950/95 px-3 py-1.5 text-xs font-medium text-amber-100 shadow-lg hover:bg-amber-900 focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              {t('workshop.stream.jumpToLatest')}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}

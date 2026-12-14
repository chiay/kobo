import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, X } from 'lucide-react';
import type {
  ArtisanActivityFeedResponse,
  Task,
  TaskActivity,
  WorkshopEventEnvelope,
} from '@kobo/shared';
import { useWorkshop } from '../workspace/WorkshopContext';
import { ArtisanPortrait } from './ArtisanPortrait';
import { useFocusTrap } from './useFocusTrap';

/**
 * Artisan Stream drawer (Living Workshop, ADR 0020): one Artisan's activity
 * feed, loaded from GET /api/artisans/:handle/activities, then kept live.
 *
 * Live entries are NEVER synthesized from an envelope: most SSE payloads
 * carry only `{ task }`, and inferring the actor from the assignee
 * misattributes Foreman/system actions (assign, archive, lease expiry…)
 * to the Artisan. Instead, envelopes carrying a real `payload.activity`
 * for this Artisan are appended directly, and every other `task.*` event
 * triggers a debounced refetch of the feed, whose server-side attribution
 * is authoritative (and which also catches created/release/lease-expiry
 * activities the old synthesis missed). A periodic resync, a refetch on
 * stream reconnect, and a refetch on window focus close any remaining
 * gaps (there is no Last-Event-ID replay). Fetch failures never discard
 * existing or buffered real entries; the next event/reconnect retries.
 *
 * Deduplication is by real activity id only — rapid claim→complete pairs
 * with distinct ids are both kept — and the list is capped to the latest
 * entries so a long-lived drawer cannot grow unbounded.
 */

export const ARTISAN_STREAM_ENTRY_CAP = 200;
/** Debounce window coalescing bursts of task.* events into one refetch. */
export const ARTISAN_STREAM_REFETCH_DEBOUNCE_MS = 400;
/** Periodic resync while the drawer is open. */
export const ARTISAN_STREAM_RESYNC_MS = 15_000;

export interface StreamEntry extends TaskActivity {
  taskTitle?: string;
}

/**
 * The real activity an envelope carries for this Artisan, or null when the
 * envelope has no activity payload or it belongs to someone else. This is
 * the only envelope shape appended directly; nothing is synthesized.
 */
export function realStreamEntryFromEnvelope(
  envelope: WorkshopEventEnvelope,
  handle: string,
  artisanId: string | undefined,
): StreamEntry | null {
  const payload = envelope.payload as { task?: Task; activity?: TaskActivity };
  const activity = payload.activity;
  if (!activity) return null;
  if (activity.actorId !== handle && activity.actorId !== artisanId) return null;
  return { ...activity, taskTitle: payload.task?.title };
}

/**
 * Whether an envelope should schedule a feed refetch: any `task.*` event
 * that did not already deliver this Artisan's real activity (including one
 * carrying another actor's activity, whose knock-on activity for this
 * Artisan — e.g. a lease expiry — only the server can attribute).
 */
export function shouldRefetchStreamForEnvelope(
  envelope: WorkshopEventEnvelope,
  handle: string,
  artisanId: string | undefined,
): boolean {
  if (!envelope.type.startsWith('task.')) return false;
  return realStreamEntryFromEnvelope(envelope, handle, artisanId) === null;
}

/**
 * Merge incoming real activities into the entry list: dedupe by activity
 * id only (Set lookup), chronological order, capped to the latest `cap`
 * entries. Existing entries win on id collision so task-title enrichment
 * from a live envelope survives a refetch. Pure; unit-tested directly.
 */
export function mergeStreamEntries(
  existing: StreamEntry[],
  incoming: StreamEntry[],
  cap: number = ARTISAN_STREAM_ENTRY_CAP,
): StreamEntry[] {
  const seen = new Set(existing.map((entry) => entry.id));
  const merged = [...existing];
  for (const entry of incoming) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  // Stable sort: same-instant entries keep insertion (server) order.
  merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return merged.length > cap ? merged.slice(merged.length - cap) : merged;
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
  // Prefer the live roster record (presence/capabilities stay current);
  // the fetched feed is the fallback for Artisans outside the roster.
  const artisan = fallbackArtisan ?? feed?.artisan ?? null;
  const streamStatus = state.streamStatus;
  // Set by the load/subscribe effect so the reconnect effect below can
  // trigger a resync without rerunning that effect.
  const scheduleRefetchRef = useRef<(() => void) | null>(null);
  const prevStreamStatusRef = useRef(streamStatus);

  // Resync after a stream reconnect: events missed while disconnected
  // (no Last-Event-ID replay) are recovered from the feed.
  useEffect(() => {
    const prev = prevStreamStatusRef.current;
    prevStreamStatusRef.current = streamStatus;
    if (handle && prev === 'reconnecting' && streamStatus === 'connected') {
      scheduleRefetchRef.current?.();
    }
  }, [handle, streamStatus]);

  useEffect(() => {
    if (!handle) return;
    let cancelled = false;
    let hasLoadedOnce = false;
    let artisanId: string | undefined = fallbackArtisan?.id;
    let fetchInFlight = false;
    let refetchQueued = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    // Envelopes carrying a real activity that could not be matched yet
    // (actor may be this Artisan's id, known only after the first fetch).
    // Retained across fetch failures so buffered entries are never lost.
    const buffered: WorkshopEventEnvelope[] = [];
    setFeed(null);
    setEntries([]);
    setLoading(true);
    setLoadError(false);
    setPinned(true);
    pinnedRef.current = true;

    const fetchAndMerge = async (): Promise<void> => {
      if (fetchInFlight) {
        refetchQueued = true;
        return;
      }
      fetchInFlight = true;
      try {
        const fetched = await actionsRef.current.fetchArtisanActivities(handle);
        if (cancelled) return;
        if (!fetched) {
          // Keep existing/buffered real entries; next event retries.
          setLoadError(true);
          return;
        }
        hasLoadedOnce = true;
        artisanId = fetched.artisan.id;
        setFeed(fetched);
        setLoadError(false);
        const bufferedEntries = buffered.flatMap((envelope) => {
          const entry = realStreamEntryFromEnvelope(envelope, handle, artisanId);
          return entry ? [entry] : [];
        });
        buffered.length = 0;
        const incoming: StreamEntry[] = [...fetched.activities].reverse();
        setEntries((prev) => mergeStreamEntries(prev, [...incoming, ...bufferedEntries]));
      } catch {
        if (!cancelled) setLoadError(true);
      } finally {
        fetchInFlight = false;
        if (!cancelled) {
          setLoading(false);
          if (refetchQueued) {
            refetchQueued = false;
            scheduleRefetch();
          }
        }
      }
    };

    const scheduleRefetch = () => {
      if (cancelled) return;
      if (fetchInFlight) {
        refetchQueued = true;
        return;
      }
      if (debounceTimer !== null) return;
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void fetchAndMerge();
      }, ARTISAN_STREAM_REFETCH_DEBOUNCE_MS);
    };
    scheduleRefetchRef.current = scheduleRefetch;

    // Subscribe before fetching so no live event is lost in the gap.
    const unsubscribe = actionsRef.current.subscribeWorkshopEvents((envelope) => {
      const entry = realStreamEntryFromEnvelope(envelope, handle, artisanId);
      if (entry) {
        setEntries((prev) => mergeStreamEntries(prev, [entry]));
        return;
      }
      if (!shouldRefetchStreamForEnvelope(envelope, handle, artisanId)) return;
      const payload = envelope.payload as { activity?: TaskActivity };
      if (!hasLoadedOnce && payload.activity) {
        buffered.push(envelope);
        if (buffered.length > ARTISAN_STREAM_ENTRY_CAP) buffered.shift();
      }
      scheduleRefetch();
    });

    void fetchAndMerge();

    // Periodic resync while open, plus catch-up on focus/visibility —
    // together with reconnect refetch these bound how stale the feed
    // can get when SSE delivery has gaps.
    const resyncTimer = setInterval(() => {
      if (!document.hidden) void fetchAndMerge();
    }, ARTISAN_STREAM_RESYNC_MS);
    const onFocus = () => scheduleRefetch();
    const onVisibility = () => {
      if (!document.hidden) scheduleRefetch();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      unsubscribe();
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      clearInterval(resyncTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      if (scheduleRefetchRef.current === scheduleRefetch) {
        scheduleRefetchRef.current = null;
      }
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

  const activeTasks = useMemo(
    () =>
      !handle
        ? []
        : (feed?.activeTasks ??
          state.tasks
            .filter(
              (task) =>
                task.assigneeId === handle &&
                (task.status === 'in_progress' || task.status === 'awaiting_review'),
            )
            .map((task) => ({ id: task.id, title: task.title, status: task.status }))),
    [feed?.activeTasks, state.tasks, handle],
  );

  const taskTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const task of state.tasks) map.set(task.id, task.title);
    for (const task of feed?.activeTasks ?? []) map.set(task.id, task.title);
    return map;
  }, [state.tasks, feed?.activeTasks]);

  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [i18n.resolvedLanguage],
  );

  if (!handle) return null;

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

  const formatTime = (iso: string) => timeFormatter.format(new Date(iso));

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
                  {streamStatus === 'connected' ? (
                    <span className="rounded-full border border-emerald-600/70 bg-emerald-950/70 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                      {t('workshop.stream.liveBadge')}
                    </span>
                  ) : (
                    <span className="animate-pulse rounded-full border border-amber-600/70 bg-amber-950/70 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                      {t('workshop.stream.reconnectingBadge')}
                    </span>
                  )}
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
                  <li
                    key={entry.id}
                    className="[content-visibility:auto] [contain-intrinsic-size:auto_76px]"
                  >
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

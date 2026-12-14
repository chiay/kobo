import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeliverableKind, PendingReviewItem, Task } from '@kobo/shared';
import { Lamp, X } from 'lucide-react';
import { useWorkshop } from '../workspace/WorkshopContext';
import { useFocusTrap } from './useFocusTrap';

function derivePendingItems(tasks: Task[]): PendingReviewItem[] {
  return tasks
    .filter((task) => task.status === 'awaiting_review' && !task.archivedAt)
    .map((task) => {
      const rounds = task.reviewRounds ?? [];
      let latestRound = rounds.length ? rounds[rounds.length - 1] : null;
      for (let i = rounds.length - 1; i >= 0; i--) {
        if (rounds[i].status === 'pending') {
          latestRound = rounds[i];
          break;
        }
      }
      return {
        task: {
          id: task.id,
          projectId: task.projectId,
          parentTaskId: task.parentTaskId,
          title: task.title,
          status: task.status,
          priority: task.priority,
          tags: task.tags,
          requiredCapabilities: task.requiredCapabilities,
          preferredCapabilities: task.preferredCapabilities,
          routingMode: task.routingMode,
          blockedBy: task.blockedBy,
          requireReview: task.requireReview,
          assigneeId: task.assigneeId,
          budgetUsd: task.budgetUsd,
          totalCostUsd: task.usageTotals?.totalCostUsd ?? 0,
          unroutableNotifiedAt: task.unroutableNotifiedAt,
          revisionCount: task.revisionCount ?? 0,
          archivedAt: task.archivedAt,
          updatedAt: task.updatedAt,
        },
        latestRound,
        waitingSince: latestRound?.submittedAt ?? task.updatedAt,
        deliverableCount:
          latestRound?.deliverables?.length ?? task.result?.deliverables?.length ?? 0,
      } satisfies PendingReviewItem;
    })
    .sort((a, b) => a.waitingSince.localeCompare(b.waitingSince));
}

export function ReviewQueueDrawer() {
  const { t } = useTranslation();
  const {
    state: { reviewQueueOpen, tasks, activeProjectId, awaitingReviewCount },
    actions: { closeReviewQueue, openTask, fetchPendingReviews },
  } = useWorkshop();
  const [items, setItems] = useState<PendingReviewItem[] | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchPendingReviewsRef = useRef(fetchPendingReviews);
  fetchPendingReviewsRef.current = fetchPendingReviews;

  const derived = useMemo(
    () => (reviewQueueOpen ? derivePendingItems(tasks) : []),
    [reviewQueueOpen, tasks],
  );
  const asideRef = useRef<HTMLElement>(null);
  const close = useCallback(() => closeReviewQueue(), [closeReviewQueue]);
  useFocusTrap(asideRef, reviewQueueOpen, close);
  // Composition signature: refetch when the awaiting set changes while
  // open (SSE-driven), not only when the count changes.
  const derivedSignature = derived.map((i) => i.task.id).join(',');

  useEffect(() => {
    if (!reviewQueueOpen) return;
    let cancelled = false;
    setLoading(true);
    fetchPendingReviewsRef
      .current()
      .then((fetched) => {
        if (!cancelled) setItems(fetched);
      })
      .catch(() => {
        if (!cancelled) setItems(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Refetch when the queue composition changes while the drawer is open.
  }, [reviewQueueOpen, activeProjectId, awaitingReviewCount, derivedSignature]);

  // Keep an open drawer fresh: periodic + on-focus refetch.
  useEffect(() => {
    if (!reviewQueueOpen) return;
    let cancelled = false;
    const refresh = () => {
      fetchPendingReviewsRef
        .current()
        .then((fetched) => {
          if (!cancelled) setItems(fetched);
        })
        .catch(() => {});
    };
    const timer = setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [reviewQueueOpen, activeProjectId]);

  if (!reviewQueueOpen) return null;

  const visibleItems = items ?? derived;

  const formatWaiting = (waitingSince: string): string => {
    const elapsedMs = Math.max(0, Date.now() - new Date(waitingSince).getTime());
    const minutes = Math.floor(elapsedMs / 60_000);
    let duration: string;
    if (minutes < 1) duration = t('review.queue.duration.justNow');
    else if (minutes < 60)
      duration = t(
        minutes === 1 ? 'review.queue.duration.minute' : 'review.queue.duration.minutes',
        {
          count: minutes,
        },
      );
    else if (minutes < 60 * 24) {
      const hours = Math.floor(minutes / 60);
      duration = t(hours === 1 ? 'review.queue.duration.hour' : 'review.queue.duration.hours', {
        count: hours,
      });
    } else {
      const days = Math.floor(minutes / (60 * 24));
      duration = t(days === 1 ? 'review.queue.duration.day' : 'review.queue.duration.days', {
        count: days,
      });
    }
    return t('review.queue.waitingFor', { duration });
  };

  const deliverableSummary = (item: PendingReviewItem): string => {
    const deliverables = item.latestRound?.deliverables ?? [];
    if (deliverables.length === 0) {
      return item.deliverableCount > 0
        ? t('review.queue.deliverablesCount', { count: item.deliverableCount })
        : t('review.queue.noDeliverables');
    }
    const counts = new Map<DeliverableKind, number>();
    for (const d of deliverables) counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
    return [...counts.entries()]
      .map(
        ([kind, count]) =>
          `${count} ${t(`review.deliverables.${count === 1 ? 'kinds' : 'kindsPlural'}.${kind}`)}`,
      )
      .join(' · ');
  };

  return (
    <div className="fixed inset-0 z-[60]">
      <button
        type="button"
        aria-label={t('modal.closeTitle', { title: t('review.queue.title') })}
        onClick={closeReviewQueue}
        className="absolute inset-0 h-full w-full cursor-default bg-stone-950/70"
      />
      <aside
        ref={asideRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('review.queue.title')}
        className="absolute right-0 top-0 flex h-full w-[min(92dvw,420px)] flex-col border-l border-amber-800/60 bg-stone-900 shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-stone-800 px-4 py-3.5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-amber-100">
            <Lamp className="h-4 w-4 text-amber-400" aria-hidden="true" />
            {t('review.queue.title')}
            <span className="rounded-full border border-amber-600/70 bg-amber-950/70 px-2 py-0.5 font-mono text-xs text-amber-300">
              {visibleItems.length}
            </span>
          </h2>
          <button
            type="button"
            aria-label={t('modal.closeTitle', { title: t('review.queue.title') })}
            onClick={closeReviewQueue}
            className="rounded-md p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {loading && visibleItems.length === 0 ? (
            <p className="px-1 py-2 text-sm text-stone-400">{t('review.queue.loading')}</p>
          ) : visibleItems.length === 0 ? (
            <p className="px-1 py-2 text-sm text-stone-400">{t('review.queue.empty')}</p>
          ) : (
            <ul className="space-y-2">
              {visibleItems.map((item) => {
                const submitter = item.latestRound?.submittedBy ?? item.task.assigneeId;
                return (
                  <li key={item.task.id}>
                    <button
                      type="button"
                      onClick={() => {
                        closeReviewQueue();
                        void openTask(item.task.id, 'review');
                      }}
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3.5 py-3 text-left transition hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400"
                    >
                      <span className="block truncate text-sm font-medium text-stone-100">
                        {item.task.title}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-400">
                        {submitter ? (
                          <span className="rounded-full border border-stone-700 bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-amber-200">
                            @{submitter}
                          </span>
                        ) : null}
                        <span>{formatWaiting(item.waitingSince)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{deliverableSummary(item)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}

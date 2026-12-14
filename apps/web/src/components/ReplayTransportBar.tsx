import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, History, Pause, Play, X } from 'lucide-react';
import { replayTickKind } from '../workshop/replay';
import { REPLAY_SPEEDS, type ReplaySpeed } from '../workshop/useWorkshopReplay';
import { useWorkshop } from '../workspace/WorkshopContext';

const TICK_CLASSES = {
  completed: 'bg-emerald-400',
  awaiting_review: 'bg-amber-400',
  failed: 'bg-rose-400',
} as const;

/**
 * Time-Lapse Replay transport (Living Workshop, ADR 0020): play/pause,
 * prev/next event, speed, scrubber with outcome ticks, buffered-live count,
 * and exit. Rendered under the stage on `/` and `/atelier` while replay is
 * active; all controls are native buttons/range for keyboard access.
 */
export function ReplayTransportBar() {
  const { t, i18n } = useTranslation();
  const { state } = useWorkshop();
  const replay = state.replay;
  const { timeline, cursorMs, startMs, endMs, snapshot } = replay;

  const ticks = useMemo(() => {
    if (!timeline || startMs === null || endMs === null || endMs <= startMs) return [];
    return timeline.events.flatMap((event, index) => {
      const kind = replayTickKind(event);
      if (!kind) return [];
      const atMs = Date.parse(event.timestamp);
      return [
        {
          key: `${event.id}-${index}`,
          kind,
          leftPct: Math.min(100, Math.max(0, ((atMs - startMs) / (endMs - startMs)) * 100)),
        },
      ];
    });
  }, [timeline, startMs, endMs]);

  const locale = i18n.resolvedLanguage || 'en';
  const cursorFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    [locale],
  );
  const rangeDateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [locale],
  );

  if (!replay.active) return null;

  const hasEvents = Boolean(timeline && timeline.events.length > 0);
  const activeIndex = snapshot?.activeEventIndex ?? -1;
  const activeEvent = timeline && activeIndex >= 0 ? timeline.events[activeIndex] : null;
  const formattedCursor = hasEvents ? cursorFormatter.format(new Date(cursorMs)) : '';
  const formatRangeDate = (iso: string | null) =>
    iso ? rangeDateFormatter.format(new Date(iso)) : '—';

  return (
    <div
      role="group"
      aria-label={t('workshop.replay.transportAria')}
      className="border-t border-amber-800/60 bg-stone-950/95 px-3 py-2.5 sm:px-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/70 bg-amber-950/80 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-200">
          <History className="h-3 w-3" aria-hidden="true" />
          {t('workshop.replay.badge')}
        </span>

        <button
          type="button"
          onClick={replay.togglePlay}
          disabled={!hasEvents}
          aria-label={replay.playing ? t('workshop.replay.pause') : t('workshop.replay.play')}
          className="inline-flex items-center justify-center rounded-lg border border-amber-600/70 bg-amber-950/60 p-1.5 text-amber-100 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40"
        >
          {replay.playing ? (
            <Pause className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={() => replay.stepEvent(-1)}
          disabled={!hasEvents}
          aria-label={t('workshop.replay.prevEvent')}
          className="inline-flex items-center justify-center rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => replay.stepEvent(1)}
          disabled={!hasEvents}
          aria-label={t('workshop.replay.nextEvent')}
          className="inline-flex items-center justify-center rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>

        <label className="flex items-center gap-1.5 text-xs text-stone-300">
          <span>{t('workshop.replay.speed')}</span>
          <select
            value={replay.speed}
            onChange={(e) => replay.setSpeed(Number(e.target.value) as ReplaySpeed)}
            aria-label={t('workshop.replay.speedAria')}
            className="rounded-md border border-stone-700 bg-stone-900 px-1.5 py-1 text-xs text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            {REPLAY_SPEEDS.map((speed) => (
              <option key={speed} value={speed}>
                {speed}x
              </option>
            ))}
          </select>
        </label>

        <span className="font-mono text-[11px] text-stone-400" aria-live="off">
          {hasEvents
            ? t('workshop.replay.eventCounter', {
                current: activeIndex + 1,
                total: timeline!.events.length,
              })
            : t('workshop.replay.emptyTimeline')}
        </span>
        {hasEvents && (
          <time dateTime={new Date(cursorMs).toISOString()} className="text-[11px] text-stone-400">
            {formattedCursor}
          </time>
        )}
        {replay.bufferedLiveCount > 0 && (
          <span className="rounded-full border border-stone-700 bg-stone-900 px-2 py-0.5 text-[11px] text-stone-300">
            {t('workshop.replay.bufferedLive', { count: replay.bufferedLiveCount })}
          </span>
        )}
        {timeline?.eventsTruncated && (
          <span className="rounded-full border border-amber-700/70 bg-amber-950/60 px-2 py-0.5 text-[11px] text-amber-200">
            {t('workshop.replay.truncatedRange', {
              shown: timeline.events.length,
              total: timeline.eventsTotal ?? timeline.events.length,
              start: formatRangeDate(timeline.rangeStart),
              end: formatRangeDate(timeline.rangeEnd),
            })}
          </span>
        )}

        <button
          type="button"
          onClick={replay.exit}
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-700/70 bg-rose-950/50 px-2.5 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-900/50 focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          {t('workshop.replay.exit')}
        </button>
      </div>

      {hasEvents && startMs !== null && endMs !== null && (
        <div className="relative mt-2">
          <input
            type="range"
            min={startMs}
            max={Math.max(endMs, startMs + 1)}
            step={Math.max(1, Math.round((endMs - startMs) / 1000))}
            value={Math.min(Math.max(cursorMs, startMs), endMs)}
            onChange={(e) => replay.seek(Number(e.target.value))}
            aria-label={t('workshop.replay.scrubberAria')}
            aria-valuetext={formattedCursor}
            className="w-full accent-amber-400"
          />
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-0">
            {ticks.map((tick) => (
              <span
                key={tick.key}
                className={`absolute h-2.5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-sm ${TICK_CLASSES[tick.kind]}`}
                style={{ left: `${tick.leftPct}%` }}
              />
            ))}
          </div>
        </div>
      )}

      {activeEvent && (
        <p
          className="mt-1.5 truncate text-xs text-stone-300"
          aria-live={replay.playing && replay.speed > 2 ? 'off' : 'polite'}
        >
          <span className="font-mono text-amber-200">@{activeEvent.actorId}</span>{' '}
          {activeEvent.message}
          <span className="text-stone-500"> — {activeEvent.taskTitle}</span>
        </p>
      )}
    </div>
  );
}

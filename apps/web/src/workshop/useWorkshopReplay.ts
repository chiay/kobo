import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectTimelineResponse, TimelineEvent } from '@kobo/shared';
import {
  advanceReplayCursor,
  reconstructStageAt,
  replayEventIndexAt,
  type ReplayStageSnapshot,
} from './replay';

export type ReplaySpeed = 1 | 2 | 5 | 10;
export const REPLAY_SPEEDS: ReplaySpeed[] = [1, 2, 5, 10];

export interface WorkshopReplay {
  active: boolean;
  loading: boolean;
  error: string | null;
  timeline: ProjectTimelineResponse | null;
  cursorMs: number;
  startMs: number | null;
  endMs: number | null;
  playing: boolean;
  speed: ReplaySpeed;
  snapshot: ReplayStageSnapshot | null;
  /** Live SSE envelopes received (and applied to the hidden live store) during replay. */
  bufferedLiveCount: number;
  enter: () => Promise<void>;
  exit: () => void;
  togglePlay: () => void;
  setSpeed: (speed: ReplaySpeed) => void;
  seek: (cursorMs: number) => void;
  stepEvent: (direction: -1 | 1) => void;
  noteLiveEvent: () => void;
}

interface UseWorkshopReplayOptions {
  fetchTimeline: () => Promise<ProjectTimelineResponse | null>;
  /** Fired for Timeline events crossed while playing (soundscape). */
  onCrossEvent?: (event: TimelineEvent, speed: ReplaySpeed) => void;
}

/**
 * Time-Lapse Replay state (ADR 0020). Entering fetches the Project Timeline
 * and switches the stage data source to `reconstructStageAt`; the live SSE
 * subscription is never unmounted and keeps applying to the live store
 * behind the replay projection, so exiting instantly reveals live state
 * including everything that arrived during replay. Replay reconstruction
 * itself never writes into the live store.
 */
export function useWorkshopReplay({
  fetchTimeline,
  onCrossEvent,
}: UseWorkshopReplayOptions): WorkshopReplay {
  const [active, setActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<ProjectTimelineResponse | null>(null);
  const [cursorMs, setCursorMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeedState] = useState<ReplaySpeed>(5);
  const [bufferedLiveCount, setBufferedLiveCount] = useState(0);

  const fetchRef = useRef(fetchTimeline);
  fetchRef.current = fetchTimeline;
  const onCrossRef = useRef(onCrossEvent);
  onCrossRef.current = onCrossEvent;
  const enterTokenRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  const cursorRef = useRef(cursorMs);
  cursorRef.current = cursorMs;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  const startMs = timeline?.rangeStart ? Date.parse(timeline.rangeStart) : null;
  const endMs = timeline?.rangeEnd ? Date.parse(timeline.rangeEnd) : null;

  const enter = useCallback(async () => {
    const token = ++enterTokenRef.current;
    setLoading(true);
    setError(null);
    try {
      const fetched = await fetchRef.current();
      if (enterTokenRef.current !== token) return;
      if (!fetched) {
        setError('unavailable');
        return;
      }
      setTimeline(fetched);
      setBufferedLiveCount(0);
      const start = fetched.rangeStart ? Date.parse(fetched.rangeStart) : 0;
      setCursorMs(start);
      cursorRef.current = start;
      setActive(true);
      setPlaying(fetched.events.length > 1);
    } catch (err) {
      if (enterTokenRef.current !== token) return;
      setError(err instanceof Error ? err.message : 'unavailable');
    } finally {
      if (enterTokenRef.current === token) setLoading(false);
    }
  }, []);

  const exit = useCallback(() => {
    enterTokenRef.current += 1;
    setActive(false);
    setPlaying(false);
    setLoading(false);
    setError(null);
    setTimeline(null);
    setBufferedLiveCount(0);
  }, []);

  const seek = useCallback((nextMs: number) => {
    const tl = timelineRef.current;
    if (!tl) return;
    const start = tl.rangeStart ? Date.parse(tl.rangeStart) : nextMs;
    const end = tl.rangeEnd ? Date.parse(tl.rangeEnd) : nextMs;
    const clamped = Math.min(end, Math.max(start, nextMs));
    cursorRef.current = clamped;
    setCursorMs(clamped);
  }, []);

  const stepEvent = useCallback(
    (direction: -1 | 1) => {
      const tl = timelineRef.current;
      if (!tl || tl.events.length === 0) return;
      setPlaying(false);
      const idx = replayEventIndexAt(tl, cursorRef.current);
      const targetIdx =
        direction === 1 ? Math.min(tl.events.length - 1, idx + 1) : Math.max(0, idx - 1);
      // Stepping back from between events lands on the previous event itself.
      const atEvent = idx >= 0 && Date.parse(tl.events[idx].timestamp) === cursorRef.current;
      const resolvedIdx = direction === -1 && !atEvent && idx >= 0 ? idx : targetIdx;
      seek(Date.parse(tl.events[resolvedIdx].timestamp));
    },
    [seek],
  );

  const togglePlay = useCallback(() => {
    const tl = timelineRef.current;
    if (!tl || tl.events.length === 0) return;
    setPlaying((prev) => {
      if (!prev) {
        const end = tl.rangeEnd ? Date.parse(tl.rangeEnd) : null;
        if (end !== null && cursorRef.current >= end) {
          const start = tl.rangeStart ? Date.parse(tl.rangeStart) : 0;
          cursorRef.current = start;
          setCursorMs(start);
        }
      }
      return !prev;
    });
  }, []);

  const setSpeed = useCallback((next: ReplaySpeed) => setSpeedState(next), []);

  const noteLiveEvent = useCallback(() => {
    if (activeRef.current) setBufferedLiveCount((n) => n + 1);
  }, []);

  // Playback loop: rAF advancing the cursor with idle-gap compression.
  useEffect(() => {
    if (!active || !playing || !timeline || timeline.events.length === 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    const end = timeline.rangeEnd ? Date.parse(timeline.rangeEnd) : null;
    const tick = (nowTs: number) => {
      const elapsed = Math.min(250, Math.max(0, nowTs - lastTs));
      lastTs = nowTs;
      const prevCursor = cursorRef.current;
      const prevIndex = replayEventIndexAt(timeline, prevCursor);
      let next = advanceReplayCursor(timeline, prevCursor, elapsed, speedRef.current);
      let finished = false;
      if (end !== null && next >= end) {
        next = end;
        finished = true;
      }
      cursorRef.current = next;
      setCursorMs(next);
      const nextIndex = replayEventIndexAt(timeline, next);
      if (nextIndex > prevIndex && onCrossRef.current) {
        // Cap burst notifications; the soundscape throttles further.
        for (let i = Math.max(prevIndex + 1, nextIndex - 2); i <= nextIndex; i++) {
          onCrossRef.current(timeline.events[i], speedRef.current);
        }
      }
      if (finished) {
        setPlaying(false);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, playing, timeline]);

  // Memoized reconstruction: recompute only when the active event changes or
  // the cursor crosses a 250ms bucket (bubble TTL expiry), not every frame.
  const activeEventIndex = timeline ? replayEventIndexAt(timeline, cursorMs) : -1;
  const cursorBucket = Math.floor(cursorMs / 250);
  const snapshot = useMemo<ReplayStageSnapshot | null>(() => {
    if (!active || !timeline) return null;
    const activeEventMs =
      activeEventIndex >= 0 ? Date.parse(timeline.events[activeEventIndex].timestamp) : 0;
    return reconstructStageAt(timeline, Math.max(cursorBucket * 250, activeEventMs));
    // activeEventIndex is derived from cursorMs; bucket covers TTL changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, timeline, activeEventIndex, cursorBucket]);

  return {
    active,
    loading,
    error,
    timeline,
    cursorMs,
    startMs,
    endMs,
    playing,
    speed,
    snapshot,
    bufferedLiveCount,
    enter,
    exit,
    togglePlay,
    setSpeed,
    seek,
    stepEvent,
    noteLiveEvent,
  };
}

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ARTISAN_SCOPES,
  createEmptyUsageRollup,
  type Artisan,
  type Task,
} from '@kobo/shared';
import {
  projectWorkshopScene,
  type CelebrationRecord,
  type FailureRecord,
  type StatusBubbleRecord,
  type WorkshopSceneProjection,
} from '../workshop/sceneProjection';

export type DirectorBeat =
  'claim_scroll' | 'craft' | 'speech' | 'review' | 'complete' | 'fail' | 'rest';

export type PlaybackSpeed = 0.25 | 1 | 2;

const DEMO_CAST: Artisan[] = [
  {
    id: 'demo-blacksmith',
    handle: 'tetsu-smith',
    name: 'Tetsu Forge',
    capabilities: ['backend', 'rust'],
    scopes: [...DEFAULT_ARTISAN_SCOPES],
    allowedProjectIds: null,
    spriteConfig: {
      archetype: 'blacksmith',
      primaryColor: '#b45309',
      accentColor: '#fbbf24',
      skinTone: 'amber_tan',
      hairStyle: 'wild_spikes',
      hairColor: '#292524',
      accessory: 'smith_goggles',
    },
    presenceStatus: 'working',
    currentTaskId: 'demo-task-1',
    maxConcurrentTasks: 1,
    activeTaskIds: ['demo-task-1'],
    usageTotals: createEmptyUsageRollup(),
    hasApiKey: false,
    lastSeenAt: '2026-11-30T12:00:00.000Z',
    createdAt: '2026-11-30T12:00:00.000Z',
    updatedAt: '2026-11-30T12:00:00.000Z',
  },
  {
    id: 'demo-scribe',
    handle: 'fumi-scribe',
    name: 'Fumi Ink',
    capabilities: ['docs', 'review'],
    scopes: [...DEFAULT_ARTISAN_SCOPES],
    allowedProjectIds: null,
    spriteConfig: {
      archetype: 'scribe',
      primaryColor: '#1d4ed8',
      accentColor: '#93c5fd',
      skinTone: 'porcelain',
      hairStyle: 'topknot',
      hairColor: '#334155',
      accessory: 'round_spectacles',
    },
    presenceStatus: 'idle',
    currentTaskId: null,
    maxConcurrentTasks: 1,
    activeTaskIds: [],
    usageTotals: createEmptyUsageRollup(),
    hasApiKey: false,
    lastSeenAt: '2026-11-30T12:00:00.000Z',
    createdAt: '2026-11-30T12:00:00.000Z',
    updatedAt: '2026-11-30T12:00:00.000Z',
  },
  {
    id: 'demo-carpenter',
    handle: 'kiri-joiner',
    name: 'Kiri Cedar',
    capabilities: ['frontend', 'pixel-art'],
    scopes: [...DEFAULT_ARTISAN_SCOPES],
    allowedProjectIds: null,
    spriteConfig: {
      archetype: 'carpenter',
      primaryColor: '#15803d',
      accentColor: '#fde68a',
      skinTone: 'warm_ivory',
      hairStyle: 'short_crop',
      hairColor: '#573625',
      accessory: 'hachimaki',
    },
    presenceStatus: 'idle',
    currentTaskId: null,
    maxConcurrentTasks: 1,
    activeTaskIds: [],
    usageTotals: createEmptyUsageRollup(),
    hasApiKey: false,
    lastSeenAt: '2026-11-30T12:00:00.000Z',
    createdAt: '2026-11-30T12:00:00.000Z',
    updatedAt: '2026-11-30T12:00:00.000Z',
  },
  {
    id: 'demo-alchemist',
    handle: 'hoshi-alch',
    name: 'Hoshi Flask',
    capabilities: ['mcp', 'testing'],
    scopes: [...DEFAULT_ARTISAN_SCOPES],
    allowedProjectIds: null,
    spriteConfig: {
      archetype: 'alchemist',
      primaryColor: '#6d28d9',
      accentColor: '#38bdf8',
      skinTone: 'chestnut',
      hairStyle: 'braided',
      hairColor: '#6d28d9',
      accessory: 'kitsune_mask',
    },
    presenceStatus: 'idle',
    currentTaskId: null,
    maxConcurrentTasks: 1,
    activeTaskIds: [],
    usageTotals: createEmptyUsageRollup(),
    hasApiKey: false,
    lastSeenAt: '2026-11-30T12:00:00.000Z',
    createdAt: '2026-11-30T12:00:00.000Z',
    updatedAt: '2026-11-30T12:00:00.000Z',
  },
];

function makeDemoTask(
  id: string,
  title: string,
  status: Task['status'],
  assigneeId: string | null,
): Task {
  const now = '2026-11-30T12:00:00.000Z';
  return {
    id,
    projectId: 'director-rehearsal',
    parentTaskId: null,
    title,
    description: '',
    status,
    priority: 2,
    tags: ['director'],
    requiredCapabilities: [],

    preferredCapabilities: [],
    routingMode: 'strict' as const,
    budgetUsd: null,
    usageTotals: createEmptyUsageRollup(),
    unroutableNotifiedAt: null,
    blockedBy: [],
    scheduledAt: null,
    requireReview: status === 'awaiting_review',
    assigneeId,
    leaseDurationSeconds: 900,
    leaseExpiresAt: null,
    retryCount: 0,
    maxRetries: 3,
    result: null,
    failureReason: status === 'failed' ? 'Overheated forge' : null,
    reviewChecklist: [],
    reviewRounds: [],
    revisionCount: 0,
    preferredAssigneeId: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function useDirectorMode(
  liveArtisans: Artisan[],
  liveTasks: Task[],
  sampleSpeechMessage = 'Tempering blade edge at 820C!',
) {
  const [enabled, setEnabled] = useState(false);
  const [demoArtisans, setDemoArtisans] = useState<Artisan[]>([]);
  const [demoTasks, setDemoTasks] = useState<Task[]>([]);
  const [demoBubbles, setDemoBubbles] = useState<StatusBubbleRecord[]>([]);
  const [demoCelebrations, setDemoCelebrations] = useState<CelebrationRecord[]>([]);
  const [demoFailures, setDemoFailures] = useState<FailureRecord[]>([]);
  const [demoScrollPickupHandles, setDemoScrollPickupHandles] = useState<string[]>([]);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [paused, setPaused] = useState(false);
  const [frameIndex, setFrameIndex] = useState(0);
  const [loupeOpen, setLoupeOpen] = useState(false);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const liveArtisansRef = useRef(liveArtisans);
  liveArtisansRef.current = liveArtisans;
  const liveTasksRef = useRef(liveTasks);
  liveTasksRef.current = liveTasks;

  const toggleEnabled = useCallback(() => {
    const nextEnabled = !enabledRef.current;
    enabledRef.current = nextEnabled;
    setEnabled(nextEnabled);
    if (nextEnabled) {
      setDemoArtisans(liveArtisansRef.current);
      setDemoTasks(liveTasksRef.current);
      setDemoBubbles([]);
      setDemoCelebrations([]);
      setDemoFailures([]);
      setDemoScrollPickupHandles([]);
    } else {
      setPaused(false);
      setSpeed(1);
      setFrameIndex(0);
    }
  }, []);

  const spawnDemoCast = useCallback(() => {
    setDemoArtisans(DEMO_CAST);
    setDemoTasks([
      makeDemoTask('demo-ready-1', 'Carve cedar lantern frame', 'ready', null),
      makeDemoTask('demo-ready-2', 'Bind washi ledger', 'ready', null),
      makeDemoTask('demo-craft-1', 'Temper tamahagane blade', 'in_progress', 'tetsu-smith'),
      makeDemoTask('demo-done-1', 'Distill azure ink', 'completed', 'hoshi-alch'),
    ]);
    setDemoBubbles([]);
    setDemoCelebrations([]);
    setDemoFailures([]);
    setDemoScrollPickupHandles([]);
  }, []);

  const triggerBeat = useCallback(
    (beat: DirectorBeat, targetArtisanId: string | null) => {
      const cast = demoArtisans.length > 0 ? demoArtisans : DEMO_CAST;
      if (demoArtisans.length === 0) {
        setDemoArtisans(cast);
      }
      const target = cast.find((a) => a.id === targetArtisanId) ?? cast[0];
      if (!target) return;

      const farFuture = Date.now() + 60_000;
      const clearForHandle = <T extends { artisanHandle: string }>(arr: T[]) =>
        arr.filter((item) => item.artisanHandle !== target.handle);

      if (beat === 'speech') {
        setDemoBubbles((prev) => [
          ...clearForHandle(prev),
          {
            artisanHandle: target.handle,
            taskId: 'demo-speech',
            message: sampleSpeechMessage,
            expiresAtMs: farFuture,
          },
        ]);
        return;
      }

      setDemoCelebrations(clearForHandle);
      setDemoFailures(clearForHandle);
      setDemoScrollPickupHandles((prev) => prev.filter((h) => h !== target.handle));

      if (beat === 'claim_scroll') {
        setDemoTasks((prev) => [
          ...prev.filter((t) => t.assigneeId !== target.handle),
          makeDemoTask(`demo-scroll-${target.handle}`, 'Pluck commission scroll', 'ready', null),
        ]);
        setDemoScrollPickupHandles((prev) => [...prev, target.handle]);
      } else if (beat === 'craft') {
        setDemoTasks((prev) => [
          ...prev.filter((t) => t.assigneeId !== target.handle),
          makeDemoTask(
            `demo-craft-${target.handle}`,
            'Craft heirloom piece',
            'in_progress',
            target.handle,
          ),
        ]);
      } else if (beat === 'review') {
        setDemoTasks((prev) => [
          ...prev.filter((t) => t.assigneeId !== target.handle),
          makeDemoTask(
            `demo-review-${target.handle}`,
            'Inspect lacquer sheen',
            'awaiting_review',
            target.handle,
          ),
        ]);
      } else if (beat === 'complete') {
        setDemoTasks((prev) => [
          ...prev.filter((t) => t.assigneeId !== target.handle),
          makeDemoTask(
            `demo-done-${target.handle}`,
            'Finished workshop scroll',
            'completed',
            target.handle,
          ),
        ]);
        setDemoCelebrations((prev) => [
          ...clearForHandle(prev),
          { artisanHandle: target.handle, expiresAtMs: farFuture },
        ]);
      } else if (beat === 'fail') {
        setDemoTasks((prev) => [
          ...prev.filter((t) => t.assigneeId !== target.handle),
          makeDemoTask(
            `demo-fail-${target.handle}`,
            'Cracked crucible glaze',
            'failed',
            target.handle,
          ),
        ]);
        setDemoFailures((prev) => [
          ...clearForHandle(prev),
          {
            artisanHandle: target.handle,
            taskId: `demo-fail-${target.handle}`,
            expiresAtMs: farFuture,
          },
        ]);
      } else if (beat === 'rest') {
        setDemoTasks((prev) => prev.filter((t) => t.assigneeId !== target.handle));
      }
    },
    [demoArtisans, sampleSpeechMessage],
  );

  const stepFrame = useCallback((delta: -1 | 1) => {
    setPaused(true);
    setFrameIndex((prev) => (prev + delta + 4) % 4);
  }, []);

  const directorProjection: WorkshopSceneProjection | null = useMemo(() => {
    if (!enabled) return null;
    const base = projectWorkshopScene({
      tasks: demoTasks,
      artisans: demoArtisans,
      bubbles: demoBubbles,
      celebrations: demoCelebrations,
      failures: demoFailures,
    });
    if (demoScrollPickupHandles.length === 0) return base;
    const pickupSet = new Set(demoScrollPickupHandles);
    return {
      ...base,
      artisans: base.artisans.map((art) =>
        pickupSet.has(art.handle)
          ? {
              ...art,
              station: 'scroll_board',
              zone: 'scroll_board',
              animationState: 'walking',
              errandPhase: 'pluck_scroll',
              emoteIcon: '!',
            }
          : art,
      ),
    };
  }, [
    enabled,
    demoTasks,
    demoArtisans,
    demoBubbles,
    demoCelebrations,
    demoFailures,
    demoScrollPickupHandles,
  ]);

  return {
    enabled,
    speed,
    paused,
    frameIndex,
    loupeOpen,
    directorProjection,
    toggleEnabled,
    spawnDemoCast,
    triggerBeat,
    setSpeed,
    togglePaused: () => setPaused((p) => !p),
    stepFrame,
    toggleLoupe: () => setLoupeOpen((l) => !l),
  };
}

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  evaluateClearShelf,
  type Artisan,
  type Project,
  type ProjectTelemetrySummary,
  type Task,
  type TaskArchiveFilter,
  type TaskDetail,
  type TaskStatus,
  type WorkshopEventEnvelope,
  type WorkshopStation,
} from '@kobo/shared';
import {
  computeBackoffDelayMs,
  getWorkshopErrorMessage,
  type WorkshopCredentialKind,
  type WorkshopTransport,
} from '../api/transport';
import { projectWorkshopScene } from '../workshop/sceneProjection';
import { workshopEventTypeForTimelineEvent } from '../workshop/replay';
import { workshopSoundscape } from '../workshop/soundscape';
import { useWorkshopReplay } from '../workshop/useWorkshopReplay';
import {
  matchesTaskFilter,
  WorkshopContext,
  type ClearShelfNotice,
  type DescriptionRenderMode,
  type InspectorTab,
  type TasksPageView,
  type WorkshopActions,
  type WorkshopModalId,
  type WorkspaceView,
} from './WorkshopContext';
import {
  stampTasksArchivedAt,
  upsertArtisan,
  upsertTask,
  useWorkshopStream,
} from './useWorkshopStream';

function filterTaskList(list: Task[], searchText: string, statusFilter: TaskStatus | ''): Task[] {
  const query = searchText.trim().toLowerCase();
  return list.filter((task) => matchesTaskFilter(task, query, statusFilter));
}

const CREDENTIAL_STORAGE_KEY = 'kobo.credential';

/** Session-only dashboard credential (never localStorage/URL). */
function readStoredCredential(): { token: string; kind: WorkshopCredentialKind } | null {
  try {
    const raw = sessionStorage.getItem(CREDENTIAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; kind?: unknown };
    if (typeof parsed.token === 'string' && parsed.token.trim()) {
      return { token: parsed.token, kind: parsed.kind === 'viewer' ? 'viewer' : 'admin' };
    }
  } catch {
    // Storage unavailable (privacy mode) — open-mode dashboard still works.
  }
  return null;
}

const STATION_STATUS_FILTER: Record<WorkshopStation, TaskStatus> = {
  review_counter: 'awaiting_review',
  workbenches: 'in_progress',
  scroll_board: 'ready',
  completed_shelf: 'completed',
};

interface WorkshopProviderProps {
  transport: WorkshopTransport;
  initialView?: WorkspaceView;
  children: ReactNode;
}

export function WorkshopProvider({
  transport,
  initialView = 'split',
  children,
}: WorkshopProviderProps) {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [archiveScope, setArchiveScopeState] = useState<TaskArchiveFilter>('active');
  const [scopedTasks, setScopedTasks] = useState<Task[]>([]);
  const [tasksPageView, setTasksPageView] = useState<TasksPageView>('tree');
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [viewMode, setViewMode] = useState<WorkspaceView>(initialView);
  const [descriptionRenderMode, setDescriptionRenderMode] =
    useState<DescriptionRenderMode>('markdown');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | ''>('');
  const [searchText, setSearchText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [credentialKind, setCredentialKind] = useState<WorkshopCredentialKind | null>(null);
  const credentialKindRef = useRef(credentialKind);
  credentialKindRef.current = credentialKind;
  const credentialAppliedRef = useRef(false);
  const [selectedTask, setSelectedTask] = useState<TaskDetail | null>(null);
  const [activeModal, setActiveModal] = useState<WorkshopModalId | null>(null);
  const [isClearingShelf, setIsClearingShelf] = useState(false);
  const [clearShelfNotice, setClearShelfNotice] = useState<ClearShelfNotice | null>(null);
  const [telemetry, setTelemetry] = useState<ProjectTelemetrySummary | null>(null);
  const [reviewQueueOpen, setReviewQueueOpen] = useState(false);
  const [artisanStreamHandle, setArtisanStreamHandle] = useState<string | null>(null);
  const eventListenersRef = useRef(new Set<(envelope: WorkshopEventEnvelope) => void>());
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('details');
  const activeModalRef = useRef<WorkshopModalId | null>(null);
  const telemetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isBootRetrying, setIsBootRetrying] = useState(false);
  const [hasInitialBootSucceeded, setHasInitialBootSucceeded] = useState(false);
  const tRef = useRef(t);
  tRef.current = t;
  const unmountedRef = useRef(false);
  const workspaceLoadIdRef = useRef(0);
  const workspaceRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspaceRetryAttemptRef = useRef(0);
  const pendingWorkspaceRetryRef = useRef<{
    projectId?: string;
    refreshSelectedTask?: boolean;
  } | null>(null);
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const archiveScopeRef = useRef(archiveScope);
  archiveScopeRef.current = archiveScope;
  const scopeRequestIdRef = useRef(0);
  const loadedScopeKeyRef = useRef('');
  const selectedTaskRef = useRef(selectedTask);
  selectedTaskRef.current = selectedTask;
  const artisansRef = useRef(artisans);
  artisansRef.current = artisans;

  const clearWorkspaceRetry = useCallback(() => {
    if (workspaceRetryTimerRef.current !== null) {
      clearTimeout(workspaceRetryTimerRef.current);
      workspaceRetryTimerRef.current = null;
    }
    pendingWorkspaceRetryRef.current = null;
    workspaceRetryAttemptRef.current = 0;
    setIsBootRetrying(false);
  }, []);

  const loadScopedTasks = useCallback(
    async (projectId: string, scope: TaskArchiveFilter) => {
      if (scope === 'active') return;
      const reqId = ++scopeRequestIdRef.current;
      const scopeKey = projectId ? `${projectId}:${scope}` : '';
      if (scopeKey) {
        loadedScopeKeyRef.current = scopeKey;
      }
      try {
        const scopedList = await transport.listTasks(
          projectId ? { projectId, archived: scope } : { archived: scope },
        );
        if (scopeRequestIdRef.current === reqId && archiveScopeRef.current === scope) {
          setScopedTasks(scopedList);
        }
      } catch (err) {
        if (scopeRequestIdRef.current === reqId) {
          if (loadedScopeKeyRef.current === scopeKey) {
            loadedScopeKeyRef.current = '';
          }
          setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.loadWorkshop')));
        }
      }
    },
    [transport],
  );

  const loadWorkspace = useCallback(
    async (
      projectId?: string,
      options?: { refreshSelectedTask?: boolean; retryOnFailure?: boolean },
    ): Promise<boolean> => {
      const reqId = ++workspaceLoadIdRef.current;
      if (workspaceRetryTimerRef.current !== null) {
        clearTimeout(workspaceRetryTimerRef.current);
        workspaceRetryTimerRef.current = null;
      }
      pendingWorkspaceRetryRef.current = null;

      const initialScope = archiveScopeRef.current;
      const initialProjectId = projectId || activeProjectIdRef.current;
      let scopeKey =
        initialScope !== 'active' && initialProjectId ? `${initialProjectId}:${initialScope}` : '';
      if (scopeKey) {
        loadedScopeKeyRef.current = scopeKey;
      }
      try {
        const projList = await transport.listProjects();
        if (unmountedRef.current || workspaceLoadIdRef.current !== reqId) return true;
        setProjects(projList);
        const currentProjectId = activeProjectIdRef.current;
        const resolvedId = projectId || currentProjectId || projList[0]?.id || '';
        if (resolvedId && resolvedId !== currentProjectId) {
          setActiveProjectId(resolvedId);
          activeProjectIdRef.current = resolvedId;
        }
        const currentScope = archiveScopeRef.current;
        const scopeReqId = currentScope !== 'active' ? ++scopeRequestIdRef.current : 0;
        if (currentScope !== 'active' && resolvedId) {
          scopeKey = `${resolvedId}:${currentScope}`;
          loadedScopeKeyRef.current = scopeKey;
        }
        const openTaskId = options?.refreshSelectedTask ? selectedTaskRef.current?.id : undefined;
        const [taskList, artisanList, scopedList, freshDetail] = await Promise.all([
          transport.listTasks(
            resolvedId ? { projectId: resolvedId, archived: 'active' } : { archived: 'active' },
          ),
          transport.listArtisans(),
          currentScope !== 'active'
            ? transport.listTasks(
                resolvedId
                  ? { projectId: resolvedId, archived: currentScope }
                  : { archived: currentScope },
              )
            : Promise.resolve(null),
          openTaskId ? transport.getTask(openTaskId).catch(() => null) : Promise.resolve(null),
        ]);
        if (unmountedRef.current || workspaceLoadIdRef.current !== reqId) return true;
        setTasks(taskList);
        setArtisans(artisanList);
        if (
          scopedList !== null &&
          scopeRequestIdRef.current === scopeReqId &&
          archiveScopeRef.current === currentScope
        ) {
          setScopedTasks(scopedList);
        }
        if (openTaskId && freshDetail && selectedTaskRef.current?.id === openTaskId) {
          setSelectedTask(freshDetail);
        }
        setErrorMessage(null);
        setHasInitialBootSucceeded(true);
        clearWorkspaceRetry();
        return true;
      } catch (err) {
        if (unmountedRef.current || workspaceLoadIdRef.current !== reqId) return false;
        if (scopeKey && loadedScopeKeyRef.current === scopeKey) {
          loadedScopeKeyRef.current = '';
        }
        setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.loadWorkshop')));
        if (options?.retryOnFailure || !activeProjectIdRef.current) {
          if (!activeProjectIdRef.current) {
            setIsBootRetrying(true);
          }
          const delayMs = computeBackoffDelayMs(workspaceRetryAttemptRef.current);
          workspaceRetryAttemptRef.current += 1;
          pendingWorkspaceRetryRef.current = {
            projectId,
            refreshSelectedTask: options?.refreshSelectedTask,
          };
          workspaceRetryTimerRef.current = setTimeout(() => {
            workspaceRetryTimerRef.current = null;
            if (!unmountedRef.current) {
              void loadWorkspace(projectId, {
                refreshSelectedTask: options?.refreshSelectedTask,
                retryOnFailure: true,
              });
            }
          }, delayMs);
        }
        return false;
      }
    },
    [transport, clearWorkspaceRetry],
  );

  useEffect(() => {
    if (!credentialAppliedRef.current) {
      credentialAppliedRef.current = true;
      const stored = readStoredCredential();
      if (stored) {
        transport.setCredential?.(stored.token, stored.kind);
        setCredentialKind(stored.kind);
      }
    }
    unmountedRef.current = false;
    void loadWorkspace(undefined, { retryOnFailure: true });
    return () => {
      unmountedRef.current = true;
      if (workspaceRetryTimerRef.current !== null) {
        clearTimeout(workspaceRetryTimerRef.current);
        workspaceRetryTimerRef.current = null;
      }
      pendingWorkspaceRetryRef.current = null;
    };
  }, [loadWorkspace]);

  useEffect(() => {
    const retryPendingWorkspaceLoad = () => {
      const pending = pendingWorkspaceRetryRef.current;
      if (!pending) return;
      if (workspaceRetryTimerRef.current !== null) {
        clearTimeout(workspaceRetryTimerRef.current);
        workspaceRetryTimerRef.current = null;
      }
      pendingWorkspaceRetryRef.current = null;
      workspaceRetryAttemptRef.current = 0;
      void loadWorkspace(pending.projectId, {
        refreshSelectedTask: pending.refreshSelectedTask,
        retryOnFailure: true,
      });
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        retryPendingWorkspaceLoad();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', retryPendingWorkspaceLoad);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', retryPendingWorkspaceLoad);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [loadWorkspace]);

  useEffect(() => {
    if (archiveScope === 'active' || !activeProjectId) return;
    const scopeKey = `${activeProjectId}:${archiveScope}`;
    if (loadedScopeKeyRef.current === scopeKey) return;
    void loadScopedTasks(activeProjectId, archiveScope);
  }, [archiveScope, activeProjectId, loadScopedTasks]);

  const setArchiveScope = useCallback((scope: TaskArchiveFilter) => {
    setArchiveScopeState(scope);
    archiveScopeRef.current = scope;
    if (scope === 'active') {
      scopeRequestIdRef.current += 1;
      loadedScopeKeyRef.current = '';
    }
  }, []);

  const handleStreamReconnect = useCallback(
    (projectId: string) =>
      void loadWorkspace(projectId, { refreshSelectedTask: true, retryOnFailure: true }),
    [loadWorkspace],
  );

  const refreshTasks = useCallback(
    (projectId: string) => void loadWorkspace(projectId),
    [loadWorkspace],
  );

  const refreshTelemetry = useCallback(async () => {
    const projectId = activeProjectIdRef.current;
    if (!projectId || !transport.getProjectTelemetry) return;
    try {
      setTelemetry(await transport.getProjectTelemetry(projectId));
    } catch {
      // Telemetry is advisory; keep last known summary.
    }
  }, [transport]);

  const handleTelemetryEvent = useCallback(() => {
    if (activeModalRef.current !== 'telemetry') return;
    if (telemetryTimerRef.current) clearTimeout(telemetryTimerRef.current);
    telemetryTimerRef.current = setTimeout(() => void refreshTelemetry(), 400);
  }, [refreshTelemetry]);

  const refreshScopedTasks = useCallback(
    (projectId: string, scope: TaskArchiveFilter) => void loadScopedTasks(projectId, scope),
    [loadScopedTasks],
  );

  const replay = useWorkshopReplay({
    fetchTimeline: async () => {
      const projectId = activeProjectIdRef.current;
      if (!projectId || !transport.getProjectTimeline) return null;
      return transport.getProjectTimeline(projectId, 2000);
    },
    onCrossEvent: (event, speed) => {
      const type = workshopEventTypeForTimelineEvent(event);
      if (type) workshopSoundscape.playForEvent(type, { replaySpeed: speed });
    },
  });
  const replayRef = useRef(replay);
  replayRef.current = replay;

  const handleWorkshopEvent = useCallback((envelope: WorkshopEventEnvelope) => {
    for (const listener of eventListenersRef.current) listener(envelope);
    if (replayRef.current.active) {
      // Live SSE keeps applying to the hidden live store during replay;
      // count it as buffered and let replay-crossing sounds play instead.
      // Buffered count tracks Task events only, not presence/heartbeats.
      if (envelope.type.startsWith('task.')) replayRef.current.noteLiveEvent();
    } else {
      workshopSoundscape.playForEvent(envelope.type);
    }
  }, []);

  const subscribeWorkshopEvents = useCallback(
    (listener: (envelope: WorkshopEventEnvelope) => void) => {
      eventListenersRef.current.add(listener);
      return () => {
        eventListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const fetchArtisanActivities = useCallback(
    async (handle: string) => {
      if (!transport.getArtisanActivities) return null;
      return transport.getArtisanActivities(handle, 50);
    },
    [transport],
  );

  const {
    streamStatus,
    bubbles,
    celebrations,
    failures,
    errands,
    reconnectStream: triggerStreamReconnect,
  } = useWorkshopStream({
    transport,
    activeProjectId,
    archiveScope,
    onReconnect: handleStreamReconnect,
    onRefreshTasks: refreshTasks,
    onRefreshScopedTasks: refreshScopedTasks,
    onTelemetryEvent: handleTelemetryEvent,
    onEvent: handleWorkshopEvent,
    setTasks,
    setScopedTasks,
    setArtisans,
    setSelectedTask,
  });

  const effectiveStreamStatus = isBootRetrying ? 'reconnecting' : streamStatus;

  const filteredTasks = useMemo(
    () => filterTaskList(tasks, searchText, statusFilter),
    [tasks, statusFilter, searchText],
  );

  const tasksPageTasks = archiveScope === 'active' ? tasks : scopedTasks;

  const filteredTasksPageTasks = useMemo(
    () =>
      archiveScope === 'active'
        ? filteredTasks
        : filterTaskList(scopedTasks, searchText, statusFilter),
    [archiveScope, filteredTasks, scopedTasks, searchText, statusFilter],
  );

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];

  const liveSceneProjection = useMemo(
    () => projectWorkshopScene({ tasks, artisans, bubbles, celebrations, failures, errands }),
    [tasks, artisans, bubbles, celebrations, failures, errands],
  );

  // Time-Lapse Replay switches the stage data source without touching the
  // live store; exiting restores the live projection (including SSE updates
  // that arrived during replay).
  const replaySnapshot = replay.active ? replay.snapshot : null;
  const replayTimeline = replay.active ? replay.timeline : null;
  const sceneProjection = useMemo(() => {
    if (!replaySnapshot || !replayTimeline) return liveSceneProjection;
    return projectWorkshopScene({
      tasks: replaySnapshot.tasks,
      // Historical presence is unknowable; never render replay Artisans as
      // offline ghosts.
      artisans: replayTimeline.artisans.map((artisan) =>
        artisan.presenceStatus === 'offline'
          ? { ...artisan, presenceStatus: 'idle' as const }
          : artisan,
      ),
      bubbles: replaySnapshot.bubbles,
      celebrations: replaySnapshot.celebrations,
      failures: replaySnapshot.failures,
      nowMs: replaySnapshot.cursorMs,
    });
  }, [liveSceneProjection, replaySnapshot, replayTimeline]);

  const awaitingReviewCount = useMemo(
    () => tasks.filter((task) => task.status === 'awaiting_review' && !task.archivedAt).length,
    [tasks],
  );

  const canClearShelf = useMemo(
    () =>
      !replay.active &&
      Boolean(transport.archiveCompleted) &&
      evaluateClearShelf(tasks).eligibleCompletedIds.length > 0,
    [transport, tasks, replay.active],
  );

  const openTask = useCallback(
    async (taskId: string, tab: InspectorTab = 'details') => {
      try {
        setInspectorTab(tab);
        setSelectedTask(await transport.getTask(taskId));
      } catch (err) {
        setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.loadTaskDetail')));
      }
    },
    [transport],
  );

  const syncMutatedTask = useCallback(
    async (updated: Task) => {
      setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      if (archiveScopeRef.current !== 'active') {
        setScopedTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      }
      setSelectedTask(await transport.getTask(updated.id));
    },
    [transport],
  );

  const actions = useMemo<WorkshopActions>(
    () => ({
      selectProject: async (projectId) => {
        replayRef.current.exit();
        setActiveProjectId(projectId);
        activeProjectIdRef.current = projectId;
        setClearShelfNotice(null);
        await loadWorkspace(projectId);
      },
      setViewMode,
      setArchiveScope,
      setTasksPageView,
      setDescriptionRenderMode,
      setStatusFilter,
      setSearchText,
      dismissError: () => setErrorMessage(null),
      setCredential: async (token, kind) => {
        const trimmed = token?.trim() || null;
        try {
          if (trimmed) {
            sessionStorage.setItem(
              CREDENTIAL_STORAGE_KEY,
              JSON.stringify({ token: trimmed, kind }),
            );
          } else {
            sessionStorage.removeItem(CREDENTIAL_STORAGE_KEY);
          }
        } catch {
          // Session storage unavailable; credential still applies in memory.
        }
        transport.setCredential?.(trimmed, kind);
        setCredentialKind(trimmed ? kind : null);
        await loadWorkspace(activeProjectIdRef.current || undefined, {
          retryOnFailure: true,
        });
        triggerStreamReconnect();
      },
      reconnectStream: () => {
        // Viewer mode has no SSE stream to reconnect; reloading the
        // snapshot is the manual refresh. Same for a pending boot retry.
        if (
          credentialKindRef.current === 'viewer' ||
          pendingWorkspaceRetryRef.current ||
          !activeProjectIdRef.current
        ) {
          if (workspaceRetryTimerRef.current !== null) {
            clearTimeout(workspaceRetryTimerRef.current);
            workspaceRetryTimerRef.current = null;
          }
          const pending = pendingWorkspaceRetryRef.current;
          pendingWorkspaceRetryRef.current = null;
          workspaceRetryAttemptRef.current = 0;
          void loadWorkspace(pending?.projectId ?? (activeProjectIdRef.current || undefined), {
            refreshSelectedTask: pending?.refreshSelectedTask ?? true,
            retryOnFailure: true,
          });
        }
        if (activeProjectIdRef.current) {
          triggerStreamReconnect();
        }
      },
      openModal: (modal) => {
        activeModalRef.current = modal;
        setActiveModal(modal);
        if (modal === 'telemetry') void refreshTelemetry();
      },
      closeModal: () => {
        activeModalRef.current = null;
        setActiveModal(null);
      },
      closeAllOverlays: () => {
        activeModalRef.current = null;
        setActiveModal(null);
        setSelectedTask(null);
        setInspectorTab('details');
        setReviewQueueOpen(false);
        setArtisanStreamHandle(null);
      },
      selectStation: (station: WorkshopStation) => {
        if (station === 'review_counter') {
          setReviewQueueOpen(true);
          return;
        }
        setStatusFilter(STATION_STATUS_FILTER[station]);
        setViewMode((prev) => (prev === 'stage' ? 'split' : prev));
      },
      selectArtisanFromStage: (artisanId) => {
        const artisan = artisansRef.current.find((a) => a.id === artisanId);
        if (artisan) {
          setArtisanStreamHandle(artisan.handle);
        } else {
          activeModalRef.current = 'artisans';
          setActiveModal('artisans');
        }
      },
      createProject: async (input) => {
        try {
          const created = await transport.createProject(input);
          setProjects((prev) =>
            prev.some((p) => p.id === created.id) ? prev : [...prev, created],
          );
          // Switching Projects must not leave the previous Project's
          // replay projection or Artisan Stream drawer running.
          replayRef.current.exit();
          setArtisanStreamHandle(null);
          setActiveProjectId(created.id);
          activeProjectIdRef.current = created.id;
          setActiveModal(null);
          await loadWorkspace(created.id);
          return true;
        } catch (err) {
          setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.createProject')));
          return false;
        }
      },
      updateProject: async (projectId, input) => {
        if (!transport.updateProject) return;
        const updated = await transport.updateProject(projectId, input);
        setProjects((prev) => prev.map((proj) => (proj.id === updated.id ? updated : proj)));
      },
      openReviewQueue: () => setReviewQueueOpen(true),
      closeReviewQueue: () => setReviewQueueOpen(false),
      openArtisanStream: (handle) => setArtisanStreamHandle(handle),
      closeArtisanStream: () => setArtisanStreamHandle(null),
      fetchArtisanActivities,
      subscribeWorkshopEvents,
      fetchPendingReviews: async () => {
        const projectId = activeProjectIdRef.current;
        if (!projectId || !transport.listPendingReviews) return null;
        return transport.listPendingReviews(projectId);
      },
      fetchPlaybooks: async (projectId) => {
        if (!transport.listPlaybooks) return null;
        return transport.listPlaybooks(projectId);
      },
      createPlaybook: async (input) => {
        if (!transport.createPlaybook) throw new Error('Playbooks are not available');
        return transport.createPlaybook(input);
      },
      updatePlaybook: async (id, input) => {
        if (!transport.updatePlaybook) throw new Error('Playbooks are not available');
        return transport.updatePlaybook(id, input);
      },
      deletePlaybook: async (id) => {
        if (!transport.deletePlaybook) throw new Error('Playbooks are not available');
        await transport.deletePlaybook(id);
      },
      fetchProjectGraph: async (projectId) => {
        if (!transport.getProjectGraph) return null;
        return transport.getProjectGraph(projectId);
      },
      fetchBlueprints: async (projectId) => {
        if (!transport.listBlueprints) return null;
        return transport.listBlueprints(projectId);
      },
      createBlueprint: async (input) => {
        if (!transport.createBlueprint) throw new Error('Blueprints are not available');
        return transport.createBlueprint(input);
      },
      updateBlueprint: async (id, input) => {
        if (!transport.updateBlueprint) throw new Error('Blueprints are not available');
        return transport.updateBlueprint(id, input);
      },
      deleteBlueprint: async (id) => {
        if (!transport.deleteBlueprint) throw new Error('Blueprints are not available');
        await transport.deleteBlueprint(id);
      },
      instantiateBlueprint: async (idOrSlug, input) => {
        if (!transport.instantiateBlueprint) throw new Error('Blueprints are not available');
        const result = await transport.instantiateBlueprint(idOrSlug, input);
        // Upsert immediately so the tree shows even without an SSE
        // stream (viewer snapshot / reconnect gap); SSE echoes dedupe
        // through upsertTask.
        const created = [...(result.parentTask ? [result.parentTask] : []), ...result.tasks];
        if (input.projectId === activeProjectIdRef.current) {
          setTasks((prev) => created.reduce(upsertTask, prev));
          if (archiveScopeRef.current === 'all') {
            setScopedTasks((prev) => created.reduce(upsertTask, prev));
          }
        }
        return result;
      },
      fetchSchedules: async (projectId) => {
        if (!transport.listSchedules) return null;
        return transport.listSchedules(projectId);
      },
      createSchedule: async (projectId, input) => {
        if (!transport.createSchedule) throw new Error('Schedules are not available');
        return transport.createSchedule(projectId, input);
      },
      updateSchedule: async (id, input) => {
        if (!transport.updateSchedule) throw new Error('Schedules are not available');
        return transport.updateSchedule(id, input);
      },
      deleteSchedule: async (id) => {
        if (!transport.deleteSchedule) throw new Error('Schedules are not available');
        await transport.deleteSchedule(id);
      },
      triggerSchedule: async (id) => {
        if (!transport.triggerSchedule) throw new Error('Schedules are not available');
        const result = await transport.triggerSchedule(id);
        // The trigger result carries ids only; reload the active
        // Project so created Tasks appear without waiting for SSE.
        if (result.createdTaskIds.length > 0 && activeProjectIdRef.current) {
          void loadWorkspace(activeProjectIdRef.current);
        }
        return result;
      },
      setInspectorTab,
      createTask: async (input) => {
        try {
          const created = await transport.createTask({
            ...input,
            projectId: input.projectId ?? (activeProjectIdRef.current || undefined),
          });
          setTasks((prev) => upsertTask(prev, created));
          if (archiveScopeRef.current === 'all') {
            setScopedTasks((prev) => upsertTask(prev, created));
          }
          setActiveModal(null);
          return true;
        } catch (err) {
          setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.createTask')));
          return false;
        }
      },
      openTask,
      closeTask: () => {
        setSelectedTask(null);
        setInspectorTab('details');
      },
      updateTask: async (taskId, input) => {
        try {
          const updated = await transport.updateTask(taskId, input);
          setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          if (archiveScopeRef.current !== 'active') {
            setScopedTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          }
          setSelectedTask((prev) => (prev ? { ...prev, ...updated } : null));
        } catch (err) {
          setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.saveTask')));
        }
      },
      addSubtask: async (parentTaskId, projectId, title) => {
        try {
          const created = await transport.createTask({ projectId, parentTaskId, title });
          setTasks((prev) => upsertTask(prev, created));
          if (archiveScopeRef.current === 'all') {
            setScopedTasks((prev) => upsertTask(prev, created));
          }
          if (selectedTaskRef.current?.id === parentTaskId) {
            setSelectedTask(await transport.getTask(parentTaskId));
          }
          return true;
        } catch (err) {
          setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.addSubtask')));
          return false;
        }
      },
      assignTask: async (taskId, assigneeId) => {
        if (!transport.assignTask) return;
        await syncMutatedTask(await transport.assignTask(taskId, assigneeId));
      },
      cancelTask: async (taskId) => {
        if (!transport.cancelTask) return;
        await syncMutatedTask(await transport.cancelTask(taskId));
      },
      requeueTask: async (taskId) => {
        if (!transport.requeueTask) return;
        await syncMutatedTask(await transport.requeueTask(taskId));
      },
      resolveReview: async (taskId, input) => {
        if (!transport.resolveReview) return;
        await syncMutatedTask(await transport.resolveReview(taskId, input));
      },
      archiveTask: async (taskId) => {
        if (!transport.archiveTask) return null;
        const result = await transport.archiveTask(taskId);
        const archivedSet = new Set(
          result.archivedIds.length > 0 ? result.archivedIds : [result.task.id],
        );
        setTasks((prev) => prev.filter((item) => !archivedSet.has(item.id)));
        const currentScope = archiveScopeRef.current;
        if (currentScope === 'archived' || currentScope === 'all') {
          setScopedTasks((prev) =>
            upsertTask(
              stampTasksArchivedAt(prev, archivedSet, result.task.archivedAt),
              result.task,
            ),
          );
          if (currentScope === 'archived' && archivedSet.size > 1) {
            void loadScopedTasks(activeProjectIdRef.current, currentScope);
          }
        }
        const currentSelected = selectedTaskRef.current;
        if (
          currentSelected &&
          (currentSelected.id === taskId || archivedSet.has(currentSelected.id))
        ) {
          setSelectedTask(await transport.getTask(currentSelected.id));
        }
        return result;
      },
      unarchiveTask: async (taskId) => {
        if (!transport.unarchiveTask) return null;
        const result = await transport.unarchiveTask(taskId);
        const unarchivedSet = new Set(
          result.unarchivedIds.length > 0 ? result.unarchivedIds : [result.task.id],
        );
        if (result.unarchivedIds.length > 1) {
          await loadWorkspace(activeProjectIdRef.current);
        } else {
          setTasks((prev) => upsertTask(prev, result.task));
          const currentScope = archiveScopeRef.current;
          if (currentScope === 'archived') {
            setScopedTasks((prev) => prev.filter((item) => !unarchivedSet.has(item.id)));
          } else if (currentScope === 'all') {
            setScopedTasks((prev) =>
              upsertTask(stampTasksArchivedAt(prev, unarchivedSet, null), result.task),
            );
          }
        }
        const currentSelected = selectedTaskRef.current;
        if (
          currentSelected &&
          (currentSelected.id === taskId || unarchivedSet.has(currentSelected.id))
        ) {
          setSelectedTask(await transport.getTask(currentSelected.id));
        }
        return result;
      },
      clearCompletedShelf: async () => {
        if (!transport.archiveCompleted) return null;
        setIsClearingShelf(true);
        try {
          const result = await transport.archiveCompleted(activeProjectIdRef.current || undefined);
          if (result.archivedIds.length > 0) {
            const archivedSet = new Set(result.archivedIds);
            setTasks((prev) => prev.filter((item) => !archivedSet.has(item.id)));
            if (archiveScopeRef.current !== 'active') {
              void loadScopedTasks(activeProjectIdRef.current, archiveScopeRef.current);
            }
            const currentSelected = selectedTaskRef.current;
            if (currentSelected && archivedSet.has(currentSelected.id)) {
              setSelectedTask(await transport.getTask(currentSelected.id));
            }
          }
          setClearShelfNotice({
            archivedCount: result.archivedCount,
            skippedActiveParentCount: result.skippedActiveParentCount,
          });
          return result;
        } catch (err) {
          setErrorMessage(getWorkshopErrorMessage(err, tRef.current('errors.clearShelf')));
          return null;
        } finally {
          setIsClearingShelf(false);
        }
      },
      dismissClearShelfNotice: () => setClearShelfNotice(null),
      addWebhook: async (projectId, input) => {
        if (!transport.addWebhook) return;
        const wh = await transport.addWebhook(projectId, input);
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? { ...p, webhooks: [...p.webhooks, wh] } : p)),
        );
      },
      deleteWebhook: async (projectId, webhookId) => {
        if (!transport.deleteWebhook) return;
        await transport.deleteWebhook(projectId, webhookId);
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, webhooks: p.webhooks.filter((w) => w.id !== webhookId) }
              : p,
          ),
        );
      },
      registerArtisan: async (input) => {
        if (!transport.registerArtisan) return;
        const saved = await transport.registerArtisan(input);
        setArtisans((prev) => upsertArtisan(prev, saved));
      },
      rotateArtisanKey: async (id) => {
        if (!transport.rotateArtisanApiKey) return null;
        const res = await transport.rotateArtisanApiKey(id);
        setArtisans((prev) => upsertArtisan(prev, res.artisan));
        return res.apiKey;
      },
      revokeArtisanKey: async (id) => {
        if (!transport.revokeArtisanApiKey) return;
        const updated = await transport.revokeArtisanApiKey(id);
        setArtisans((prev) => upsertArtisan(prev, updated));
      },
      updateArtisan: async (id, input) => {
        if (!transport.updateArtisan) return;
        const updated = await transport.updateArtisan(id, input);
        setArtisans((prev) => upsertArtisan(prev, updated));
      },
      refreshTelemetry,
    }),
    [
      transport,
      loadWorkspace,
      loadScopedTasks,
      setArchiveScope,
      openTask,
      syncMutatedTask,
      triggerStreamReconnect,
      refreshTelemetry,
      fetchArtisanActivities,
      subscribeWorkshopEvents,
    ],
  );

  const contextValue = useMemo(
    () => ({
      state: {
        projects,
        activeProjectId,
        activeProject,
        tasks,
        filteredTasks,
        archiveScope,
        tasksPageTasks,
        filteredTasksPageTasks,
        tasksPageView,
        artisans,
        viewMode,
        descriptionRenderMode,
        streamStatus: effectiveStreamStatus,
        credentialKind,
        sceneProjection,
        statusFilter,
        searchText,
        errorMessage,
        selectedTask,
        activeModal,
        canClearShelf,
        isClearingShelf,
        clearShelfNotice,
        telemetry,
        reviewQueueOpen,
        awaitingReviewCount,
        inspectorTab,
        artisanStreamHandle,
        replay,
        hasInitialBootSucceeded,
      },
      actions,
      meta: {
        capabilities: {
          canAssignTask: Boolean(transport.assignTask),
          canCancelTask: Boolean(transport.cancelTask),
          canRequeueTask: Boolean(transport.requeueTask),
          canResolveReview: Boolean(transport.resolveReview),
          canArchiveTask: Boolean(transport.archiveTask),
          canUnarchiveTask: Boolean(transport.unarchiveTask),
          canClearShelf: Boolean(transport.archiveCompleted),
          canUpdateProject: Boolean(transport.updateProject),
        },
      },
    }),
    [
      projects,
      activeProjectId,
      activeProject,
      tasks,
      filteredTasks,
      archiveScope,
      tasksPageTasks,
      filteredTasksPageTasks,
      tasksPageView,
      artisans,
      viewMode,
      descriptionRenderMode,
      effectiveStreamStatus,
      credentialKind,
      sceneProjection,
      statusFilter,
      searchText,
      errorMessage,
      selectedTask,
      activeModal,
      canClearShelf,
      isClearingShelf,
      clearShelfNotice,
      telemetry,
      reviewQueueOpen,
      awaitingReviewCount,
      inspectorTab,
      artisanStreamHandle,
      replay,
      hasInitialBootSucceeded,
      actions,
      transport,
    ],
  );

  return <WorkshopContext value={contextValue}>{children}</WorkshopContext>;
}

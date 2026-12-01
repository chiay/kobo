import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Artisan, Project, Task, TaskDetail, TaskStatus, WorkshopStation } from '@kobo/shared';
import type { WorkshopTransport } from '../api/transport';
import { projectWorkshopScene } from '../workshop/sceneProjection';
import {
  WorkshopContext,
  type DescriptionRenderMode,
  type WorkshopActions,
  type WorkshopModalId,
  type WorkspaceView,
} from './WorkshopContext';
import { upsertArtisan, upsertTask, useWorkshopStream } from './useWorkshopStream';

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
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [viewMode, setViewMode] = useState<WorkspaceView>(initialView);
  const [descriptionRenderMode, setDescriptionRenderMode] =
    useState<DescriptionRenderMode>('markdown');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | ''>('');
  const [searchText, setSearchText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskDetail | null>(null);
  const [activeModal, setActiveModal] = useState<WorkshopModalId | null>(null);
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;

  const loadWorkspace = useCallback(
    async (projectId?: string) => {
      try {
        const projList = await transport.listProjects();
        setProjects(projList);
        const currentProjectId = activeProjectIdRef.current;
        const resolvedId = projectId || currentProjectId || projList[0]?.id || '';
        if (resolvedId && resolvedId !== currentProjectId) {
          setActiveProjectId(resolvedId);
        }
        const [taskList, artisanList] = await Promise.all([
          transport.listTasks(resolvedId ? { projectId: resolvedId } : {}),
          transport.listArtisans(),
        ]);
        setTasks(taskList);
        setArtisans(artisanList);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : t('errors.loadWorkshop'));
      }
    },
    [transport, t],
  );

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const { streamStatus, bubbles, celebrations, failures, errands } = useWorkshopStream({
    transport,
    activeProjectId,
    onReconnect: useCallback((projectId: string) => void loadWorkspace(projectId), [loadWorkspace]),
    setTasks,
    setArtisans,
    setSelectedTask,
  });

  const filteredTasks = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter && task.status !== statusFilter) return false;
      if (!query) return true;
      const hay =
        `${task.title} ${task.description} ${task.tags.join(' ')} ${task.requiredCapabilities.join(' ')}`.toLowerCase();
      return hay.includes(query);
    });
  }, [tasks, statusFilter, searchText]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];

  const sceneProjection = useMemo(
    () => projectWorkshopScene({ tasks, artisans, bubbles, celebrations, failures, errands }),
    [tasks, artisans, bubbles, celebrations, failures, errands],
  );

  const openTask = useCallback(
    async (taskId: string) => {
      try {
        setSelectedTask(await transport.getTask(taskId));
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : t('errors.loadTaskDetail'));
      }
    },
    [transport, t],
  );

  const syncMutatedTask = useCallback(
    async (updated: Task) => {
      setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setSelectedTask(await transport.getTask(updated.id));
    },
    [transport],
  );

  const actions = useMemo<WorkshopActions>(
    () => ({
      selectProject: async (projectId) => {
        setActiveProjectId(projectId);
        await loadWorkspace(projectId);
      },
      setViewMode,
      setDescriptionRenderMode,
      setStatusFilter,
      setSearchText,
      dismissError: () => setErrorMessage(null),
      openModal: (modal) => setActiveModal(modal),
      closeModal: () => setActiveModal(null),
      selectStation: (station: WorkshopStation) => {
        if (station === 'review_counter') {
          const reviewTask = tasks.find((item) => item.status === 'awaiting_review');
          if (reviewTask) {
            void openTask(reviewTask.id);
            return;
          }
        }
        setStatusFilter(STATION_STATUS_FILTER[station]);
        setViewMode((prev) => (prev === 'stage' ? 'split' : prev));
      },
      selectArtisanFromStage: (_artisanId, activeTaskId) => {
        if (activeTaskId) void openTask(activeTaskId);
        else setActiveModal('artisans');
      },
      createProject: async (input) => {
        try {
          const created = await transport.createProject(input);
          setProjects((prev) =>
            prev.some((p) => p.id === created.id) ? prev : [...prev, created],
          );
          setActiveProjectId(created.id);
          setActiveModal(null);
          await loadWorkspace(created.id);
          return true;
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : t('errors.createProject'));
          return false;
        }
      },
      createTask: async (input) => {
        try {
          const created = await transport.createTask({
            ...input,
            projectId: input.projectId ?? (activeProjectId || undefined),
          });
          setTasks((prev) => upsertTask(prev, created));
          setActiveModal(null);
          return true;
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : t('errors.createTask'));
          return false;
        }
      },
      openTask,
      closeTask: () => setSelectedTask(null),
      updateTask: async (taskId, input) => {
        try {
          const updated = await transport.updateTask(taskId, input);
          setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          setSelectedTask((prev) => (prev ? { ...prev, ...updated } : null));
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : t('errors.saveTask'));
        }
      },
      addSubtask: async (parentTaskId, projectId, title) => {
        try {
          const created = await transport.createTask({ projectId, parentTaskId, title });
          setTasks((prev) => upsertTask(prev, created));
          setSelectedTask(await transport.getTask(parentTaskId));
          return true;
        } catch (err) {
          setErrorMessage(err instanceof Error ? err.message : t('errors.addSubtask'));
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
    }),
    [transport, activeProjectId, tasks, loadWorkspace, openTask, syncMutatedTask, t],
  );

  const contextValue = useMemo(
    () => ({
      state: {
        projects,
        activeProjectId,
        activeProject,
        tasks,
        filteredTasks,
        artisans,
        viewMode,
        descriptionRenderMode,
        streamStatus,
        sceneProjection,
        statusFilter,
        searchText,
        errorMessage,
        selectedTask,
        activeModal,
      },
      actions,
      meta: {
        capabilities: {
          canAssignTask: Boolean(transport.assignTask),
          canCancelTask: Boolean(transport.cancelTask),
          canRequeueTask: Boolean(transport.requeueTask),
          canResolveReview: Boolean(transport.resolveReview),
        },
      },
    }),
    [
      projects,
      activeProjectId,
      activeProject,
      tasks,
      filteredTasks,
      artisans,
      viewMode,
      descriptionRenderMode,
      streamStatus,
      sceneProjection,
      statusFilter,
      searchText,
      errorMessage,
      selectedTask,
      activeModal,
      actions,
      transport,
    ],
  );

  return <WorkshopContext value={contextValue}>{children}</WorkshopContext>;
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './i18n';
import { useTranslation } from 'react-i18next';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Artisan,
  type Project,
  type Task,
  type TaskActivity,
  type TaskDetail,
  type TaskPriority,
  type TaskStatus,
  type WorkshopStation,
} from '@kobo/shared';
import {
  CheckCircle2,
  Columns2,
  Languages,
  LayoutGrid,
  Plus,
  Radio,
  Search,
  Sparkles,
  Table2,
  Users,
  Webhook,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from './i18n';
import { AxiosSseWorkshopTransport, type WorkshopTransport } from './api/transport';
import { ArtisansModal } from './components/ArtisansModal';
import { KanbanBoard } from './components/KanbanBoard';
import { ModalDialog } from './components/ModalDialog';
import { TaskTable } from './components/TaskTable';
import { WebhooksModal } from './components/WebhooksModal';
import {
  projectWorkshopScene,
  type CelebrationRecord,
  type StatusBubbleRecord,
} from './workshop/sceneProjection';
import { WorkshopStage } from './workshop/WorkshopStage';

const defaultTransport = new AxiosSseWorkshopTransport();

function parseCsvList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function upsertTask(list: Task[], incoming: Task): Task[] {
  const idx = list.findIndex((t) => t.id === incoming.id);
  if (idx >= 0) {
    const copy = [...list];
    copy[idx] = incoming;
    return copy;
  }
  return [incoming, ...list];
}

export type WorkspaceView = 'split' | 'stage' | 'kanban' | 'table';

interface AppProps {
  transport?: WorkshopTransport;
  initialView?: WorkspaceView;
}

export function App({ transport = defaultTransport, initialView = 'split' }: AppProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [artisans, setArtisans] = useState<Artisan[]>([]);
  const [viewMode, setViewMode] = useState<WorkspaceView>(initialView);
  const [streamStatus, setStreamStatus] = useState<'connected' | 'reconnecting'>('connected');
  const prevStreamStatusRef = useRef<'connected' | 'reconnecting'>('connected');
  const [bubbles, setBubbles] = useState<StatusBubbleRecord[]>([]);
  const [celebrations, setCelebrations] = useState<CelebrationRecord[]>([]);
  const [artisansModalOpen, setArtisansModalOpen] = useState(false);
  const [webhooksModalOpen, setWebhooksModalOpen] = useState(false);
  const [reviewMessage, setReviewMessage] = useState('');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | ''>('');
  const [searchText, setSearchText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Create task modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [isSubmittingTask, setIsSubmittingTask] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>(1);
  const [newTags, setNewTags] = useState('');
  const [newCapabilities, setNewCapabilities] = useState('');
  const [newScheduledAt, setNewScheduledAt] = useState('');
  const [newBlockedBy, setNewBlockedBy] = useState<string[]>([]);
  const [newRequireReview, setNewRequireReview] = useState(false);

  // Create project modal state
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [newProjectSlug, setNewProjectSlug] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');

  // Inspect & edit drawer state
  const [selectedTask, setSelectedTask] = useState<TaskDetail | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPriority, setEditPriority] = useState<TaskPriority>(1);
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [assignTarget, setAssignTarget] = useState('');

  const loadWorkspace = useCallback(
    async (projectId?: string) => {
      try {
        const projList = await transport.listProjects();
        setProjects(projList);
        const resolvedId = projectId || activeProjectId || projList[0]?.id || '';
        if (resolvedId && resolvedId !== activeProjectId) {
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
    [transport, activeProjectId, t],
  );

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Live SSE Workshop Event Stream subscription & reconnect reconciliation
  useEffect(() => {
    if (!activeProjectId) return;
    return transport.subscribeEvents(
      activeProjectId,
      (envelope) => {
        const payload = envelope.payload as {
          task?: Task;
          artisan?: Artisan;
          activity?: TaskActivity;
        };
        if (payload.task) {
          const incomingTask = payload.task;
          if (incomingTask.projectId === activeProjectId) {
            setTasks((prev) => upsertTask(prev, incomingTask));
          }
          setSelectedTask((prev) => {
            if (!prev || prev.id !== incomingTask.id) return prev;
            const nextActivities =
              payload.activity && !prev.activities.some((a) => a.id === payload.activity!.id)
                ? [...prev.activities, payload.activity]
                : prev.activities;
            return { ...prev, ...incomingTask, activities: nextActivities };
          });
          if (envelope.type === 'task.status_posted' && payload.activity) {
            const actorHandle = payload.activity.actorId || incomingTask.assigneeId;
            if (actorHandle) {
              setBubbles((prev) => [
                ...prev.slice(-15),
                {
                  artisanHandle: actorHandle,
                  taskId: incomingTask.id,
                  message: payload.activity!.message,
                  expiresAtMs: Date.now() + 10_000,
                },
              ]);
            }
          }
          if (envelope.type === 'task.completed' && incomingTask.assigneeId) {
            setCelebrations((prev) => [
              ...prev.slice(-10),
              {
                artisanHandle: incomingTask.assigneeId!,
                expiresAtMs: Date.now() + 6_000,
              },
            ]);
          }
        }
        if (payload.artisan) {
          const incomingArtisan = payload.artisan;
          setArtisans((prev) => {
            const idx = prev.findIndex((a) => a.id === incomingArtisan.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = incomingArtisan;
              return copy;
            }
            return [...prev, incomingArtisan];
          });
        }
      },
      (status) => {
        const wasReconnecting = prevStreamStatusRef.current === 'reconnecting';
        prevStreamStatusRef.current = status;
        setStreamStatus(status);
        if (wasReconnecting && status === 'connected') {
          void loadWorkspace(activeProjectId);
        }
      },
    );
  }, [transport, activeProjectId, loadWorkspace]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        const hay =
          `${t.title} ${t.description} ${t.tags.join(' ')} ${t.requiredCapabilities.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, statusFilter, searchText]);

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || isSubmittingTask) return;
    setIsSubmittingTask(true);
    try {
      const created = await transport.createTask({
        projectId: activeProjectId || undefined,
        title: newTitle.trim(),
        description: newDescription.trim(),
        priority: newPriority,
        tags: parseCsvList(newTags),
        requiredCapabilities: parseCsvList(newCapabilities),
        scheduledAt: newScheduledAt ? new Date(newScheduledAt).toISOString() : null,
        blockedBy: newBlockedBy,
        requireReview: newRequireReview,
      });
      setTasks((prev) => upsertTask(prev, created));
      setNewTitle('');
      setNewDescription('');
      setNewPriority(1);
      setNewTags('');
      setNewCapabilities('');
      setNewScheduledAt('');
      setNewBlockedBy([]);
      setNewRequireReview(false);
      setCreateOpen(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('errors.createTask'));
    } finally {
      setIsSubmittingTask(false);
    }
  };

  const handleCreateProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!newProjectSlug.trim() || !newProjectName.trim()) return;
    try {
      const created = await transport.createProject({
        slug: newProjectSlug.trim().toLowerCase(),
        name: newProjectName.trim(),
        description: newProjectDesc.trim(),
      });
      setProjects((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
      setActiveProjectId(created.id);
      setNewProjectSlug('');
      setNewProjectName('');
      setNewProjectDesc('');
      setProjectModalOpen(false);
      await loadWorkspace(created.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('errors.createProject'));
    }
  };

  const handleAddSubtask = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTask || !subtaskTitle.trim()) return;
    try {
      const created = await transport.createTask({
        projectId: selectedTask.projectId,
        parentTaskId: selectedTask.id,
        title: subtaskTitle.trim(),
      });
      setTasks((prev) => upsertTask(prev, created));
      setSubtaskTitle('');
      const refreshed = await transport.getTask(selectedTask.id);
      setSelectedTask(refreshed);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('errors.addSubtask'));
    }
  };

  const handleOpenTask = async (taskId: string) => {
    try {
      const detail = await transport.getTask(taskId);
      setSelectedTask(detail);
      setEditTitle(detail.title);
      setEditDescription(detail.description);
      setEditPriority(detail.priority);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('errors.loadTaskDetail'));
    }
  };

  const handleSaveTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedTask) return;
    try {
      const updated = await transport.updateTask(selectedTask.id, {
        title: editTitle.trim(),
        description: editDescription.trim(),
        priority: editPriority,
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setSelectedTask((prev) => (prev ? { ...prev, ...updated } : null));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : t('errors.saveTask'));
    }
  };

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];

  const sceneProjection = useMemo(
    () =>
      projectWorkshopScene({
        tasks,
        artisans,
        bubbles,
        celebrations,
      }),
    [tasks, artisans, bubbles, celebrations],
  );

  const handleSelectStation = (station: WorkshopStation) => {
    if (station === 'review_counter') {
      const reviewTask = tasks.find((t) => t.status === 'awaiting_review');
      if (reviewTask) {
        void handleOpenTask(reviewTask.id);
        return;
      }
      setStatusFilter('awaiting_review');
    } else if (station === 'workbenches') {
      setStatusFilter('in_progress');
    } else if (station === 'scroll_board') {
      setStatusFilter('ready');
    } else if (station === 'completed_shelf') {
      setStatusFilter('completed');
    }
    if (viewMode === 'stage') setViewMode('split');
  };

  const handleSelectArtisanFromStage = (_artisanId: string, activeTaskId: string | null) => {
    if (activeTaskId) {
      void handleOpenTask(activeTaskId);
    } else {
      setArtisansModalOpen(true);
    }
  };

  return (
    <div className="min-h-dvh bg-stone-950 text-stone-100">
      <header className="border-b border-stone-800 bg-stone-900 px-3 py-3 sm:px-6 sm:py-4">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <img
                src="/kobo-logo.svg"
                alt=""
                aria-hidden="true"
                className="h-9 w-9 shrink-0 rounded-lg border border-amber-500/40 shadow-md sm:h-10 sm:w-10"
              />
              <div className="min-w-0">
                <h1 className="text-base font-bold tracking-tight text-amber-100 sm:text-lg">
                  {t('header.brand')}{' '}
                  <span lang="ja" className="font-normal text-amber-400/80">
                    {t('header.brandKanji')}
                  </span>
                </h1>
                <p className="truncate text-xs text-stone-400">
                  {activeProject ? activeProject.name : t('header.loadingWorkshop')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span
                role="status"
                aria-label={t('header.streamStatusAria', {
                  status:
                    streamStatus === 'connected'
                      ? t('header.streamConnected')
                      : t('header.streamReconnecting'),
                })}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium sm:px-2.5 sm:text-xs ${
                  streamStatus === 'connected'
                    ? 'border-emerald-700/60 bg-emerald-950/60 text-emerald-300'
                    : 'border-amber-600/70 bg-amber-950/60 text-amber-300'
                }`}
              >
                <Radio className="h-3 w-3" aria-hidden="true" />
                {streamStatus === 'connected'
                  ? t('header.streamConnected')
                  : t('header.streamReconnecting')}
              </span>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-amber-300 sm:px-3.5 sm:py-2 sm:text-sm"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('header.newTask')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {/* Single-DOM responsive view switcher: fixed bottom thumb dock on mobile, segmented control on md+ */}
            <div
              role="group"
              aria-label={t('header.workspaceViewAria')}
              className="mobile-bottom-dock fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-stone-800 bg-stone-950/95 pt-1.5 text-xs backdrop-blur md:static md:z-auto md:inline-flex md:justify-start md:rounded-lg md:border md:border-stone-700 md:bg-stone-950 md:p-0.5 md:backdrop-blur-none"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'split'}
                onClick={() => setViewMode('split')}
                className={`inline-flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1.5 md:flex-none md:flex-row md:gap-1 md:px-2.5 md:py-1 ${
                  viewMode === 'split'
                    ? 'bg-amber-600 font-semibold text-stone-950'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <Columns2 className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
                <span>{t('header.views.split')}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'stage'}
                onClick={() => setViewMode('stage')}
                className={`inline-flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1.5 md:flex-none md:flex-row md:gap-1 md:px-2.5 md:py-1 ${
                  viewMode === 'stage'
                    ? 'bg-amber-600 font-semibold text-stone-950'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <Sparkles className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
                <span>{t('header.views.stage')}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'kanban'}
                onClick={() => setViewMode('kanban')}
                className={`inline-flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1.5 md:flex-none md:flex-row md:gap-1 md:px-2.5 md:py-1 ${
                  viewMode === 'kanban'
                    ? 'bg-amber-600 font-semibold text-stone-950'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <LayoutGrid className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
                <span>{t('header.views.kanban')}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'table'}
                onClick={() => setViewMode('table')}
                className={`inline-flex flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-2 py-1.5 md:flex-none md:flex-row md:gap-1 md:px-2.5 md:py-1 ${
                  viewMode === 'table'
                    ? 'bg-amber-600 font-semibold text-stone-950'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <Table2 className="h-4 w-4 md:h-3.5 md:w-3.5" aria-hidden="true" />
                <span>{t('header.views.table')}</span>
              </button>
            </div>

            <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto md:flex-none md:gap-2">
              <label htmlFor="active-project-select" className="visually-hidden">
                {t('header.activeProjectLabel')}
              </label>
              <select
                id="active-project-select"
                value={activeProjectId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setActiveProjectId(nextId);
                  void loadWorkspace(nextId);
                }}
                className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400 sm:text-sm md:flex-none md:px-3"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setProjectModalOpen(true)}
                className="shrink-0 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-300 hover:bg-stone-800"
              >
                {t('header.addProject')}
              </button>
            </div>

            <div className="flex items-center gap-1">
              <Languages className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <label htmlFor="language-select" className="visually-hidden">
                {t('header.languageLabel')}
              </label>
              <select
                id="language-select"
                value={locale}
                onChange={(e) => void i18n.changeLanguage(e.target.value)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-2 py-1.5 text-xs text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400 sm:px-2.5 sm:text-sm"
              >
                {SUPPORTED_LANGUAGES.map((langOpt) => (
                  <option key={langOpt.code} value={langOpt.code} lang={langOpt.code}>
                    {langOpt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setWebhooksModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
            >
              <Webhook className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>{t('header.webhooks')}</span>
            </button>

            <button
              type="button"
              onClick={() => setArtisansModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800 sm:px-3 sm:py-2 sm:text-sm"
            >
              <Users className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>{t('header.artisans', { count: artisans.length })}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-4 px-3 pb-24 pt-4 sm:space-y-5 sm:px-6 sm:pt-6 md:pb-6">
        {errorMessage && (
          <div
            role="alert"
            className="flex items-center justify-between rounded-lg border border-rose-700/70 bg-rose-950/60 px-4 py-2.5 text-sm text-rose-200"
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs underline hover:text-white"
            >
              {t('common.dismiss')}
            </button>
          </div>
        )}

        {(viewMode === 'split' || viewMode === 'stage') && (
          <WorkshopStage
            projection={sceneProjection}
            expanded={viewMode === 'stage'}
            onSelectStation={handleSelectStation}
            onSelectArtisan={handleSelectArtisanFromStage}
          />
        )}

        {viewMode !== 'stage' && (
          <>
            <search aria-label={t('filter.ariaLabel')}>
              <form
                onSubmit={(e) => e.preventDefault()}
                className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-800 bg-stone-900/50 p-3.5"
              >
                <div className="flex min-w-56 flex-1 flex-col gap-1">
                  <label htmlFor="task-search" className="text-xs font-medium text-stone-400">
                    {t('filter.searchLabel')}
                  </label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-stone-500"
                      aria-hidden="true"
                    />
                    <input
                      id="task-search"
                      name="search"
                      type="search"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={t('filter.searchPlaceholder')}
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 py-1.5 pl-8 pr-3 text-sm text-stone-100 placeholder:text-stone-500 focus-visible:outline-2 focus-visible:outline-amber-400"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="status-filter" className="text-xs font-medium text-stone-400">
                    {t('filter.statusLabel')}
                  </label>
                  <select
                    id="status-filter"
                    name="status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as TaskStatus | '')}
                    className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <option value="">{t('filter.allStatuses')}</option>
                    {TASK_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`status.${s}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </form>
            </search>

            {viewMode === 'kanban' ? (
              <KanbanBoard tasks={filteredTasks} onSelectTask={handleOpenTask} />
            ) : (
              <TaskTable tasks={filteredTasks} onSelectTask={handleOpenTask} />
            )}
          </>
        )}
      </main>

      <ModalDialog
        open={createOpen}
        title={t('createTaskModal.title')}
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateTask} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="create-title" className="text-sm font-medium text-stone-300">
              {t('createTaskModal.taskTitle')} <span aria-hidden="true">*</span>
            </label>
            <input
              id="create-title"
              name="title"
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="create-desc" className="text-sm font-medium text-stone-300">
              {t('createTaskModal.description')}
            </label>
            <textarea
              id="create-desc"
              name="description"
              rows={3}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="create-priority" className="text-sm font-medium text-stone-300">
                {t('createTaskModal.priority')}
              </label>
              <select
                id="create-priority"
                name="priority"
                value={newPriority}
                onChange={(e) => setNewPriority(Number(e.target.value) as TaskPriority)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
              >
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`priority.${p}`)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="create-capabilities" className="text-sm font-medium text-stone-300">
                {t('createTaskModal.requiredCapabilities')}
              </label>
              <input
                id="create-capabilities"
                name="capabilities"
                type="text"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t('createTaskModal.capabilitiesPlaceholder')}
                value={newCapabilities}
                onChange={(e) => setNewCapabilities(e.target.value)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="create-tags" className="text-sm font-medium text-stone-300">
              {t('createTaskModal.tags')}
            </label>
            <input
              id="create-tags"
              name="tags"
              type="text"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t('createTaskModal.tagsPlaceholder')}
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="create-scheduled-at" className="text-sm font-medium text-stone-300">
                {t('createTaskModal.scheduledAt')}
              </label>
              <input
                id="create-scheduled-at"
                name="scheduledAt"
                type="datetime-local"
                value={newScheduledAt}
                onChange={(e) => setNewScheduledAt(e.target.value)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
              />
            </div>

            <div className="flex items-center gap-2 pt-6">
              <input
                id="create-require-review"
                name="requireReview"
                type="checkbox"
                checked={newRequireReview}
                onChange={(e) => setNewRequireReview(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
              <label htmlFor="create-require-review" className="text-sm text-stone-300">
                {t('createTaskModal.requireReview')}
              </label>
            </div>
          </div>

          {tasks.length > 0 && (
            <div className="flex flex-col gap-1">
              <label htmlFor="create-blocked-by" className="text-sm font-medium text-stone-300">
                {t('createTaskModal.blockedBy')}
              </label>
              <select
                id="create-blocked-by"
                name="blockedBy"
                multiple
                value={newBlockedBy}
                onChange={(e) =>
                  setNewBlockedBy(Array.from(e.target.selectedOptions, (opt) => opt.value))
                }
                className="min-h-20 rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
              >
                {tasks.map((taskItem) => (
                  <option key={taskItem.id} value={taskItem.id}>
                    {taskItem.title} ({t(`status.${taskItem.status}`)})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300 hover:bg-stone-800"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmittingTask}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:opacity-50"
            >
              {isSubmittingTask ? t('createTaskModal.creating') : t('createTaskModal.submit')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={selectedTask !== null}
        title={
          selectedTask
            ? t('taskDetail.modalTitle', { title: selectedTask.title })
            : t('taskDetail.fallbackTitle')
        }
        onClose={() => setSelectedTask(null)}
        wide
      >
        {selectedTask && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono uppercase text-amber-300">
                  {t(`status.${selectedTask.status}`)}
                </span>
                <span className="text-stone-400">
                  {t('taskDetail.assignee')}{' '}
                  <strong className="text-stone-200">
                    {selectedTask.assigneeId ?? t('common.unassigned')}
                  </strong>
                </span>
                {selectedTask.leaseExpiresAt && (
                  <span className="text-stone-400">
                    {t('taskDetail.leaseUntil')}{' '}
                    <time dateTime={selectedTask.leaseExpiresAt}>
                      {new Date(selectedTask.leaseExpiresAt).toLocaleTimeString(locale)}
                    </time>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedTask.status === 'ready' && transport.assignTask && (
                  <div className="flex items-center gap-1">
                    <label htmlFor="assign-artisan-select" className="visually-hidden">
                      {t('taskDetail.assignLabel')}
                    </label>
                    <select
                      id="assign-artisan-select"
                      value={assignTarget}
                      onChange={(e) => setAssignTarget(e.target.value)}
                      className="rounded border border-stone-700 bg-stone-900 px-2 py-1 text-xs text-stone-200"
                    >
                      <option value="">{t('taskDetail.assignPlaceholder')}</option>
                      <option value="foreman">{t('taskDetail.foreman')}</option>
                      {artisans.map((a) => (
                        <option key={a.id} value={a.handle}>
                          @{a.handle}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!assignTarget}
                      onClick={async () => {
                        if (!assignTarget || !transport.assignTask) return;
                        const updated = await transport.assignTask(selectedTask.id, assignTarget);
                        setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                        setSelectedTask(await transport.getTask(selectedTask.id));
                        setAssignTarget('');
                      }}
                      className="rounded bg-sky-700 px-2 py-1 text-xs text-white hover:bg-sky-600 disabled:opacity-40"
                    >
                      {t('taskDetail.assignBtn')}
                    </button>
                  </div>
                )}
                {(selectedTask.status === 'failed' || selectedTask.status === 'cancelled') &&
                  transport.requeueTask && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!transport.requeueTask) return;
                        const updated = await transport.requeueTask(selectedTask.id);
                        setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                        setSelectedTask(await transport.getTask(selectedTask.id));
                      }}
                      className="rounded bg-emerald-700 px-2.5 py-1 text-xs text-white hover:bg-emerald-600"
                    >
                      {t('taskDetail.requeueBtn')}
                    </button>
                  )}
                {selectedTask.status !== 'completed' &&
                  selectedTask.status !== 'cancelled' &&
                  transport.cancelTask && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!transport.cancelTask) return;
                        const updated = await transport.cancelTask(selectedTask.id);
                        setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                        setSelectedTask(await transport.getTask(selectedTask.id));
                      }}
                      className="rounded border border-rose-800 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-950/50"
                    >
                      {t('taskDetail.cancelBtn')}
                    </button>
                  )}
              </div>
            </div>

            {selectedTask.status === 'awaiting_review' && transport.resolveReview && (
              <section
                aria-label={t('taskDetail.reviewSectionAria')}
                className="space-y-3 rounded-lg border border-amber-500/70 bg-amber-950/35 p-4"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                  <CheckCircle2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  {t('taskDetail.awaitingReviewTitle')}
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="foreman-review-note" className="text-xs text-amber-100/80">
                    {t('taskDetail.reviewFeedbackLabel')}
                  </label>
                  <textarea
                    id="foreman-review-note"
                    rows={2}
                    value={reviewMessage}
                    onChange={(e) => setReviewMessage(e.target.value)}
                    placeholder={t('taskDetail.reviewFeedbackPlaceholder')}
                    className="rounded-lg border border-amber-700/60 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (!transport.resolveReview) return;
                      const updated = await transport.resolveReview(selectedTask.id, {
                        decision: 'request_changes',
                        message: reviewMessage.trim() || t('taskDetail.defaultRequestChangesMsg'),
                        foremanId: 'foreman',
                      });
                      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                      setSelectedTask(await transport.getTask(selectedTask.id));
                      setReviewMessage('');
                    }}
                    className="rounded-lg border border-amber-600/70 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/40"
                  >
                    {t('taskDetail.requestChangesBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!transport.resolveReview) return;
                      const updated = await transport.resolveReview(selectedTask.id, {
                        decision: 'approve',
                        message: reviewMessage.trim() || t('taskDetail.defaultApproveMsg'),
                        foremanId: 'foreman',
                      });
                      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                      setSelectedTask(await transport.getTask(selectedTask.id));
                      setReviewMessage('');
                    }}
                    className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-emerald-500"
                  >
                    {t('taskDetail.approveBtn')}
                  </button>
                </div>
              </section>
            )}

            {selectedTask.result && (
              <div className="rounded-lg border border-teal-800/70 bg-teal-950/30 p-3 text-xs">
                <p className="font-semibold text-teal-300">{t('taskDetail.completionResult')}</p>
                <p className="mt-1 text-stone-200">{selectedTask.result.summary}</p>
              </div>
            )}

            {selectedTask.failureReason && (
              <div className="rounded-lg border border-rose-800/70 bg-rose-950/30 p-3 text-xs">
                <p className="font-semibold text-rose-300">{t('taskDetail.failureReason')}</p>
                <p className="mt-1 text-stone-200">{selectedTask.failureReason}</p>
              </div>
            )}

            <form onSubmit={handleSaveTask} className="space-y-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="edit-title" className="text-xs font-medium text-stone-400">
                  {t('taskDetail.editTitleLabel')}
                </label>
                <input
                  id="edit-title"
                  name="title"
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="edit-desc" className="text-xs font-medium text-stone-400">
                  {t('taskDetail.editDescriptionLabel')}
                </label>
                <textarea
                  id="edit-desc"
                  name="description"
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
                />
              </div>

              <div className="flex items-end justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="edit-priority" className="text-xs font-medium text-stone-400">
                    {t('taskDetail.editPriorityLabel')}
                  </label>
                  <select
                    id="edit-priority"
                    name="priority"
                    value={editPriority}
                    onChange={(e) => setEditPriority(Number(e.target.value) as TaskPriority)}
                    className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
                  >
                    {TASK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {t(`priority.${p}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  className="rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500"
                >
                  {t('taskDetail.saveChangesBtn')}
                </button>
              </div>
            </form>

            <section className="border-t border-stone-800 pt-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
                {t('taskDetail.subtasksHeading', {
                  completed: selectedTask.subtaskRollup.completed,
                  total: selectedTask.subtaskRollup.total,
                })}
              </h2>
              {selectedTask.subtasks.length > 0 && (
                <ul className="mb-3 space-y-1.5 text-xs">
                  {selectedTask.subtasks.map((sub) => (
                    <li
                      key={sub.id}
                      className="flex items-center justify-between rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenTask(sub.id)}
                        className="text-left text-stone-200 hover:text-amber-300"
                      >
                        {sub.title}
                      </button>
                      <span className="font-mono text-stone-400">{t(`status.${sub.status}`)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <form onSubmit={handleAddSubtask} className="flex gap-2">
                <label htmlFor="new-subtask-title" className="visually-hidden">
                  {t('taskDetail.newSubtaskLabel')}
                </label>
                <input
                  id="new-subtask-title"
                  type="text"
                  placeholder={t('taskDetail.newSubtaskPlaceholder')}
                  value={subtaskTitle}
                  onChange={(e) => setSubtaskTitle(e.target.value)}
                  className="flex-1 rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs text-stone-100"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-amber-600/60 bg-amber-950/50 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/50"
                >
                  {t('taskDetail.addSubtaskBtn')}
                </button>
              </form>
            </section>

            <section className="border-t border-stone-800 pt-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
                {t('taskDetail.activityLogHeading')}
              </h2>
              <ul className="space-y-2 text-xs">
                {selectedTask.activities.map((act) => (
                  <li
                    key={act.id}
                    className="rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2"
                  >
                    <div className="flex items-center justify-between text-stone-400">
                      <span className="font-mono text-amber-300">
                        {act.actorId} ({t(`activityKind.${act.kind}`)})
                      </span>
                      <time dateTime={act.createdAt}>
                        {new Date(act.createdAt).toLocaleTimeString(locale)}
                      </time>
                    </div>
                    <p className="mt-1 text-stone-200">{act.message}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </ModalDialog>
      <WebhooksModal
        open={webhooksModalOpen}
        project={activeProject}
        onClose={() => setWebhooksModalOpen(false)}
        onAddWebhook={async (projectId, input) => {
          if (!transport.addWebhook) return;
          const wh = await transport.addWebhook(projectId, input);
          setProjects((prev) =>
            prev.map((p) => (p.id === projectId ? { ...p, webhooks: [...p.webhooks, wh] } : p)),
          );
        }}
        onDeleteWebhook={async (projectId, webhookId) => {
          if (!transport.deleteWebhook) return;
          await transport.deleteWebhook(projectId, webhookId);
          setProjects((prev) =>
            prev.map((p) =>
              p.id === projectId
                ? { ...p, webhooks: p.webhooks.filter((w) => w.id !== webhookId) }
                : p,
            ),
          );
        }}
      />

      <ArtisansModal
        open={artisansModalOpen}
        artisans={artisans}
        onClose={() => setArtisansModalOpen(false)}
        onCreateArtisan={async (input) => {
          if (!transport.registerArtisan) return;
          const saved = await transport.registerArtisan(input);
          setArtisans((prev) => {
            const exists = prev.some((a) => a.id === saved.id);
            return exists ? prev.map((a) => (a.id === saved.id ? saved : a)) : [...prev, saved];
          });
        }}
        onRotateKey={async (id) => {
          if (!transport.rotateArtisanApiKey) return null;
          const res = await transport.rotateArtisanApiKey(id);
          setArtisans((prev) => prev.map((a) => (a.id === res.artisan.id ? res.artisan : a)));
          return res.apiKey;
        }}
        onRevokeKey={async (id) => {
          if (!transport.revokeArtisanApiKey) return;
          const updated = await transport.revokeArtisanApiKey(id);
          setArtisans((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        }}
      />

      <ModalDialog
        open={projectModalOpen}
        title={t('projectModal.title')}
        onClose={() => setProjectModalOpen(false)}
      >
        <form onSubmit={handleCreateProject} className="space-y-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="proj-slug" className="text-sm font-medium text-stone-300">
              {t('projectModal.slug')} <span aria-hidden="true">*</span>
            </label>
            <input
              id="proj-slug"
              type="text"
              required
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t('projectModal.slugPlaceholder')}
              value={newProjectSlug}
              onChange={(e) => setNewProjectSlug(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="proj-name" className="text-sm font-medium text-stone-300">
              {t('projectModal.name')} <span aria-hidden="true">*</span>
            </label>
            <input
              id="proj-name"
              type="text"
              required
              placeholder={t('projectModal.namePlaceholder')}
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="proj-desc" className="text-sm font-medium text-stone-300">
              {t('projectModal.description')}
            </label>
            <textarea
              id="proj-desc"
              rows={2}
              value={newProjectDesc}
              onChange={(e) => setNewProjectDesc(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setProjectModalOpen(false)}
              className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500"
            >
              {t('projectModal.submit')}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

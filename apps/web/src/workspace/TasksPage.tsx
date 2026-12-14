import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TASK_ARCHIVE_FILTERS, type TaskArchiveFilter } from '@kobo/shared';
import { Layers, LayoutGrid, ListTree, Network, Table2, type LucideIcon } from 'lucide-react';
import { KanbanBoard } from '../components/KanbanBoard';
import { TaskTable } from '../components/TaskTable';
import { TaskDagView } from '../components/TaskDagView';
import { TaskTree } from '../components/TaskTree';
import type { KoboRoute } from './usePathnameRoute';
import { useWorkshop, type TasksPageView } from './WorkshopContext';
import { WorkspaceHeader } from './WorkspaceHeader';
import { TaskFilterBar, WorkspaceErrorBanner } from './WorkspaceViews';

const TASKS_VIEW_OPTIONS: { id: TasksPageView; icon: LucideIcon; labelKey: string }[] = [
  { id: 'tree', icon: ListTree, labelKey: 'tasksPage.views.tree' },
  { id: 'kanban', icon: LayoutGrid, labelKey: 'tasksPage.views.kanban' },
  { id: 'table', icon: Table2, labelKey: 'tasksPage.views.table' },
  // DAG is a fourth view mode alongside Tree/Kanban/Table (the spec's
  // List | DAG toggle maps onto the existing view switcher).
  { id: 'dag', icon: Network, labelKey: 'dag.toggleDag' },
];

interface TasksPageProps {
  onNavigate: (route: KoboRoute) => void;
}

export function TasksPage({ onNavigate }: TasksPageProps) {
  const { t } = useTranslation();
  const {
    state: {
      activeProjectId,
      archiveScope,
      credentialKind,
      tasksPageTasks,
      filteredTasksPageTasks,
      tasksPageView,
      searchText,
      statusFilter,
    },
    actions,
    meta: { capabilities },
  } = useWorkshop();

  const [unroutableOnly, setUnroutableOnly] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('filter') === 'unroutable',
  );
  const visibleTasks = useMemo(
    () =>
      unroutableOnly
        ? filteredTasksPageTasks.filter(
            (task) => task.status === 'ready' && task.unroutableNotifiedAt,
          )
        : filteredTasksPageTasks,
    [unroutableOnly, filteredTasksPageTasks],
  );
  const visibleTreeTasks = useMemo(
    () =>
      unroutableOnly
        ? tasksPageTasks.filter((task) => task.status === 'ready' && task.unroutableNotifiedAt)
        : tasksPageTasks,
    [unroutableOnly, tasksPageTasks],
  );

  const isDag = tasksPageView === 'dag';
  const emptyMessage =
    tasksPageTasks.length === 0
      ? t(`tasksPage.empty.${archiveScope}`)
      : t('tasksPage.empty.filtered');

  return (
    <div className="min-h-dvh bg-stone-950 text-stone-100">
      <WorkspaceHeader.Root>
        <WorkspaceHeader.TopBar>
          <WorkspaceHeader.Brand />
          <WorkspaceHeader.PrimaryActions />
        </WorkspaceHeader.TopBar>
        <WorkspaceHeader.Nav currentRoute="/tasks" onNavigate={onNavigate} />
        <WorkspaceHeader.Controls>
          <WorkspaceHeader.ProjectSwitcher />
          <WorkspaceHeader.LanguageSwitcher />
          <WorkspaceHeader.ModalTriggers />
        </WorkspaceHeader.Controls>
      </WorkspaceHeader.Root>

      <main
        aria-label={t('tasksPage.ariaLabel')}
        className="mx-auto max-w-7xl space-y-4 px-3 pb-8 pt-4 sm:space-y-5 sm:px-6 sm:pt-6"
      >
        <WorkspaceErrorBanner />

        <section
          data-tour-id="tasks-toolbar"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-3"
        >
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-amber-100 sm:text-lg">
                {t('tasksPage.heading')}
              </h2>
              {!isDag ? (
                <span className="rounded-full border border-stone-700 bg-stone-950 px-2 py-0.5 font-mono text-xs text-stone-300">
                  {t('tasksPage.count', { count: filteredTasksPageTasks.length })}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-stone-400">{t('tasksPage.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {credentialKind !== 'viewer' ? (
              <button
                type="button"
                onClick={() => actions.openModal('blueprints')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-600/70 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                {t('blueprints.newFromBlueprint')}
              </button>
            ) : null}
            {!isDag ? (
              <div
                role="tablist"
                aria-label={t('tasksPage.archiveScopeAria')}
                className="inline-flex rounded-lg border border-stone-700 bg-stone-950 p-0.5 text-xs"
              >
                {TASK_ARCHIVE_FILTERS.map((scope: TaskArchiveFilter) => {
                  const selected = archiveScope === scope;
                  return (
                    <button
                      key={scope}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => actions.setArchiveScope(scope)}
                      className={`rounded-md px-2.5 py-1 transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                        selected
                          ? 'bg-amber-600 font-semibold text-stone-950'
                          : 'text-stone-300 hover:text-white'
                      }`}
                    >
                      {t(`tasksPage.scopes.${scope}`)}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div
              role="group"
              aria-label={t('tasksPage.viewModeAria')}
              className="inline-flex rounded-lg border border-stone-700 bg-stone-950 p-0.5 text-xs"
            >
              {TASKS_VIEW_OPTIONS.map(({ id, icon: Icon, labelKey }) => {
                const active = tasksPageView === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => actions.setTasksPageView(id)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                      active
                        ? 'bg-amber-600 font-semibold text-stone-950'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t(labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {!isDag ? (
          <div className="flex flex-wrap items-center gap-2">
            <TaskFilterBar />
            <button
              type="button"
              aria-pressed={unroutableOnly}
              onClick={() => setUnroutableOnly((v) => !v)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                unroutableOnly
                  ? 'border-amber-500 bg-amber-600 text-stone-950'
                  : 'border-amber-700/60 bg-amber-950/40 text-amber-200'
              }`}
            >
              {t('task.routing.unroutableFilter')}
            </button>
          </div>
        ) : null}

        {!isDag && visibleTasks.length === 0 && (
          <div
            role="status"
            className="rounded-xl border border-stone-800 bg-stone-900/50 px-4 py-3 text-sm text-stone-300"
          >
            {emptyMessage}
          </div>
        )}

        {isDag ? (
          <TaskDagView projectId={activeProjectId} />
        ) : tasksPageView === 'tree' ? (
          <TaskTree
            tasks={visibleTreeTasks}
            searchText={searchText}
            statusFilter={statusFilter}
            canArchive={capabilities.canArchiveTask}
            canUnarchive={capabilities.canUnarchiveTask}
            onSelectTask={actions.openTask}
            onAddSubtask={actions.addSubtask}
            onArchiveTask={actions.archiveTask}
            onUnarchiveTask={actions.unarchiveTask}
          />
        ) : tasksPageView === 'kanban' ? (
          <KanbanBoard tasks={visibleTasks} onSelectTask={actions.openTask} />
        ) : (
          <TaskTable tasks={visibleTasks} onSelectTask={actions.openTask} />
        )}
      </main>
    </div>
  );
}

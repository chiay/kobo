import { useTranslation } from 'react-i18next';
import { TASK_STATUSES, type TaskStatus } from '@kobo/shared';
import { Search } from 'lucide-react';
import { KanbanBoard } from '../components/KanbanBoard';
import { TaskTable } from '../components/TaskTable';
import { WorkshopStage } from '../workshop/WorkshopStage';
import { useWorkshop } from './WorkshopContext';

export function WorkspaceErrorBanner() {
  const { t } = useTranslation();
  const {
    state: { errorMessage },
    actions: { dismissError },
  } = useWorkshop();

  return errorMessage ? (
    <div
      role="alert"
      className="flex items-center justify-between rounded-lg border border-rose-700/70 bg-rose-950/60 px-4 py-2.5 text-sm text-rose-200"
    >
      <span>{errorMessage}</span>
      <button type="button" onClick={dismissError} className="text-xs underline hover:text-white">
        {t('common.dismiss')}
      </button>
    </div>
  ) : null;
}

export function TaskFilterBar() {
  const { t } = useTranslation();
  const {
    state: { searchText, statusFilter },
    actions: { setSearchText, setStatusFilter },
  } = useWorkshop();

  return (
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
  );
}

export function SplitWorkspaceView({ onOpenAtelier }: { onOpenAtelier?: () => void } = {}) {
  const { state, actions } = useWorkshop();
  return (
    <>
      <WorkshopStage
        projection={state.sceneProjection}
        onSelectStation={actions.selectStation}
        onSelectArtisan={actions.selectArtisanFromStage}
        onOpenAtelier={onOpenAtelier}
      />
      <TaskFilterBar />
      <TaskTable tasks={state.filteredTasks} onSelectTask={actions.openTask} />
    </>
  );
}

export function StageWorkspaceView({ onOpenAtelier }: { onOpenAtelier?: () => void } = {}) {
  const { state, actions } = useWorkshop();
  return (
    <WorkshopStage
      projection={state.sceneProjection}
      expanded
      onSelectStation={actions.selectStation}
      onSelectArtisan={actions.selectArtisanFromStage}
      onOpenAtelier={onOpenAtelier}
    />
  );
}

export function KanbanWorkspaceView() {
  const { state, actions } = useWorkshop();
  return (
    <>
      <TaskFilterBar />
      <KanbanBoard tasks={state.filteredTasks} onSelectTask={actions.openTask} />
    </>
  );
}

export function TableWorkspaceView() {
  const { state, actions } = useWorkshop();
  return (
    <>
      <TaskFilterBar />
      <TaskTable tasks={state.filteredTasks} onSelectTask={actions.openTask} />
    </>
  );
}

export function ActiveWorkspaceView({ onOpenAtelier }: { onOpenAtelier?: () => void } = {}) {
  const {
    state: { viewMode },
  } = useWorkshop();

  switch (viewMode) {
    case 'stage':
      return <StageWorkspaceView onOpenAtelier={onOpenAtelier} />;
    case 'kanban':
      return <KanbanWorkspaceView />;
    case 'table':
      return <TableWorkspaceView />;
    case 'split':
    default:
      return <SplitWorkspaceView onOpenAtelier={onOpenAtelier} />;
  }
}

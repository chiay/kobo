import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { TaskRoutingBadges } from './TaskRoutingBadges';
import type { Task, TaskStatus } from '@kobo/shared';

interface KanbanColumnDef {
  id: 'pending' | 'ready' | 'in_progress' | 'awaiting_review' | 'completed' | 'closed';
  accentClass: string;
}

const KANBAN_COLUMNS: KanbanColumnDef[] = [
  {
    id: 'pending',
    accentClass: 'border-stone-700',
  },
  {
    id: 'ready',
    accentClass: 'border-emerald-700/60',
  },
  {
    id: 'in_progress',
    accentClass: 'border-sky-700/60',
  },
  {
    id: 'awaiting_review',
    accentClass: 'border-amber-500/80 bg-amber-950/20',
  },
  {
    id: 'completed',
    accentClass: 'border-teal-700/60',
  },
  {
    id: 'closed',
    accentClass: 'border-rose-800/50',
  },
];

const STATUS_TO_COLUMN: Record<TaskStatus, KanbanColumnDef['id']> = {
  pending: 'pending',
  ready: 'ready',
  in_progress: 'in_progress',
  awaiting_review: 'awaiting_review',
  completed: 'completed',
  failed: 'closed',
  cancelled: 'closed',
};

interface KanbanBoardProps {
  tasks: Task[];
  onSelectTask: (taskId: string) => void;
}

export function KanbanBoard({ tasks, onSelectTask }: KanbanBoardProps) {
  const { t } = useTranslation();

  const tasksByColumn = useMemo(() => {
    const buckets: Record<KanbanColumnDef['id'], Task[]> = {
      pending: [],
      ready: [],
      in_progress: [],
      awaiting_review: [],
      completed: [],
      closed: [],
    };
    for (const task of tasks) {
      buckets[STATUS_TO_COLUMN[task.status]].push(task);
    }
    return buckets;
  }, [tasks]);

  return (
    <div
      aria-label={t('kanban.ariaLabel')}
      className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6"
    >
      {KANBAN_COLUMNS.map((col) => {
        const colTasks = tasksByColumn[col.id];
        const label = t(`kanban.columns.${col.id}`);
        return (
          <section
            key={col.id}
            aria-label={t('kanban.columnAria', { label })}
            className={`flex min-h-64 flex-col rounded-xl border bg-stone-900/60 p-3 ${col.accentClass}`}
          >
            <header className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-300">
                {label}
              </h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 font-mono text-xs text-stone-300">
                {colTasks.length}
              </span>
            </header>

            <div className="flex flex-1 flex-col gap-2">
              {colTasks.length === 0 ? (
                <p className="py-6 text-center text-xs text-stone-600">{t('kanban.empty')}</p>
              ) : (
                colTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task.id)}
                    className="rounded-lg border border-stone-800 bg-stone-950/80 p-2.5 text-left transition hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400 [content-visibility:auto] [contain-intrinsic-size:auto_84px]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-medium text-stone-100">{task.title}</span>
                      <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        {t(`priority.${task.priority}`)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-400">
                      {task.assigneeId && (
                        <span className="rounded bg-sky-950/70 px-1.5 py-0.5 font-mono text-sky-300">
                          @{task.assigneeId}
                        </span>
                      )}
                      {task.requireReview && (
                        <span className="rounded bg-amber-950/80 px-1.5 py-0.5 text-amber-300">
                          {t('kanban.reviewBadge')}
                        </span>
                      )}
                      <TaskRoutingBadges task={task} />
                      {task.requiredCapabilities.map((c) => (
                        <span key={c} className="rounded bg-stone-800 px-1.5 py-0.5 font-mono">
                          {c}
                        </span>
                      ))}
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

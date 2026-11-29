import { TASK_PRIORITY_LABELS, type Task, type TaskStatus } from '@kobo/shared';

interface KanbanColumnDef {
  id: string;
  label: string;
  statuses: TaskStatus[];
  accentClass: string;
}

const KANBAN_COLUMNS: KanbanColumnDef[] = [
  {
    id: 'pending',
    label: 'Pending',
    statuses: ['pending'],
    accentClass: 'border-stone-700',
  },
  {
    id: 'ready',
    label: 'Ready Pool',
    statuses: ['ready'],
    accentClass: 'border-emerald-700/60',
  },
  {
    id: 'in_progress',
    label: 'Workbenches',
    statuses: ['in_progress'],
    accentClass: 'border-sky-700/60',
  },
  {
    id: 'awaiting_review',
    label: 'Review Counter',
    statuses: ['awaiting_review'],
    accentClass: 'border-amber-500/80 bg-amber-950/20',
  },
  {
    id: 'completed',
    label: 'Completed',
    statuses: ['completed'],
    accentClass: 'border-teal-700/60',
  },
  {
    id: 'closed',
    label: 'Failed / Cancelled',
    statuses: ['failed', 'cancelled'],
    accentClass: 'border-rose-800/50',
  },
];

interface KanbanBoardProps {
  tasks: Task[];
  onSelectTask: (taskId: string) => void;
}

export function KanbanBoard({ tasks, onSelectTask }: KanbanBoardProps) {
  return (
    <div
      aria-label="Workshop Kanban Board"
      className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6"
    >
      {KANBAN_COLUMNS.map((col) => {
        const colTasks = tasks.filter((t) => col.statuses.includes(t.status));
        return (
          <section
            key={col.id}
            aria-label={`${col.label} column`}
            className={`flex min-h-64 flex-col rounded-xl border bg-stone-900/60 p-3 ${col.accentClass}`}
          >
            <header className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-300">
                {col.label}
              </h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 font-mono text-xs text-stone-300">
                {colTasks.length}
              </span>
            </header>

            <div className="flex flex-1 flex-col gap-2">
              {colTasks.length === 0 ? (
                <p className="py-6 text-center text-xs text-stone-600">Empty</p>
              ) : (
                colTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onSelectTask(task.id)}
                    className="rounded-lg border border-stone-800 bg-stone-950/80 p-2.5 text-left transition hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-medium text-stone-100">{task.title}</span>
                      <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        {TASK_PRIORITY_LABELS[task.priority]}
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
                          review
                        </span>
                      )}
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

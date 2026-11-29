import { useId, useMemo, useState } from 'react';
import {
  TASK_PRIORITY_LABELS,
  type Task,
  type TaskStatus,
} from '@kobo/shared';

type SortColumn = 'title' | 'status' | 'priority' | 'updatedAt';
type SortDirection = 'ascending' | 'descending';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const STATUS_BADGE_STYLES: Record<TaskStatus, string> = {
  pending: 'bg-stone-800 text-stone-300 border-stone-700',
  ready: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60',
  in_progress: 'bg-sky-950/70 text-sky-300 border-sky-700/60',
  awaiting_review: 'bg-amber-950/80 text-amber-300 border-amber-500/70',
  completed: 'bg-teal-950/70 text-teal-300 border-teal-700/60',
  failed: 'bg-rose-950/70 text-rose-300 border-rose-700/60',
  cancelled: 'bg-stone-900 text-stone-500 border-stone-800',
};

interface TaskTableProps {
  tasks: Task[];
  onSelectTask: (taskId: string) => void;
}

export function TaskTable({ tasks, onSelectTask }: TaskTableProps) {
  const captionId = useId();
  const [sortCol, setSortCol] = useState<SortColumn>('priority');
  const [sortDir, setSortDir] = useState<SortDirection>('descending');
  const [announcement, setAnnouncement] = useState('');

  const sortedTasks = useMemo(() => {
    const factor = sortDir === 'ascending' ? 1 : -1;
    return [...tasks].sort((a, b) => {
      if (sortCol === 'priority') return factor * (a.priority - b.priority);
      if (sortCol === 'updatedAt') {
        return factor * (Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
      }
      if (sortCol === 'status') return factor * collator.compare(a.status, b.status);
      return factor * collator.compare(a.title, b.title);
    });
  }, [tasks, sortCol, sortDir]);

  const handleSort = (col: SortColumn, label: string) => {
    const nextDir: SortDirection =
      sortCol === col && sortDir === 'ascending' ? 'descending' : 'ascending';
    setSortCol(col);
    setSortDir(nextDir);
    setAnnouncement(`Sorted by ${label}, ${nextDir}, ${tasks.length} rows`);
  };

  const renderSortHeader = (col: SortColumn, label: string) => (
    <th
      scope="col"
      aria-sort={sortCol === col ? sortDir : undefined}
      className="border-b border-stone-800 bg-stone-900/95 align-middle text-left text-xs font-semibold uppercase tracking-wider text-stone-400"
    >
      <button
        type="button"
        onClick={() => handleSort(col, label)}
        className="flex min-h-10 w-full items-center justify-start gap-1.5 whitespace-nowrap px-4 py-2.5 text-left hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400"
      >
        <span>{label}</span>
        {sortCol === col && (
          <span aria-hidden="true" className="text-amber-400">
            {sortDir === 'ascending' ? '▲' : '▼'}
          </span>
        )}
      </button>
    </th>
  );

  return (
    <div className="rounded-xl border border-stone-800 bg-stone-900/60">
      <div role="status" className="visually-hidden">
        {announcement}
      </div>
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        className="table-wrapper"
      >
        <table className="kobo-table text-sm">
          <caption id={captionId} className="visually-hidden">
            Kobo Workshop Task Pool
          </caption>
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[14%]" />
            <col className="w-[11%]" />
            <col className="w-[21%]" />
            <col className="w-[10%]" />
            <col className="w-[14%]" />
          </colgroup>
          <thead>
            <tr>
              {renderSortHeader('title', 'Task')}
              {renderSortHeader('status', 'Status')}
              {renderSortHeader('priority', 'Priority')}
              <th
                scope="col"
                className="h-10 whitespace-nowrap border-b border-stone-800 bg-stone-900/95 px-4 py-2.5 align-middle text-left text-xs font-semibold uppercase tracking-wider text-stone-400"
              >
                Capabilities &amp; Tags
              </th>
              <th
                scope="col"
                className="h-10 whitespace-nowrap border-b border-stone-800 bg-stone-900/95 px-4 py-2.5 align-middle text-left text-xs font-semibold uppercase tracking-wider text-stone-400"
              >
                Assignee
              </th>
              {renderSortHeader('updatedAt', 'Updated')}
            </tr>
          </thead>
          <tbody>
            {sortedTasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                  No tasks match the current filters. Add a task to the workshop pool.
                </td>
              </tr>
            ) : (
              sortedTasks.map((task) => {
                const hasBadges = task.requiredCapabilities.length > 0 || task.tags.length > 0;
                return (
                  <tr
                    key={task.id}
                    className="transition-colors hover:bg-stone-800/40"
                  >
                    <th
                      scope="row"
                      className="px-4 py-3 align-middle text-left font-medium text-stone-100"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTask(task.id)}
                        className="inline-flex min-h-0 min-w-0 items-center text-left hover:text-amber-300 focus-visible:outline-2 focus-visible:outline-amber-400"
                      >
                        {task.title}
                      </button>
                    </th>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_STYLES[task.status]}`}
                      >
                        {task.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left text-stone-300">
                      {TASK_PRIORITY_LABELS[task.priority]}
                    </td>
                    <td className="px-4 py-3 align-middle text-left">
                      {hasBadges ? (
                        <div className="flex flex-wrap gap-1">
                          {task.requiredCapabilities.map((cap) => (
                            <span
                              key={`cap-${cap}`}
                              className="rounded bg-amber-950/60 px-1.5 py-0.5 font-mono text-xs text-amber-300"
                            >
                              @{cap}
                            </span>
                          ))}
                          {task.tags.map((tag) => (
                            <span
                              key={`tag-${tag}`}
                              className="rounded bg-stone-800 px-1.5 py-0.5 text-xs text-stone-300"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-stone-500">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left font-mono text-xs text-stone-400">
                      {task.assigneeId ?? '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left text-xs text-stone-400">
                      <time dateTime={task.updatedAt}>
                        {new Date(task.updatedAt).toLocaleString()}
                      </time>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

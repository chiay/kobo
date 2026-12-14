import { useId, useMemo, useState, type CSSProperties } from 'react';
import { TaskRoutingBadges } from './TaskRoutingBadges';
import { useTranslation } from 'react-i18next';
import type { Task, TaskStatus } from '@kobo/shared';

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
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const captionId = useId();
  const [sortCol, setSortCol] = useState<SortColumn>('priority');
  const [sortDir, setSortDir] = useState<SortDirection>('descending');
  const [announcement, setAnnouncement] = useState('');

  const sortedTasks = useMemo(() => {
    const factor = sortDir === 'ascending' ? 1 : -1;
    if (sortCol === 'updatedAt') {
      const parsedTime = new Map<string, number>();
      for (const task of tasks) {
        parsedTime.set(task.id, Date.parse(task.updatedAt));
      }
      return [...tasks].sort(
        (a, b) => factor * ((parsedTime.get(a.id) ?? 0) - (parsedTime.get(b.id) ?? 0)),
      );
    }
    return [...tasks].sort((a, b) => {
      if (sortCol === 'priority') return factor * (a.priority - b.priority);
      if (sortCol === 'status') return factor * collator.compare(a.status, b.status);
      return factor * collator.compare(a.title, b.title);
    });
  }, [tasks, sortCol, sortDir]);

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: 'short',
        timeStyle: 'medium',
      }),
    [locale],
  );

  const handleSort = (col: SortColumn, label: string) => {
    const nextDir: SortDirection =
      sortCol === col && sortDir === 'ascending' ? 'descending' : 'ascending';
    setSortCol(col);
    setSortDir(nextDir);
    setAnnouncement(
      t('table.sortedAnnouncement', {
        label,
        direction: t(`table.sortDirection.${nextDir}`),
        count: tasks.length,
      }),
    );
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

  const tableLabelStyle = {
    '--label-2': JSON.stringify(t('table.status')),
    '--label-3': JSON.stringify(t('table.priority')),
    '--label-4': JSON.stringify(t('table.specsShort')),
    '--label-5': JSON.stringify(t('table.assignee')),
    '--label-6': JSON.stringify(t('table.updated')),
  } as CSSProperties;

  return (
    <div className="rounded-xl border border-stone-800 bg-stone-900/60">
      <div role="status" className="visually-hidden">
        {announcement}
      </div>
      <div tabIndex={0} role="region" aria-labelledby={captionId} className="table-wrapper">
        <table className="kobo-table text-sm" style={tableLabelStyle}>
          <caption id={captionId} className="visually-hidden">
            {t('table.caption')}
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
              {renderSortHeader('title', t('table.task'))}
              {renderSortHeader('status', t('table.status'))}
              {renderSortHeader('priority', t('table.priority'))}
              <th
                scope="col"
                className="h-10 whitespace-nowrap border-b border-stone-800 bg-stone-900/95 px-4 py-2.5 align-middle text-left text-xs font-semibold uppercase tracking-wider text-stone-400"
              >
                {t('table.specs')}
              </th>
              <th
                scope="col"
                className="h-10 whitespace-nowrap border-b border-stone-800 bg-stone-900/95 px-4 py-2.5 align-middle text-left text-xs font-semibold uppercase tracking-wider text-stone-400"
              >
                {t('table.assignee')}
              </th>
              {renderSortHeader('updatedAt', t('table.updated'))}
            </tr>
          </thead>
          <tbody>
            {sortedTasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                  {t('table.empty')}
                </td>
              </tr>
            ) : (
              sortedTasks.map((task) => {
                const hasBadges =
                  task.requiredCapabilities.length > 0 ||
                  task.tags.length > 0 ||
                  task.budgetUsd != null ||
                  Boolean(task.unroutableNotifiedAt);
                return (
                  <tr key={task.id} className="transition-colors hover:bg-stone-800/40">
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
                        {t(`status.${task.status}`)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left text-stone-300">
                      {t(`priority.${task.priority}`)}
                    </td>
                    <td className="px-4 py-3 align-middle text-left">
                      {hasBadges ? (
                        <div className="flex flex-wrap gap-1">
                          <TaskRoutingBadges task={task} />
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
                        <span className="text-xs text-stone-500">{t('common.none')}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left font-mono text-xs text-stone-400">
                      {task.assigneeId ?? t('common.none')}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle text-left text-xs text-stone-400">
                      <time dateTime={task.updatedAt}>
                        {dateFormatter.format(new Date(task.updatedAt))}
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

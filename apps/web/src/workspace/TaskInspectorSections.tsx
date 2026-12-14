import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TaskDetail } from '@kobo/shared';
import { useWorkshop } from './WorkshopContext';

export function TaskOutcomeCallouts({ task }: { task: TaskDetail }) {
  const { t } = useTranslation();

  return (
    <>
      {task.result ? (
        <div className="rounded-lg border border-teal-800/70 bg-teal-950/30 p-3 text-xs">
          <p className="font-semibold text-teal-300">{t('taskDetail.completionResult')}</p>
          <p className="mt-1 text-stone-200">{task.result.summary}</p>
        </div>
      ) : null}

      {task.failureReason ? (
        <div className="rounded-lg border border-rose-800/70 bg-rose-950/30 p-3 text-xs">
          <p className="font-semibold text-rose-300">{t('taskDetail.failureReason')}</p>
          <p className="mt-1 text-stone-200">{task.failureReason}</p>
        </div>
      ) : null}
    </>
  );
}

export function TaskSubtasksSection({ task }: { task: TaskDetail }) {
  const { t } = useTranslation();
  const {
    actions: { openTask, addSubtask },
  } = useWorkshop();
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const isArchived = Boolean(task.archivedAt);

  const handleAddSubtask = async (e: FormEvent) => {
    e.preventDefault();
    if (isArchived || !subtaskTitle.trim()) return;
    const ok = await addSubtask(task.id, task.projectId, subtaskTitle.trim());
    if (ok) setSubtaskTitle('');
  };

  return (
    <section className="border-t border-stone-800 pt-4">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
        {t('taskDetail.subtasksHeading', {
          completed: task.subtaskRollup.completed,
          total: task.subtaskRollup.total,
        })}
      </h2>
      {task.subtasks.length > 0 ? (
        <ul className="mb-3 space-y-1.5 text-xs">
          {task.subtasks.map((sub) => (
            <li
              key={sub.id}
              className="flex items-center justify-between rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2"
            >
              <button
                type="button"
                onClick={() => void openTask(sub.id)}
                className="text-left text-stone-200 hover:text-amber-300"
              >
                {sub.title}
              </button>
              <div className="flex items-center gap-2">
                {sub.archivedAt ? (
                  <span className="rounded border border-amber-700/60 bg-amber-950/40 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                    {t('taskDetail.archivedBadge')}
                  </span>
                ) : null}
                <span className="font-mono text-stone-400">{t(`status.${sub.status}`)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={handleAddSubtask} className="flex gap-2">
        <label htmlFor="new-subtask-title" className="visually-hidden">
          {t('taskDetail.newSubtaskLabel')}
        </label>
        <input
          id="new-subtask-title"
          type="text"
          disabled={isArchived}
          placeholder={t('taskDetail.newSubtaskPlaceholder')}
          value={subtaskTitle}
          onChange={(e) => setSubtaskTitle(e.target.value)}
          className="flex-1 rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={isArchived}
          className="rounded-lg border border-amber-600/60 bg-amber-950/50 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t('taskDetail.addSubtaskBtn')}
        </button>
      </form>
    </section>
  );
}

export function TaskActivitySection({ task }: { task: TaskDetail }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const timeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeStyle: 'medium',
      }),
    [locale],
  );

  return (
    <section className="border-t border-stone-800 pt-4">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
        {t('taskDetail.activityLogHeading')}
      </h2>
      <ul className="space-y-2 text-xs">
        {task.activities.map((act) => (
          <li
            key={act.id}
            className="rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2 [content-visibility:auto] [contain-intrinsic-size:auto_64px]"
          >
            <div className="flex items-center justify-between text-stone-400">
              <span className="font-mono text-amber-300">
                {act.actorId} ({t(`activityKind.${act.kind}`)})
              </span>
              <time dateTime={act.createdAt}>{timeFormatter.format(new Date(act.createdAt))}</time>
            </div>
            <p className="mt-1 text-stone-200">{act.message}</p>
            {act.usage ? (
              <span className="mt-1 inline-block rounded bg-stone-800 px-1.5 py-0.5 font-mono text-[11px] text-amber-200">
                {act.usage.model} · {act.usage.inputTokens + act.usage.outputTokens} tok
                {act.usage.costUsd !== undefined ? ` · $${act.usage.costUsd.toFixed(4)}` : ''}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

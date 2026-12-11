import { useTranslation } from 'react-i18next';
import type { Task } from '@kobo/shared';

export function TaskRoutingBadges({ task }: { task: Task }) {
  const { t } = useTranslation();
  const spent = task.usageTotals?.totalCostUsd ?? 0;
  return (
    <>
      {task.status === 'ready' && task.unroutableNotifiedAt ? (
        <span className="shrink-0 rounded border border-amber-700/60 bg-amber-950/60 px-1.5 py-0.5 text-[11px] text-amber-200">
          {t('task.routing.noMatchingArtisan')}
        </span>
      ) : null}
      {task.budgetUsd !== null && task.budgetUsd !== undefined ? (
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] ${
            spent >= task.budgetUsd ? 'bg-rose-950/70 text-rose-300' : 'bg-stone-800 text-stone-300'
          }`}
        >
          ${spent.toFixed(2)} / ${task.budgetUsd.toFixed(2)}
        </span>
      ) : null}
    </>
  );
}

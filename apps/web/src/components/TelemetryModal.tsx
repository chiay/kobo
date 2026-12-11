import { useTranslation } from 'react-i18next';
import type { ProjectTelemetrySummary } from '@kobo/shared';
import { WideModalDialog } from './ModalDialog';

interface TelemetryModalProps {
  open: boolean;
  telemetry: ProjectTelemetrySummary | null;
  onClose: () => void;
  onSelectTask: (taskId: string) => void;
}

function fmtUsd(v: number): string {
  return `$${v.toFixed(2)}`;
}

export function TelemetryModal({ open, telemetry, onClose, onSelectTask }: TelemetryModalProps) {
  const { t } = useTranslation();
  const usage = telemetry?.usage;
  const models = usage
    ? Object.entries(usage.byModel).sort((a, b) => b[1].costUsd - a[1].costUsd)
    : [];
  const maxModelCost = models[0]?.[1].costUsd ?? 0;
  const artisans = telemetry
    ? Object.entries(telemetry.byArtisan).sort((a, b) => b[1].costUsd - a[1].costUsd)
    : [];

  return (
    <WideModalDialog open={open} title={t('telemetry.title')} onClose={onClose}>
      {!telemetry || !usage ? (
        <p className="text-sm text-stone-400">{t('telemetry.loading')}</p>
      ) : (
        <div className="space-y-5">
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              [t('telemetry.totalSpend'), fmtUsd(usage.totalCostUsd)],
              [
                t('telemetry.tokens'),
                `${usage.totalInputTokens.toLocaleString()} / ${usage.totalOutputTokens.toLocaleString()}`,
              ],
              [
                t('telemetry.completedFailed'),
                `${telemetry.taskCounts.completed} / ${telemetry.taskCounts.failed}`,
              ],
              [t('telemetry.retries'), String(telemetry.totalRetries)],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-lg border border-stone-800 bg-stone-950 px-3 py-2"
              >
                <div className="text-[11px] uppercase tracking-wide text-stone-400">{label}</div>
                <div className="font-mono text-base text-amber-100">{value}</div>
              </div>
            ))}
          </section>

          {telemetry.budgetExceededTaskIds.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-semibold text-rose-300">
                {t('task.budget.exceeded')}
              </h2>
              <div className="flex flex-wrap gap-2">
                {telemetry.budgetExceededTaskIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectTask(id)}
                    className="rounded-full border border-rose-700/70 bg-rose-950/60 px-2.5 py-1 font-mono text-xs text-rose-200"
                  >
                    #{id.slice(-6)}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="mb-2 text-sm font-semibold text-amber-100">{t('telemetry.byModel')}</h2>
            {models.length === 0 ? (
              <p className="text-sm text-stone-400">{t('telemetry.empty')}</p>
            ) : (
              <ul className="space-y-2">
                {models.map(([model, stats]) => (
                  <li key={model} className="text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="font-mono text-stone-200">{model}</span>
                      <span className="font-mono text-stone-300">
                        {fmtUsd(stats.costUsd)} · {stats.calls} ·{' '}
                        {(stats.inputTokens + stats.outputTokens).toLocaleString()} tok
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded bg-stone-800">
                      <div
                        className="h-full rounded bg-amber-500"
                        style={{
                          width: `${maxModelCost > 0 ? Math.max(2, (stats.costUsd / maxModelCost) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-sm font-semibold text-amber-100">
              {t('telemetry.byArtisan')}
            </h2>
            {artisans.length === 0 ? (
              <p className="text-sm text-stone-400">{t('telemetry.empty')}</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-stone-400">
                  <tr>
                    <th className="py-1">Artisan</th>
                    <th>{t('telemetry.completed')}</th>
                    <th>{t('telemetry.failed')}</th>
                    <th>{t('telemetry.totalSpend')}</th>
                  </tr>
                </thead>
                <tbody>
                  {artisans.map(([id, row]) => (
                    <tr key={id} className="border-t border-stone-800">
                      <td className="py-1.5 font-mono text-stone-200">@{row.handle}</td>
                      <td>{row.completedTasks}</td>
                      <td>{row.failedTasks}</td>
                      <td className="font-mono">{fmtUsd(row.costUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </WideModalDialog>
  );
}

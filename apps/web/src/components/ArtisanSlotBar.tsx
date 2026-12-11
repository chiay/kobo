import { useTranslation } from 'react-i18next';
import type { Artisan } from '@kobo/shared';

interface ArtisanSlotBarProps {
  artisan: Artisan;
  onChangeMax?: (artisan: Artisan, maxConcurrentTasks: number) => void;
}

export function ArtisanSlotBar({ artisan, onChangeMax }: ArtisanSlotBarProps) {
  const { t } = useTranslation();
  const max = artisan.maxConcurrentTasks ?? 1;
  const active = artisan.activeTaskIds?.length ?? (artisan.currentTaskId ? 1 : 0);
  const atCap = active >= max;
  return (
    <div className="flex items-center gap-2" aria-label={t('artisan.concurrency.slots')}>
      <div className="flex gap-1" aria-hidden="true">
        {Array.from({ length: max }, (_, i) => (
          <span
            key={i}
            className={`h-2.5 w-5 rounded-sm ${
              i < active ? (atCap ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-stone-700'
            }`}
          />
        ))}
      </div>
      <span className={`font-mono text-xs ${atCap ? 'text-amber-300' : 'text-stone-300'}`}>
        {active}/{max}
        {atCap ? ` · ${t('artisan.concurrency.capReached')}` : ''}
      </span>
      {onChangeMax && (
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            aria-label={`${t('artisan.concurrency.maxTasks')} -`}
            disabled={max <= 1}
            onClick={() => onChangeMax(artisan, Math.max(1, max - 1))}
            className="rounded border border-stone-700 px-1.5 text-xs text-stone-200 disabled:opacity-40"
          >
            −
          </button>
          <button
            type="button"
            aria-label={`${t('artisan.concurrency.maxTasks')} +`}
            disabled={max >= 20}
            onClick={() => onChangeMax(artisan, Math.min(20, max + 1))}
            className="rounded border border-stone-700 px-1.5 text-xs text-stone-200 disabled:opacity-40"
          >
            +
          </button>
        </span>
      )}
    </div>
  );
}

import { Compass, Map } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ModalDialog } from '../components/ModalDialog';
import { useTour } from './TourProvider';

export function WorkshopTourDialog() {
  const { t } = useTranslation();
  const { phase, promptMode, closeLauncher, startTour } = useTour();

  const isOpen = phase === 'prompt';
  const title =
    promptMode === 'relaunch' ? t('tour.launcher.relaunchTitle') : t('tour.launcher.title');

  return (
    <ModalDialog open={isOpen} title={title} onClose={closeLauncher}>
      <p className="text-sm leading-relaxed text-stone-300">{t('tour.launcher.subtitle')}</p>

      <div className="mt-4 grid gap-3">
        <button
          type="button"
          autoFocus
          data-tour-track="quick"
          onClick={() => startTour('quick')}
          className="group flex w-full items-start gap-3 rounded-lg border border-stone-700 bg-stone-950/70 p-4 text-left transition-colors hover:border-amber-400/70 hover:bg-stone-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Compass className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-amber-100">
                {t('tour.launcher.quickTitle')}
              </span>
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-200">
                {t('tour.launcher.quickBadge')}
              </span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-stone-300">
              {t('tour.launcher.quickDescription')}
            </span>
          </span>
        </button>

        <button
          type="button"
          data-tour-track="full"
          onClick={() => startTour('full')}
          className="group flex w-full items-start gap-3 rounded-lg border border-stone-700 bg-stone-950/70 p-4 text-left transition-colors hover:border-amber-400/70 hover:bg-stone-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-stone-600 bg-stone-800/80 text-stone-200 group-hover:border-amber-500/30 group-hover:bg-amber-500/10 group-hover:text-amber-300">
            <Map className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-amber-100">
                {t('tour.launcher.fullTitle')}
              </span>
              <span className="rounded-full border border-stone-600 bg-stone-800 px-2 py-0.5 text-xs font-medium text-stone-200">
                {t('tour.launcher.fullBadge')}
              </span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-stone-300">
              {t('tour.launcher.fullDescription')}
            </span>
          </span>
        </button>
      </div>

      <div className="mt-5 flex justify-end border-t border-stone-800 pt-4">
        <button
          type="button"
          onClick={closeLauncher}
          className="rounded-md border border-stone-700 bg-stone-800/80 px-3.5 py-1.5 text-sm font-medium text-stone-200 transition-colors hover:border-stone-600 hover:bg-stone-700 hover:text-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          {promptMode === 'first-visit' ? t('tour.launcher.skip') : t('tour.launcher.close')}
        </button>
      </div>
    </ModalDialog>
  );
}

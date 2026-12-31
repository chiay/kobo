import { useState } from 'react';
import { Archive, History, Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WorkshopStation } from '@kobo/shared';
import { ArtisanPortrait } from '../components/ArtisanPortrait';
import { ReplayTransportBar } from '../components/ReplayTransportBar';
import { SoundscapeControls } from '../components/SoundscapeControls';
import { useWorkshop } from '../workspace/WorkshopContext';
import type { StageHitTarget } from './hitTest';
import type { ClearShelfNotice } from '../workspace/WorkshopContext';
import type { WorkshopSceneProjection } from './sceneProjection';
import { WorkshopCanvas2D } from './WorkshopCanvas2D';

interface WorkshopStageProps {
  projection: WorkshopSceneProjection;
  expanded?: boolean;
  canClearShelf?: boolean;
  isClearingShelf?: boolean;
  clearShelfNotice?: ClearShelfNotice | null;
  onClearShelf?: () => void;
  onDismissClearShelfNotice?: () => void;
  onSelectStation: (station: WorkshopStation) => void;
  onSelectArtisan: (artisanId: string, activeTaskId: string | null) => void;
  onOpenAtelier?: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export function WorkshopStage({
  projection,
  expanded = false,
  canClearShelf = false,
  isClearingShelf = false,
  clearShelfNotice = null,
  onClearShelf,
  onDismissClearShelfNotice,
  onSelectStation,
  onSelectArtisan,
  onOpenAtelier,
}: WorkshopStageProps) {
  const { t, i18n } = useTranslation();
  const { state, actions } = useWorkshop();
  const replay = state.replay;
  const isJa = (i18n.resolvedLanguage || 'en') === 'ja';
  const [zoom, setZoom] = useState(1);
  const [resetCameraToken, setResetCameraToken] = useState(0);

  const handleZoomIn = () => {
    setZoom((prev) => Math.min(MAX_ZOOM, Number((prev + 0.5).toFixed(2))));
  };

  const handleZoomOut = () => {
    setZoom((prev) => Math.max(MIN_ZOOM, Number((prev - 0.5).toFixed(2))));
  };

  const handleResetCamera = () => {
    setResetCameraToken((n) => n + 1);
    setZoom(1);
  };

  const stationList = Object.values(projection.stations);

  const handleHitTarget = (target: StageHitTarget) => {
    switch (target.kind) {
      case 'artisan':
        onSelectArtisan(target.artisanId, target.activeTaskId);
        break;
      case 'task':
        void actions.openTask(target.taskId);
        break;
      case 'review_counter':
        onSelectStation('review_counter');
        break;
      case 'station':
        onSelectStation(target.station);
        break;
    }
  };

  return (
    <section
      aria-label={t('stage.ariaLabel')}
      data-tour-id="workshop-stage"
      className="overflow-hidden rounded-xl border border-stone-800 bg-stone-900/70 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-200">
            {t('stage.heading')}
          </h2>
          {projection.reviewLanternLit && (
            <button
              type="button"
              onClick={() => onSelectStation('review_counter')}
              className="rounded-full border border-amber-500/70 bg-amber-950/80 px-2 py-0.5 text-[11px] font-medium text-amber-300 transition hover:bg-amber-900/80 focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              {t('stage.reviewLanternLit', { count: projection.stations.review_counter.count })}
            </button>
          )}
        </div>

        <div className="flex max-w-full items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
          {stationList.map((st) => (
            <button
              key={st.id}
              type="button"
              data-tour-id={st.id === 'review_counter' ? 'review-counter' : undefined}
              onClick={() => onSelectStation(st.id)}
              className={`shrink-0 rounded-md border px-2 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                st.id === 'review_counter' && st.lanternLit
                  ? 'border-amber-500 bg-amber-950/70 text-amber-200'
                  : 'border-stone-700 bg-stone-950/80 text-stone-300 hover:border-amber-500/60'
              }`}
            >
              {t(`station.${st.id}`)}
              {!isJa && (
                <span className="hidden sm:inline">
                  {' '}
                  (<span lang="ja">{st.japaneseLabel}</span>)
                </span>
              )}
              : <strong className="font-mono">{st.count}</strong>
            </button>
          ))}
          <SoundscapeControls />
          {!replay.active && (
            <button
              type="button"
              disabled={replay.loading}
              onClick={() => void replay.enter()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-600/70 bg-amber-950/60 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40"
            >
              <History className="h-3 w-3" aria-hidden="true" />
              {replay.loading ? t('workshop.replay.loading') : t('workshop.replay.enter')}
            </button>
          )}
          {canClearShelf && onClearShelf && (
            <button
              type="button"
              disabled={isClearingShelf}
              onClick={onClearShelf}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-teal-600/70 bg-teal-950/60 px-2.5 py-1 text-xs font-medium text-teal-200 hover:bg-teal-900/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40"
            >
              <Archive className="h-3 w-3" aria-hidden="true" />
              {isClearingShelf ? t('stage.clearingShelf') : t('stage.clearShelf')}
            </button>
          )}
          {onOpenAtelier && (
            <button
              type="button"
              onClick={onOpenAtelier}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-600/70 bg-amber-950/60 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              <Maximize2 className="h-3 w-3" aria-hidden="true" />
              {t('stage.openAtelier')}
            </button>
          )}
        </div>
      </div>

      {clearShelfNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-800/60 bg-teal-950/35 px-3 py-2 text-xs text-teal-100 sm:px-4"
        >
          <span>
            {clearShelfNotice.skippedActiveParentCount > 0
              ? t('stage.clearShelfNoticeWithSkipped', {
                  count: clearShelfNotice.archivedCount,
                  skippedCount: clearShelfNotice.skippedActiveParentCount,
                })
              : t('stage.clearShelfNotice', { count: clearShelfNotice.archivedCount })}
          </span>
          {onDismissClearShelfNotice && (
            <button
              type="button"
              onClick={onDismissClearShelfNotice}
              className="text-xs text-teal-200 underline hover:text-white"
            >
              {t('common.dismiss')}
            </button>
          )}
        </div>
      )}

      <div className="relative">
        <WorkshopCanvas2D
          projection={projection}
          mode="stage"
          zoom={zoom}
          resetCameraToken={resetCameraToken}
          onSelectStation={onSelectStation}
          onSelectArtisan={onSelectArtisan}
          onHitTarget={handleHitTarget}
          className={expanded ? 'h-[420px] sm:h-[600px]' : 'h-[340px] sm:h-[480px]'}
        />

        {/* Camera Zoom / Reset Controls */}
        <div
          role="group"
          aria-label={t('stage.cameraControlsAria')}
          className="absolute right-2 top-2 flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-950/85 p-1 backdrop-blur"
        >
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label={t('stage.zoomInAria')}
            className="inline-flex items-center justify-center rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label={t('stage.zoomOutAria')}
            className="inline-flex items-center justify-center rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleResetCamera}
            aria-label={t('stage.resetCameraAria')}
            className="inline-flex items-center justify-center rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {replay.error && !replay.active && (
          <p
            role="alert"
            className="border-t border-rose-800/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-200 sm:px-4"
          >
            {t('workshop.replay.loadError')}
          </p>
        )}
        <ReplayTransportBar />

        {/* Accessible Artisan Floor Summary with Crisp Pixel Portraits */}
        {projection.artisans.length > 0 && (
          <div
            aria-label={t('stage.activeArtisansAria')}
            className="flex flex-wrap gap-2 border-t border-stone-800/80 bg-stone-950/90 px-3 py-2.5 sm:px-4"
          >
            {projection.artisans.map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => onSelectArtisan(art.id, art.activeTaskId)}
                className="flex items-center gap-2 rounded-lg border border-stone-800 bg-stone-900/90 px-2.5 py-1.5 text-left text-xs hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                <ArtisanPortrait config={art.spriteConfig} handle={art.handle} size={22} />
                <span className="font-medium text-stone-100">{art.name}</span>
                <span className="font-mono text-[11px] text-stone-400">
                  [{t(`animState.${art.animationState}`)}]
                </span>
                {art.speechBubble && (
                  <span className="max-w-44 truncate rounded bg-amber-950/80 px-1.5 py-0.5 text-[11px] text-amber-200 sm:max-w-52">
                    “{art.speechBubble}”
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

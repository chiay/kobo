import { useState } from 'react';
import { ArrowLeft, Crosshair, History, Minus, Plus, RotateCcw, Sparkles, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { resolveSpriteConfig, type WorkshopStation } from '@kobo/shared';
import { ArtisanPortrait } from '../components/ArtisanPortrait';
import { ReplayTransportBar } from '../components/ReplayTransportBar';
import { SoundscapeControls } from '../components/SoundscapeControls';
import type { StageHitTarget } from '../workshop/hitTest';
import type { PortraitExpression } from '../workshop/pixelPortraits';
import type { AtelierAmbiance } from '../workshop/pixelTileset';
import type { ProjectedArtisan } from '../workshop/sceneProjection';
import { WorkshopCanvas2D } from '../workshop/WorkshopCanvas2D';
import type { KoboRoute } from '../workspace/usePathnameRoute';
import { useWorkshop } from '../workspace/WorkshopContext';
import { WorkspaceHeader } from '../workspace/WorkspaceHeader';
import { DirectorToolbar } from './DirectorToolbar';
import { SpriteLoupePanel } from './SpriteLoupePanel';
import { useDirectorMode } from './useDirectorMode';

const AMBIANCE_OPTIONS: AtelierAmbiance[] = ['auto', 'morning', 'dusk', 'night', 'rain'];

interface AtelierPageProps {
  onBackToDashboard: () => void;
  onNavigate?: (route: KoboRoute) => void;
}

function expressionForArtisan(art: ProjectedArtisan): PortraitExpression {
  if (art.animationState === 'celebrating') return 'happy';
  if (art.animationState === 'crafting') return 'focused';
  if (art.animationState === 'failed_flustered') return 'flustered';
  return 'neutral';
}

export function AtelierPage({ onBackToDashboard, onNavigate }: AtelierPageProps) {
  const { t, i18n } = useTranslation();
  const isJa = (i18n.resolvedLanguage || 'en') === 'ja';
  const { state, actions } = useWorkshop();
  const director = useDirectorMode(state.artisans, state.tasks, t('atelier.director.sampleSpeech'));

  // Replay projection (in state.sceneProjection while active) wins over
  // Director Mode; entering replay turns Director Mode off (see below).
  const activeProjection = state.replay.active
    ? state.sceneProjection
    : (director.directorProjection ?? state.sceneProjection);

  const [zoom, setZoom] = useState(1);
  const [resetCameraToken, setResetCameraToken] = useState(0);
  const [ambiance, setAmbiance] = useState<AtelierAmbiance>('auto');
  const [selectedArtisanId, setSelectedArtisanId] = useState<string | null>(null);
  const [selectedStation, setSelectedStation] = useState<WorkshopStation | null>(null);
  const [followArtisan, setFollowArtisan] = useState(false);

  const selectedArtisan =
    activeProjection.artisans.find((a) => a.id === selectedArtisanId) ??
    activeProjection.artisans[0] ??
    null;

  const handleSelectArtisan = (artisanId: string) => {
    setSelectedStation(null);
    setSelectedArtisanId(artisanId);
  };

  const handleHitTarget = (target: StageHitTarget) => {
    switch (target.kind) {
      case 'artisan':
        handleSelectArtisan(target.artisanId);
        // Director demo cast may not exist in the API; only open the live
        // Artisan Stream outside Director Mode.
        if (!director.enabled) actions.openArtisanStream(target.handle);
        break;
      case 'task':
        void actions.openTask(target.taskId);
        break;
      case 'review_counter':
        handleSelectStation('review_counter');
        break;
      case 'station':
        handleSelectStation(target.station);
        break;
    }
  };

  const handleEnterReplay = () => {
    if (director.enabled) director.toggleEnabled();
    void state.replay.enter();
  };

  const handleSelectStation = (station: WorkshopStation) => {
    setSelectedStation(station);
    if (station === 'review_counter') {
      actions.selectStation(station);
    }
  };

  const stationList = Object.values(activeProjection.stations);

  return (
    <div className="min-h-dvh bg-stone-950 text-stone-100">
      <header className="border-b border-stone-800 bg-stone-900 px-3 py-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 hover:border-amber-500/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {t('atelier.backToDashboard')}
            </button>
            <div>
              <h1 className="flex items-center gap-1.5 text-base font-bold text-amber-100 sm:text-lg">
                <Sparkles className="h-4 w-4 text-amber-400" aria-hidden="true" />
                {t('atelier.title')}{' '}
                {!isJa && (
                  <span lang="ja" className="font-normal text-amber-400/80">
                    大工房
                  </span>
                )}
              </h1>
              <p className="text-xs text-stone-400">
                {state.activeProject ? state.activeProject.name : t('header.loadingWorkshop')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onNavigate && <WorkspaceHeader.Nav currentRoute="/atelier" onNavigate={onNavigate} />}
            <div className="flex items-center gap-1.5">
              <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <label htmlFor="atelier-ambiance-select" className="text-xs text-stone-300">
                {t('atelier.ambianceLabel')}
              </label>
              <select
                id="atelier-ambiance-select"
                value={ambiance}
                onChange={(e) => setAmbiance(e.target.value as AtelierAmbiance)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-xs text-stone-100 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                {AMBIANCE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {t(`atelier.ambiance.${opt}`)}
                  </option>
                ))}
              </select>
            </div>
            <WorkspaceHeader.ProjectSwitcher />
            <WorkspaceHeader.LanguageSwitcher />
            <WorkspaceHeader.TourTrigger />
          </div>
        </div>
      </header>

      <main
        aria-label={t('atelier.ariaLabel')}
        className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-6"
      >
        <div data-tour-id="atelier-director">
          <DirectorToolbar
            enabled={director.enabled}
            speed={director.speed}
            paused={director.paused}
            loupeOpen={director.loupeOpen}
            onToggleEnabled={director.toggleEnabled}
            onSpawnDemoCast={director.spawnDemoCast}
            onTriggerBeat={(beat) => director.triggerBeat(beat, selectedArtisan?.id ?? null)}
            onSetSpeed={director.setSpeed}
            onTogglePaused={director.togglePaused}
            onStepFrame={director.stepFrame}
            onToggleLoupe={director.toggleLoupe}
          />
        </div>

        {/* Station Counters & Reactive Prop Indicators */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-900/70 px-3 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {stationList.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => handleSelectStation(st.id)}
                className={`rounded-md border px-2.5 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                  st.id === 'review_counter' && st.lanternLit
                    ? 'border-amber-500 bg-amber-950/70 text-amber-200'
                    : 'border-stone-700 bg-stone-950/80 text-stone-300 hover:border-amber-500/60'
                }`}
              >
                {t(`station.${st.id}`)}: <strong className="font-mono">{st.count}</strong>
              </button>
            ))}
            <span className="rounded-md border border-stone-800 bg-stone-950/60 px-2.5 py-1 text-xs text-stone-400">
              {t('atelier.teaHearthLabel')}:{' '}
              <strong className="font-mono text-amber-200">
                {activeProjection.teaHearthCount ?? 0}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <SoundscapeControls />
            {!state.replay.active && (
              <button
                type="button"
                disabled={state.replay.loading}
                onClick={handleEnterReplay}
                className="inline-flex items-center gap-1 rounded-md border border-amber-600/70 bg-amber-950/60 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40"
              >
                <History className="h-3 w-3" aria-hidden="true" />
                {state.replay.loading ? t('workshop.replay.loading') : t('workshop.replay.enter')}
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label={t('stage.cameraControlsAria')}
            className="flex items-center gap-1 rounded-lg border border-stone-700/80 bg-stone-950/85 p-1"
          >
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
              aria-label={t('stage.zoomInAria')}
              className="rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
              aria-label={t('stage.zoomOutAria')}
              className="rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setResetCameraToken((n) => n + 1);
                setFollowArtisan(false);
              }}
              aria-label={t('stage.resetCameraAria')}
              className="rounded p-1.5 text-stone-300 hover:bg-stone-800 hover:text-amber-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Full-Room 2D Pixel Diorama */}
        <section className="overflow-hidden rounded-xl border border-amber-900/50 bg-stone-950 shadow-2xl">
          <WorkshopCanvas2D
            projection={activeProjection}
            mode="atelier"
            zoom={zoom}
            resetCameraToken={resetCameraToken}
            onUserPanStart={() => setFollowArtisan(false)}
            ambiance={ambiance}
            followArtisanId={followArtisan && selectedArtisan ? selectedArtisan.id : null}
            selectedArtisanId={selectedArtisan?.id ?? null}
            playbackSpeed={director.speed}
            paused={director.paused}
            manualFrame={director.paused ? director.frameIndex : null}
            onSelectStation={handleSelectStation}
            onSelectArtisan={(id) => handleSelectArtisan(id)}
            onHitTarget={handleHitTarget}
            className="h-[440px] sm:h-[660px]"
          />
          {state.replay.error && !state.replay.active && (
            <p
              role="alert"
              className="border-t border-rose-800/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-200 sm:px-4"
            >
              {t('workshop.replay.loadError')}
            </p>
          )}
          <ReplayTransportBar />
        </section>

        {/* Bottom Interactive Roster + Stardew Character HUD Card */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <section
            aria-label={t('stage.activeArtisansAria')}
            className="rounded-xl border border-stone-800 bg-stone-900/70 p-3.5 lg:col-span-2"
          >
            <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-amber-200">
              {t('atelier.rosterHeading', { count: activeProjection.artisans.length })}
            </h2>
            {activeProjection.artisans.length === 0 ? (
              <p className="text-xs text-stone-400">{t('atelier.emptyRoster')}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {activeProjection.artisans.map((art) => {
                  const isSelected = selectedArtisan?.id === art.id;
                  return (
                    <button
                      key={art.id}
                      type="button"
                      onClick={() => handleSelectArtisan(art.id)}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                        isSelected
                          ? 'border-amber-500 bg-amber-950/60 text-amber-100'
                          : 'border-stone-800 bg-stone-950/80 text-stone-200 hover:border-amber-500/50'
                      }`}
                    >
                      <ArtisanPortrait
                        config={art.spriteConfig}
                        handle={art.handle}
                        size={28}
                        expression={expressionForArtisan(art)}
                      />
                      <div>
                        <div className="font-medium">{art.name}</div>
                        <div className="font-mono text-[11px] text-stone-400">
                          [{t(`animState.${art.animationState}`)}]
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Stardew-Style Selected Artisan / Station HUD Card */}
          <section
            aria-label={t('atelier.inspectorHeading')}
            className="rounded-xl border border-amber-800/50 bg-stone-900/80 p-3.5"
          >
            <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-amber-200">
              {selectedStation ? t(`station.${selectedStation}`) : t('atelier.inspectorHeading')}
            </h2>
            {selectedStation ? (
              (() => {
                const st = activeProjection.stations[selectedStation];
                const stationTaskIds = new Set(st.taskIds);
                const stationTasks: typeof state.tasks = [];
                for (const task of state.tasks) {
                  if (stationTaskIds.has(task.id)) {
                    stationTasks.push(task);
                    if (stationTasks.length >= 5) break;
                  }
                }
                return (
                  <div className="space-y-2 text-xs">
                    <p className="text-stone-400">
                      {t(`station.${st.id}`)}:{' '}
                      <strong className="font-mono text-amber-200">{st.count}</strong>
                    </p>
                    {stationTasks.length === 0 ? (
                      <p className="text-stone-500">{t('kanban.empty')}</p>
                    ) : (
                      <ul className="space-y-1">
                        {stationTasks.map((task) => (
                          <li key={task.id}>
                            <button
                              type="button"
                              onClick={() => void actions.openTask(task.id)}
                              className="w-full truncate rounded border border-stone-800 bg-stone-950/80 px-2 py-1 text-left text-stone-200 hover:border-amber-500/60"
                            >
                              {task.title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })()
            ) : selectedArtisan ? (
              (() => {
                const resolved = resolveSpriteConfig(
                  selectedArtisan.spriteConfig,
                  selectedArtisan.handle,
                );
                return (
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <ArtisanPortrait
                        config={selectedArtisan.spriteConfig}
                        handle={selectedArtisan.handle}
                        size={64}
                        animated
                        expression={expressionForArtisan(selectedArtisan)}
                        label={t('atelier.portraitAria', { name: selectedArtisan.name })}
                      />
                      <div className="min-w-0 flex-1 text-xs">
                        <div className="truncate font-semibold text-amber-100">
                          {selectedArtisan.name}
                        </div>
                        <div className="font-mono text-[11px] text-stone-400">
                          @{selectedArtisan.handle} · {t(`archetype.${resolved.archetype}`)}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1 text-[11px] text-stone-300">
                          <span className="rounded bg-stone-800 px-1.5 py-0.5">
                            {t(`skinTone.${resolved.skinTone}`)}
                          </span>
                          <span className="rounded bg-stone-800 px-1.5 py-0.5">
                            {t(`hairStyle.${resolved.hairStyle}`)}
                          </span>
                          <span className="rounded bg-stone-800 px-1.5 py-0.5">
                            {t(`accessory.${resolved.accessory}`)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {selectedArtisan.speechBubble && (
                      <p className="rounded-lg border border-amber-700/50 bg-amber-950/60 px-2.5 py-1.5 text-xs text-amber-100">
                        “{selectedArtisan.speechBubble}”
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={followArtisan}
                        onClick={() => setFollowArtisan((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 hover:border-amber-500/60 aria-pressed:border-amber-500 aria-pressed:bg-amber-600 aria-pressed:font-semibold aria-pressed:text-stone-950"
                      >
                        <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('atelier.followCamera')}
                      </button>
                      {!director.enabled && (
                        <button
                          type="button"
                          onClick={() => actions.openArtisanStream(selectedArtisan.handle)}
                          className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 hover:border-amber-500/60"
                        >
                          {t('workshop.stream.open')}
                        </button>
                      )}
                      {selectedArtisan.activeTaskId && (
                        <button
                          type="button"
                          onClick={() => void actions.openTask(selectedArtisan.activeTaskId!)}
                          className="rounded-lg border border-amber-600/70 bg-amber-950/60 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/60"
                        >
                          {t('atelier.inspectTask')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : (
              <p className="text-xs text-stone-400">{t('atelier.selectPrompt')}</p>
            )}
          </section>
        </div>

        {director.loupeOpen && (
          <SpriteLoupePanel artisan={selectedArtisan} activeFrame={director.frameIndex} />
        )}
      </main>
    </div>
  );
}

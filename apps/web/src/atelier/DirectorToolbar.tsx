import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Clapperboard, Eye, Pause, Play, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DirectorBeat, PlaybackSpeed } from './useDirectorMode';

interface DirectorToolbarProps {
  enabled: boolean;
  speed: PlaybackSpeed;
  paused: boolean;
  loupeOpen: boolean;
  onToggleEnabled: () => void;
  onSpawnDemoCast: () => void;
  onTriggerBeat: (beat: DirectorBeat) => void;
  onSetSpeed: (speed: PlaybackSpeed) => void;
  onTogglePaused: () => void;
  onStepFrame: (delta: -1 | 1) => void;
  onToggleLoupe: () => void;
}

const SPEED_OPTIONS: PlaybackSpeed[] = [0.25, 1, 2];

const BEAT_OPTIONS: Array<{ id: DirectorBeat; labelKey: string }> = [
  { id: 'claim_scroll', labelKey: 'atelier.director.beats.claim_scroll' },
  { id: 'craft', labelKey: 'atelier.director.beats.craft' },
  { id: 'speech', labelKey: 'atelier.director.beats.speech' },
  { id: 'review', labelKey: 'atelier.director.beats.review' },
  { id: 'complete', labelKey: 'atelier.director.beats.complete' },
  { id: 'fail', labelKey: 'atelier.director.beats.fail' },
  { id: 'rest', labelKey: 'atelier.director.beats.rest' },
];

export function DirectorToolbar({
  enabled,
  speed,
  paused,
  loupeOpen,
  onToggleEnabled,
  onSpawnDemoCast,
  onTriggerBeat,
  onSetSpeed,
  onTogglePaused,
  onStepFrame,
  onToggleLoupe,
}: DirectorToolbarProps) {
  const { t } = useTranslation();
  const toolbarRef = useRef<HTMLDivElement>(null);

  // Modern Web Guidance (toolbar): roving-tabindex fallback ONLY when native focusgroup is unavailable
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    if (typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));

    const syncInitial = () => {
      const items = getItems();
      if (items.length === 0) return;
      if (!items.some((b) => b.tabIndex === 0)) {
        items.forEach((b, idx) => {
          b.tabIndex = idx === 0 ? 0 : -1;
        });
      }
    };
    syncInitial();

    const handleFocusIn = (event: FocusEvent) => {
      const items = getItems();
      const target = event.target as HTMLButtonElement | null;
      if (target && items.includes(target)) {
        items.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const items = getItems();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx: number | null = null;
      if (event.key === 'ArrowRight')
        nextIdx = (idx + (rtl ? -1 : 1) + items.length) % items.length;
      else if (event.key === 'ArrowLeft')
        nextIdx = (idx + (rtl ? 1 : -1) + items.length) % items.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = items.length - 1;
      if (nextIdx !== null) {
        event.preventDefault();
        items.forEach((b, i) => {
          b.tabIndex = i === nextIdx ? 0 : -1;
        });
        items[nextIdx]?.focus();
      }
    };

    bar.addEventListener('focusin', handleFocusIn);
    bar.addEventListener('keydown', handleKeyDown);
    return () => {
      bar.removeEventListener('focusin', handleFocusIn);
      bar.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={t('atelier.director.toolbarAria')}
      {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
      className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-800 bg-stone-900/80 px-3 py-2.5 text-xs sm:px-4"
    >
      {/* Group 1: Mode & Loupe Toggles */}
      <div
        role="group"
        aria-label={t('atelier.director.modeGroupAria')}
        className="flex items-center gap-1.5"
      >
        <button
          type="button"
          aria-pressed={enabled}
          onClick={onToggleEnabled}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 font-medium text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 aria-pressed:border-amber-500 aria-pressed:bg-amber-600 aria-pressed:font-semibold aria-pressed:text-stone-950"
        >
          <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
          {t('atelier.director.toggle')}
        </button>

        <button
          type="button"
          aria-pressed={loupeOpen}
          onClick={onToggleLoupe}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 font-medium text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 aria-pressed:border-amber-500 aria-pressed:bg-amber-600 aria-pressed:font-semibold aria-pressed:text-stone-950"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          {t('atelier.loupe.toggle')}
        </button>
      </div>

      <span
        role="separator"
        aria-orientation="vertical"
        className="h-5 border-l border-stone-700"
      />

      {/* Group 2: Playback Speed & Frame Step */}
      <div
        role="group"
        aria-label={t('atelier.director.playbackGroupAria')}
        className="flex items-center gap-1"
      >
        {SPEED_OPTIONS.map((opt) => (
          <button
            key={opt}
            type="button"
            aria-pressed={speed === opt}
            onClick={() => onSetSpeed(opt)}
            className="rounded-md border border-stone-700 bg-stone-950 px-2 py-1 font-mono text-stone-300 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 aria-pressed:border-amber-500 aria-pressed:bg-amber-600 aria-pressed:font-semibold aria-pressed:text-stone-950"
          >
            {opt}×
          </button>
        ))}

        <button
          type="button"
          aria-pressed={paused}
          aria-label={t('atelier.director.pauseAria')}
          title={t('atelier.director.pauseAria')}
          onClick={onTogglePaused}
          className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-950 px-2 py-1 text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 aria-pressed:border-amber-500 aria-pressed:bg-amber-600 aria-pressed:text-stone-950"
        >
          {paused ? (
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{paused ? t('atelier.director.resume') : t('atelier.director.pause')}</span>
        </button>

        {/* One-shot frame step actions: NO aria-pressed */}
        <button
          type="button"
          aria-label={t('atelier.director.prevFrameAria')}
          title={t('atelier.director.prevFrameAria')}
          onClick={() => onStepFrame(-1)}
          className="inline-flex items-center justify-center rounded-md border border-stone-700 bg-stone-950 p-1 text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={t('atelier.director.nextFrameAria')}
          title={t('atelier.director.nextFrameAria')}
          onClick={() => onStepFrame(1)}
          className="inline-flex items-center justify-center rounded-md border border-stone-700 bg-stone-950 p-1 text-stone-200 hover:border-amber-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {enabled && (
        <>
          <span
            role="separator"
            aria-orientation="vertical"
            className="h-5 border-l border-stone-700"
          />
          {/* Group 3: Non-mutating Demo Cast & Choreography Beats (one-shot action buttons: NO aria-pressed) */}
          <div
            role="group"
            aria-label={t('atelier.director.beatsGroupAria')}
            className="flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              onClick={onSpawnDemoCast}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-700/70 bg-emerald-950/60 px-2 py-1 font-medium text-emerald-200 hover:bg-emerald-900/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              {t('atelier.director.spawnDemoCast')}
            </button>
            {BEAT_OPTIONS.map((beat) => (
              <button
                key={beat.id}
                type="button"
                onClick={() => onTriggerBeat(beat.id)}
                className="rounded-md border border-stone-700 bg-stone-950 px-2 py-1 text-stone-200 hover:border-amber-500/70 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
              >
                {t(beat.labelKey)}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

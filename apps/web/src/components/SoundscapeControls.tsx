import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Volume2, VolumeX } from 'lucide-react';
import { workshopSoundscape } from '../workshop/soundscape';

const subscribeSoundscape = (onChange: () => void) => workshopSoundscape.subscribe(onChange);
const getSoundscapeEnabled = () => workshopSoundscape.isEnabled();
const getServerSoundscapeEnabled = () => false;
const getSoundscapeVolume = () => workshopSoundscape.getVolume();
const getServerSoundscapeVolume = () => 0.35;

/**
 * Pixel Soundscape HUD controls (ADR 0020): mute toggle + volume slider.
 * Muted by default; enabling is the user gesture that creates the
 * AudioContext. A persisted-enabled preference is primed on the first
 * pointer/key interaction anywhere, never on load.
 */
export function SoundscapeControls() {
  const { t } = useTranslation();
  const enabled = useSyncExternalStore(
    subscribeSoundscape,
    getSoundscapeEnabled,
    getServerSoundscapeEnabled,
  );
  const volume = useSyncExternalStore(
    subscribeSoundscape,
    getSoundscapeVolume,
    getServerSoundscapeVolume,
  );

  useEffect(() => {
    if (!enabled) return;
    const prime = () => workshopSoundscape.primeFromGesture();
    window.addEventListener('pointerdown', prime, { once: true });
    window.addEventListener('keydown', prime, { once: true });
    return () => {
      window.removeEventListener('pointerdown', prime);
      window.removeEventListener('keydown', prime);
    };
  }, [enabled]);

  return (
    <div
      role="group"
      aria-label={t('workshop.audio.groupAria')}
      className="flex items-center gap-1.5"
    >
      <button
        type="button"
        onClick={() => workshopSoundscape.setEnabled(!enabled)}
        aria-pressed={enabled}
        aria-label={enabled ? t('workshop.audio.mute') : t('workshop.audio.unmute')}
        title={enabled ? t('workshop.audio.mute') : t('workshop.audio.unmute')}
        className="inline-flex items-center justify-center rounded-md border border-stone-700 bg-stone-950/80 p-1.5 text-stone-300 transition hover:border-amber-500/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400 aria-pressed:border-amber-500 aria-pressed:text-amber-200"
      >
        {enabled ? (
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
      <label className="flex items-center gap-1 text-[11px] text-stone-400">
        <span className="sr-only">{t('workshop.audio.volume')}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(volume * 100)}
          onChange={(e) => workshopSoundscape.setVolume(Number(e.target.value) / 100)}
          aria-label={t('workshop.audio.volume')}
          className="w-16 accent-amber-400"
        />
      </label>
    </div>
  );
}

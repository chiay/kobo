import type { WorkshopEventType } from '@kobo/shared';

/**
 * Pixel Soundscape (Living Workshop, ADR 0020): zero-asset Web Audio tones
 * for workshop events. Hardened defaults:
 *
 * - Muted by default; the AudioContext is only created inside a user gesture
 *   (enabling via the HUD toggle), never at import/construction time, so
 *   autoplay policies are never tripped.
 * - Enable/volume persist in localStorage behind try/catch (private mode,
 *   disabled storage, and SSR/test environments all degrade to in-memory).
 * - Silent while the document is hidden, throttled for chatty event types,
 *   and fully releasable via `dispose()` (context close) on teardown.
 * - Oscillators are only created while the context is actually `running`:
 *   a suspended context (autoplay policy, OS interruption) gets a throttled
 *   resume attempt and the tone is dropped, never queued, so sounds cannot
 *   pile up and burst out when the context finally resumes. Concurrent
 *   voices are capped, and volume lives on a master gain node so the slider
 *   also affects tones already sounding.
 */

const STORAGE_ENABLED_KEY = 'kobo:sfx:enabled';
const STORAGE_VOLUME_KEY = 'kobo:sfx:volume';
const DEFAULT_VOLUME = 0.35;
const STATUS_TICK_THROTTLE_MS = 2_000;
/** Minimum spacing between any two sounds, so event bursts don't stack. */
const GLOBAL_THROTTLE_MS = 60;
/** Hard cap on simultaneously sounding oscillators. */
export const SOUNDSCAPE_MAX_VOICES = 8;
/** Fixed per-tone peak gain; user volume is applied on the master gain. */
const TONE_PEAK_GAIN = 0.25;
/** Minimum spacing between resume attempts on a suspended context. */
const RESUME_ATTEMPT_THROTTLE_MS = 500;

function storageGet(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode / quota): keep in-memory state only.
  }
}

export class WorkshopSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeVoices = 0;
  /** Bumped on dispose so stale oscillator `onended` callbacks don't
   *  decrement the voice count of a later context. */
  private generation = 0;
  private enabled: boolean;
  private volume: number;
  private lastTickAt = 0;
  private lastSoundAt = 0;
  private lastResumeAttemptAt = 0;
  private listeners = new Set<() => void>();

  constructor() {
    this.enabled = storageGet(STORAGE_ENABLED_KEY) === 'true';
    const savedVolume = Number(storageGet(STORAGE_VOLUME_KEY));
    this.volume =
      storageGet(STORAGE_VOLUME_KEY) !== null && Number.isFinite(savedVolume)
        ? Math.min(1, Math.max(0, savedVolume))
        : DEFAULT_VOLUME;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getVolume(): number {
    return this.volume;
  }

  /** Subscribe to enable/volume changes (HUD sync). Returns unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  setEnabled(next: boolean): void {
    this.enabled = next;
    storageSet(STORAGE_ENABLED_KEY, String(next));
    if (next) {
      // Called from the HUD toggle click: a user gesture, so creating /
      // resuming the context here is autoplay-safe.
      this.ensureContext(true);
    }
    this.notify();
  }

  setVolume(next: number): void {
    // NaN/Infinity (e.g. from a malformed slider value) must not poison
    // the volume, the master gain, or the persisted preference.
    if (!Number.isFinite(next)) return;
    this.volume = Math.min(1, Math.max(0, next));
    storageSet(STORAGE_VOLUME_KEY, String(this.volume));
    if (this.masterGain) this.masterGain.gain.value = this.volume;
    this.notify();
  }

  /**
   * Create/resume the context from any user gesture (e.g. first pointer
   * interaction after a reload with a persisted enabled preference).
   */
  primeFromGesture(): void {
    if (this.enabled) this.ensureContext(true);
  }

  /** Release the AudioContext. The soundscape can be re-enabled afterwards. */
  dispose(): void {
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    this.ctx = null;
    this.masterGain = null;
    this.activeVoices = 0;
    this.generation++;
    try {
      masterGain?.disconnect();
    } catch {
      // Already disconnected / context closed: nothing to release.
    }
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }

  private ensureContext(create = false): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx && this.ctx.state === 'closed') {
      // Closed behind our back: drop it so a gesture can recreate it.
      this.ctx = null;
      this.masterGain = null;
      this.activeVoices = 0;
      this.generation++;
    }
    // Never create outside a user gesture: a persisted-enabled soundscape
    // stays silent until the HUD toggle is touched again.
    if (!this.ctx && !create) return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volume;
        this.masterGain.connect(this.ctx.destination);
      } catch {
        this.ctx = null;
        this.masterGain = null;
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      const nowMs = Date.now();
      if (nowMs - this.lastResumeAttemptAt >= RESUME_ATTEMPT_THROTTLE_MS) {
        this.lastResumeAttemptAt = nowMs;
        void this.ctx.resume().catch(() => {});
      }
    }
    return this.ctx;
  }

  /**
   * Schedule one tone. Returns false (creating nothing) when there is no
   * running context, the volume is zero, or the voice cap is reached: a
   * suspended context only gets a resume attempt via `ensureContext`, and
   * the tone is dropped rather than queued into a later burst.
   */
  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    delaySec = 0,
  ): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.volume <= 0) return false;
    if (ctx.state !== 'running') return false;
    if (this.activeVoices >= SOUNDSCAPE_MAX_VOICES) return false;
    const generation = this.generation;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(TONE_PEAK_GAIN, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(this.masterGain);
    this.activeVoices++;
    osc.onended = () => {
      if (generation === this.generation) {
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
      osc.disconnect();
      gain.disconnect();
    };
    try {
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    } catch {
      if (generation === this.generation) {
        this.activeVoices = Math.max(0, this.activeVoices - 1);
      }
      osc.disconnect();
      gain.disconnect();
      return false;
    }
    return true;
  }

  playForEvent(type: WorkshopEventType, opts?: { replaySpeed?: number }): void {
    if (!this.enabled || this.volume <= 0) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (opts?.replaySpeed !== undefined && opts.replaySpeed > 2) return;
    const nowMs = Date.now();
    if (nowMs - this.lastSoundAt < GLOBAL_THROTTLE_MS) return;

    // Throttle stamps only advance when a tone actually sounded, so events
    // dropped while the context is suspended don't silence the first real
    // sound after it resumes.
    let played = false;
    const tone = (...args: Parameters<WorkshopSoundscape['playTone']>) => {
      if (this.playTone(...args)) played = true;
    };
    switch (type) {
      case 'task.claimed':
        tone(180, 90, 0.06, 'triangle');
        break;
      case 'task.status_posted': {
        if (nowMs - this.lastTickAt < STATUS_TICK_THROTTLE_MS) return;
        tone(660, 520, 0.03, 'square');
        if (played) this.lastTickAt = nowMs;
        break;
      }
      case 'task.awaiting_review':
        tone(523.25, 523.25, 0.14, 'sine', 0);
        tone(783.99, 783.99, 0.22, 'triangle', 0.12);
        break;
      case 'task.completed':
      case 'task.auto_approved':
        tone(523.25, 523.25, 0.1, 'triangle', 0);
        tone(659.25, 659.25, 0.1, 'triangle', 0.09);
        tone(783.99, 783.99, 0.2, 'triangle', 0.18);
        break;
      case 'task.failed':
      case 'task.budget_exceeded':
        tone(329.63, 261.63, 0.22, 'triangle', 0);
        break;
      case 'task.changes_requested':
        tone(392, 392, 0.1, 'sine', 0);
        tone(329.63, 329.63, 0.16, 'sine', 0.1);
        break;
      case 'task.ready':
        tone(440, 554.37, 0.05, 'triangle');
        break;
      default:
        return;
    }
    if (played) this.lastSoundAt = nowMs;
  }
}

export const workshopSoundscape = new WorkshopSoundscape();

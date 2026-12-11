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
 */

const STORAGE_ENABLED_KEY = 'kobo:sfx:enabled';
const STORAGE_VOLUME_KEY = 'kobo:sfx:volume';
const DEFAULT_VOLUME = 0.35;
const STATUS_TICK_THROTTLE_MS = 2_000;
/** Minimum spacing between any two sounds, so event bursts don't stack. */
const GLOBAL_THROTTLE_MS = 60;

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
  private enabled: boolean;
  private volume: number;
  private lastTickAt = 0;
  private lastSoundAt = 0;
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
    this.volume = Math.min(1, Math.max(0, next));
    storageSet(STORAGE_VOLUME_KEY, String(this.volume));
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
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }

  private ensureContext(create = false): AudioContext | null {
    if (typeof window === 'undefined') return null;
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
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx || this.volume <= 0) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(this.volume * 0.25, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  }

  playForEvent(type: WorkshopEventType, opts?: { replaySpeed?: number }): void {
    if (!this.enabled || this.volume <= 0) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (opts?.replaySpeed !== undefined && opts.replaySpeed > 2) return;
    const nowMs = Date.now();
    if (nowMs - this.lastSoundAt < GLOBAL_THROTTLE_MS) return;

    switch (type) {
      case 'task.claimed':
        this.playTone(180, 90, 0.06, 'triangle');
        break;
      case 'task.status_posted': {
        if (nowMs - this.lastTickAt < STATUS_TICK_THROTTLE_MS) return;
        this.lastTickAt = nowMs;
        this.playTone(660, 520, 0.03, 'square');
        break;
      }
      case 'task.awaiting_review':
        this.playTone(523.25, 523.25, 0.14, 'sine', 0);
        this.playTone(783.99, 783.99, 0.22, 'triangle', 0.12);
        break;
      case 'task.completed':
      case 'task.auto_approved':
        this.playTone(523.25, 523.25, 0.1, 'triangle', 0);
        this.playTone(659.25, 659.25, 0.1, 'triangle', 0.09);
        this.playTone(783.99, 783.99, 0.2, 'triangle', 0.18);
        break;
      case 'task.failed':
      case 'task.budget_exceeded':
        this.playTone(329.63, 261.63, 0.22, 'triangle', 0);
        break;
      case 'task.changes_requested':
        this.playTone(392, 392, 0.1, 'sine', 0);
        this.playTone(329.63, 329.63, 0.16, 'sine', 0.1);
        break;
      case 'task.ready':
        this.playTone(440, 554.37, 0.05, 'triangle');
        break;
      default:
        return;
    }
    this.lastSoundAt = nowMs;
  }
}

export const workshopSoundscape = new WorkshopSoundscape();

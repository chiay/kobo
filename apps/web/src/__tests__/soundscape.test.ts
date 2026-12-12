import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOUNDSCAPE_MAX_VOICES, WorkshopSoundscape } from '../workshop/soundscape';

class FakeAudioParam {
  value = 0;
  setValueAtTime = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}

class FakeGainNode {
  gain = new FakeAudioParam();
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeOscillatorNode {
  type: OscillatorType = 'sine';
  frequency = new FakeAudioParam();
  connect = vi.fn();
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
  onended: (() => void) | null = null;
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static nextState: AudioContextState = 'running';

  state: AudioContextState = FakeAudioContext.nextState;
  currentTime = 0;
  destination = { kind: 'destination' };
  oscillators: FakeOscillatorNode[] = [];
  gains: FakeGainNode[] = [];
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {
    this.state = 'closed';
  });

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createOscillator(): FakeOscillatorNode {
    const osc = new FakeOscillatorNode();
    this.oscillators.push(osc);
    return osc;
  }

  createGain(): FakeGainNode {
    const gain = new FakeGainNode();
    this.gains.push(gain);
    return gain;
  }
}

let nowMs = 1_000_000;

function advance(ms: number) {
  nowMs += ms;
}

beforeEach(() => {
  nowMs = 1_000_000;
  FakeAudioContext.instances = [];
  FakeAudioContext.nextState = 'running';
  window.localStorage.clear();
  Object.defineProperty(window, 'AudioContext', {
    value: FakeAudioContext,
    configurable: true,
    writable: true,
  });
  vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, 'AudioContext', {
    value: undefined,
    configurable: true,
    writable: true,
  });
});

describe('WorkshopSoundscape (M15)', () => {
  it('creates no context and no oscillators while disabled', () => {
    const s = new WorkshopSoundscape();
    s.playForEvent('task.completed');
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('suspended context: resume attempted, zero oscillators queued', () => {
    FakeAudioContext.nextState = 'suspended';
    const s = new WorkshopSoundscape();
    s.setEnabled(true);
    const ctx = FakeAudioContext.instances[0];
    expect(ctx.resume).toHaveBeenCalled();

    for (let i = 0; i < 5; i++) {
      advance(100);
      s.playForEvent('task.completed');
    }
    expect(ctx.oscillators).toHaveLength(0);

    // Once running, the next event sounds immediately (dropped events did
    // not consume the throttle), with no burst of queued tones.
    ctx.state = 'running';
    s.playForEvent('task.completed');
    expect(ctx.oscillators).toHaveLength(3);
  });

  it('caps concurrent voices and recovers as tones end', () => {
    const s = new WorkshopSoundscape();
    s.setEnabled(true);
    const ctx = FakeAudioContext.instances[0];

    // task.completed is a 3-tone arpeggio; none of the tones end here.
    for (let i = 0; i < 4; i++) {
      advance(100);
      s.playForEvent('task.completed');
    }
    expect(ctx.oscillators).toHaveLength(SOUNDSCAPE_MAX_VOICES);

    for (const osc of ctx.oscillators.slice(0, 3)) osc.onended?.();
    advance(100);
    s.playForEvent('task.completed');
    expect(ctx.oscillators).toHaveLength(SOUNDSCAPE_MAX_VOICES + 3);
  });

  it('volume lives on the master gain; per-tone gain is fixed', () => {
    const s = new WorkshopSoundscape();
    s.setVolume(0.5);
    s.setEnabled(true);
    const ctx = FakeAudioContext.instances[0];
    const master = ctx.gains[0];
    expect(master.gain.value).toBe(0.5);
    expect(master.connect).toHaveBeenCalledWith(ctx.destination);

    s.playForEvent('task.claimed');
    const toneGain = ctx.gains[1];
    expect(toneGain.connect).toHaveBeenCalledWith(master);
    expect(toneGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.25, expect.any(Number));

    s.setVolume(0.8);
    expect(master.gain.value).toBe(0.8);
  });

  it('setVolume is NaN/Infinity-safe and clamps', () => {
    const s = new WorkshopSoundscape();
    s.setEnabled(true);
    const master = FakeAudioContext.instances[0].gains[0];
    s.setVolume(0.8);
    s.setVolume(Number.NaN);
    expect(s.getVolume()).toBe(0.8);
    expect(master.gain.value).toBe(0.8);
    expect(window.localStorage.getItem('kobo:sfx:volume')).toBe('0.8');
    s.setVolume(Number.POSITIVE_INFINITY);
    expect(s.getVolume()).toBe(0.8);
    s.setVolume(2);
    expect(s.getVolume()).toBe(1);
    expect(master.gain.value).toBe(1);
  });

  it('dispose disconnects the master gain and closes; re-enable recreates', () => {
    const s = new WorkshopSoundscape();
    s.setEnabled(true);
    const first = FakeAudioContext.instances[0];
    s.playForEvent('task.claimed');
    expect(first.oscillators).toHaveLength(1);

    s.dispose();
    expect(first.gains[0].disconnect).toHaveBeenCalled();
    expect(first.close).toHaveBeenCalled();

    advance(100);
    s.setEnabled(true);
    expect(FakeAudioContext.instances).toHaveLength(2);
    const second = FakeAudioContext.instances[1];

    // A stale onended from the disposed context must not free a voice slot
    // in the new one: the cap still binds at exactly MAX_VOICES.
    advance(100);
    s.playForEvent('task.completed');
    first.oscillators[0].onended?.();
    advance(100);
    s.playForEvent('task.completed');
    advance(100);
    s.playForEvent('task.completed');
    expect(second.oscillators).toHaveLength(SOUNDSCAPE_MAX_VOICES);
  });

  it('zero volume creates no oscillators', () => {
    const s = new WorkshopSoundscape();
    s.setEnabled(true);
    s.setVolume(0);
    advance(100);
    s.playForEvent('task.completed');
    expect(FakeAudioContext.instances[0].oscillators).toHaveLength(0);
  });
});

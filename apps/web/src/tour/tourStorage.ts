export const TOUR_STORAGE_KEY = 'kobo:tour:state';
export const TOUR_SCHEMA_VERSION = 1;

export type TourTrack = 'quick' | 'full';
export type TourCompletionStatus = 'completed' | 'skipped';

export interface TourPersistedState {
  status: TourCompletionStatus;
  track?: TourTrack;
  version: number;
}

function isValidStatus(value: unknown): value is TourCompletionStatus {
  return value === 'completed' || value === 'skipped';
}

function isValidTrack(value: unknown): value is TourTrack {
  return value === 'quick' || value === 'full';
}

export function readTourState(): TourPersistedState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TOUR_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (candidate.version !== TOUR_SCHEMA_VERSION) {
      return null;
    }
    if (!isValidStatus(candidate.status)) {
      return null;
    }
    if (candidate.track !== undefined && !isValidTrack(candidate.track)) {
      return null;
    }
    return candidate.track !== undefined
      ? { status: candidate.status, track: candidate.track, version: TOUR_SCHEMA_VERSION }
      : { status: candidate.status, version: TOUR_SCHEMA_VERSION };
  } catch {
    return null;
  }
}

export function writeTourState(state: Omit<TourPersistedState, 'version'>): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: TourPersistedState =
      state.track !== undefined
        ? { status: state.status, track: state.track, version: TOUR_SCHEMA_VERSION }
        : { status: state.status, version: TOUR_SCHEMA_VERSION };
    window.localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Private mode, disabled storage, or quota exceeded: degrade cleanly to in-memory state.
  }
}

export function clearTourState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(TOUR_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted environments.
  }
}

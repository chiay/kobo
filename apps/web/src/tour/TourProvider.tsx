import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useWorkshop } from '../workspace/WorkshopContext';
import type { KoboRoute } from '../workspace/usePathnameRoute';
import { readTourState, writeTourState, type TourTrack } from './tourStorage';
import { getStepsForTrack, type TourStepDefinition } from './tourSteps';

export type TourPhase = 'idle' | 'prompt' | 'active';
export type TourPromptMode = 'first-visit' | 'relaunch';

export interface TourContextValue {
  phase: TourPhase;
  promptMode: TourPromptMode;
  track: TourTrack;
  stepIndex: number;
  steps: readonly TourStepDefinition[];
  currentStep: TourStepDefinition | null;
  currentRoute: KoboRoute;
  openLauncher: () => void;
  closeLauncher: () => void;
  startTour: (track: TourTrack) => void;
  nextStep: () => void;
  prevStep: () => void;
  finishTour: () => void;
  skipTour: () => void;
}

export interface TourProviderProps {
  currentRoute: KoboRoute;
  onNavigate: (route: KoboRoute) => void;
  children: ReactNode;
}

export const TourContext = createContext<TourContextValue | null>(null);

export function useTour(): TourContextValue {
  const ctx = use(TourContext);
  if (!ctx) {
    throw new Error('useTour must be used within a TourProvider');
  }
  return ctx;
}

export function TourProvider({ currentRoute, onNavigate, children }: TourProviderProps) {
  const { state, actions } = useWorkshop();

  const [phase, setPhase] = useState<TourPhase>('idle');
  const [promptMode, setPromptMode] = useState<TourPromptMode>('first-visit');
  const [track, setTrack] = useState<TourTrack>('quick');
  const [stepIndex, setStepIndex] = useState(0);

  const hasAutoPromptedRef = useRef(false);
  const originRouteRef = useRef<KoboRoute>(currentRoute);
  const currentRouteRef = useRef<KoboRoute>(currentRoute);
  currentRouteRef.current = currentRoute;

  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  const closeAllOverlaysRef = useRef(actions.closeAllOverlays);
  closeAllOverlaysRef.current = actions.closeAllOverlays;

  const phaseRef = useRef<TourPhase>(phase);
  phaseRef.current = phase;

  const promptModeRef = useRef<TourPromptMode>(promptMode);
  promptModeRef.current = promptMode;

  const trackRef = useRef<TourTrack>(track);
  trackRef.current = track;

  const stepIndexRef = useRef(stepIndex);
  stepIndexRef.current = stepIndex;

  useEffect(() => {
    if (hasAutoPromptedRef.current) return;
    if (phaseRef.current !== 'idle') return;
    if (!state.hasInitialBootSucceeded) return;
    if (state.errorMessage) return;
    if (
      state.activeModal ||
      state.selectedTask ||
      state.reviewQueueOpen ||
      state.artisanStreamHandle
    ) {
      return;
    }

    hasAutoPromptedRef.current = true;
    if (readTourState() !== null) return;

    promptModeRef.current = 'first-visit';
    phaseRef.current = 'prompt';
    setPromptMode('first-visit');
    setPhase('prompt');
  }, [
    state.hasInitialBootSucceeded,
    state.errorMessage,
    state.activeModal,
    state.selectedTask,
    state.reviewQueueOpen,
    state.artisanStreamHandle,
  ]);

  const openLauncher = useCallback(() => {
    hasAutoPromptedRef.current = true;
    promptModeRef.current = 'relaunch';
    phaseRef.current = 'prompt';
    setPromptMode('relaunch');
    setPhase('prompt');
  }, []);

  const closeLauncher = useCallback(() => {
    if (phaseRef.current !== 'prompt') return;
    if (promptModeRef.current === 'first-visit') {
      writeTourState({ status: 'skipped' });
    }
    phaseRef.current = 'idle';
    setPhase('idle');
  }, []);

  const startTour = useCallback((selectedTrack: TourTrack) => {
    hasAutoPromptedRef.current = true;
    const nextSteps = getStepsForTrack(selectedTrack);
    originRouteRef.current = currentRouteRef.current;
    closeAllOverlaysRef.current();

    trackRef.current = selectedTrack;
    stepIndexRef.current = 0;
    phaseRef.current = 'active';
    setTrack(selectedTrack);
    setStepIndex(0);
    setPhase('active');

    const firstRoute = nextSteps[0]?.route;
    if (firstRoute && firstRoute !== currentRouteRef.current) {
      onNavigateRef.current(firstRoute);
    }
  }, []);

  const finishTour = useCallback(() => {
    if (phaseRef.current !== 'active') return;
    writeTourState({ status: 'completed', track: trackRef.current });
    phaseRef.current = 'idle';
    setPhase('idle');

    const origin = originRouteRef.current;
    if (origin !== currentRouteRef.current) {
      onNavigateRef.current(origin);
    }
  }, []);

  const skipTour = useCallback(() => {
    if (phaseRef.current !== 'active') return;
    writeTourState({ status: 'skipped', track: trackRef.current });
    phaseRef.current = 'idle';
    setPhase('idle');

    const origin = originRouteRef.current;
    if (origin !== currentRouteRef.current) {
      onNavigateRef.current(origin);
    }
  }, []);

  const nextStep = useCallback(() => {
    if (phaseRef.current !== 'active') return;
    const activeSteps = getStepsForTrack(trackRef.current);
    const nextIndex = stepIndexRef.current + 1;
    if (nextIndex >= activeSteps.length) {
      finishTour();
      return;
    }

    stepIndexRef.current = nextIndex;
    setStepIndex(nextIndex);
    const targetRoute = activeSteps[nextIndex].route;
    if (targetRoute !== currentRouteRef.current) {
      onNavigateRef.current(targetRoute);
    }
  }, [finishTour]);

  const prevStep = useCallback(() => {
    if (phaseRef.current !== 'active') return;
    if (stepIndexRef.current <= 0) return;

    const activeSteps = getStepsForTrack(trackRef.current);
    const prevIndex = stepIndexRef.current - 1;
    stepIndexRef.current = prevIndex;
    setStepIndex(prevIndex);
    const targetRoute = activeSteps[prevIndex].route;
    if (targetRoute !== currentRouteRef.current) {
      onNavigateRef.current(targetRoute);
    }
  }, []);

  const steps = useMemo(() => getStepsForTrack(track), [track]);
  const currentStep = phase === 'active' ? (steps[stepIndex] ?? null) : null;

  const value = useMemo<TourContextValue>(
    () => ({
      phase,
      promptMode,
      track,
      stepIndex,
      steps,
      currentStep,
      currentRoute,
      openLauncher,
      closeLauncher,
      startTour,
      nextStep,
      prevStep,
      finishTour,
      skipTour,
    }),
    [
      phase,
      promptMode,
      track,
      stepIndex,
      steps,
      currentStep,
      currentRoute,
      openLauncher,
      closeLauncher,
      startTour,
      nextStep,
      prevStep,
      finishTour,
      skipTour,
    ],
  );

  return <TourContext value={value}>{children}</TourContext>;
}

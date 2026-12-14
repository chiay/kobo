import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFocusTrap } from '../components/useFocusTrap';
import type { KoboRoute } from '../workspace/usePathnameRoute';
import {
  computePopoverPosition,
  computeSpotlightRect,
  type PopoverPosition,
  type SpotlightRect,
} from './tourGeometry';
import { useTour } from './TourProvider';
import type { TourStepDefinition } from './tourSteps';

const DEFAULT_POPOVER_WIDTH = 360;
const DEFAULT_POPOVER_HEIGHT = 220;
const SPOTLIGHT_PADDING = 6;
const VIEWPORT_MARGIN = 16;

function getViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1024, height: 768 };
  }
  return {
    width: window.innerWidth || 1024,
    height: window.innerHeight || 768,
  };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface ActiveTourOverlayProps {
  currentStep: TourStepDefinition;
  currentRoute: KoboRoute;
  stepIndex: number;
  totalSteps: number;
  nextStep: () => void;
  prevStep: () => void;
  finishTour: () => void;
  skipTour: () => void;
}

function ActiveTourOverlay({
  currentStep,
  currentRoute,
  stepIndex,
  totalSteps,
  nextStep,
  prevStep,
  finishTour,
  skipTour,
}: ActiveTourOverlayProps) {
  const { t } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);
  const primaryButtonRef = useRef<HTMLButtonElement>(null);
  const scrollRequestIdRef = useRef(0);
  const titleId = useId();
  const bodyId = useId();

  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(null);
  const [popoverPosition, setPopoverPosition] = useState<PopoverPosition>(() => {
    const viewport = getViewportSize();
    return computePopoverPosition({
      targetRect: null,
      popoverSize: {
        width: Math.min(DEFAULT_POPOVER_WIDTH, Math.max(240, viewport.width - VIEWPORT_MARGIN * 2)),
        height: DEFAULT_POPOVER_HEIGHT,
      },
      viewport,
      preferredPlacement: 'center',
      margin: VIEWPORT_MARGIN,
    });
  });

  useFocusTrap(cardRef, true, skipTour);

  const measureGeometry = useCallback(() => {
    const viewport = getViewportSize();
    const anchorEl =
      currentRoute === currentStep.route && typeof document !== 'undefined'
        ? document.querySelector<HTMLElement>(`[data-tour-id="${currentStep.anchorId}"]`)
        : null;

    const rawRect = anchorEl ? anchorEl.getBoundingClientRect() : null;
    const nextSpotlight = computeSpotlightRect(rawRect, SPOTLIGHT_PADDING, viewport);

    const cardBounds = cardRef.current?.getBoundingClientRect();
    const popoverSize = {
      width:
        cardBounds && cardBounds.width > 0
          ? cardBounds.width
          : Math.min(DEFAULT_POPOVER_WIDTH, Math.max(240, viewport.width - VIEWPORT_MARGIN * 2)),
      height: cardBounds && cardBounds.height > 0 ? cardBounds.height : DEFAULT_POPOVER_HEIGHT,
    };

    const nextPosition = computePopoverPosition({
      targetRect: nextSpotlight,
      popoverSize,
      viewport,
      preferredPlacement: currentStep.placement,
      margin: VIEWPORT_MARGIN,
    });

    setSpotlightRect((prev) => {
      if (prev === nextSpotlight) return prev;
      if (
        prev &&
        nextSpotlight &&
        prev.top === nextSpotlight.top &&
        prev.left === nextSpotlight.left &&
        prev.width === nextSpotlight.width &&
        prev.height === nextSpotlight.height
      ) {
        return prev;
      }
      return nextSpotlight;
    });
    setPopoverPosition((prev) =>
      prev.top === nextPosition.top &&
      prev.left === nextPosition.left &&
      prev.centered === nextPosition.centered
        ? prev
        : nextPosition,
    );
  }, [currentRoute, currentStep.anchorId, currentStep.placement, currentStep.route]);

  // Measure target geometry, scroll target into view, and track resizes/scrolls.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    measureGeometry();

    const anchorEl =
      currentRoute === currentStep.route
        ? document.querySelector<HTMLElement>(`[data-tour-id="${currentStep.anchorId}"]`)
        : null;

    const scrollId = ++scrollRequestIdRef.current;
    if (anchorEl && typeof anchorEl.scrollIntoView === 'function') {
      const scrollResult = anchorEl.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      }) as unknown;

      if (scrollResult instanceof Promise) {
        scrollResult
          .then(() => {
            if (scrollRequestIdRef.current === scrollId) {
              measureGeometry();
            }
          })
          .catch(() => {
            // Ignore aborted scroll promises.
          });
      }
    }

    const rafId =
      typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => {
            measureGeometry();
          })
        : null;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measureGeometry();
      });
      if (anchorEl) resizeObserver.observe(anchorEl);
      if (cardRef.current) resizeObserver.observe(cardRef.current);
    }

    let repositionRafId: number | null = null;
    const handleReposition = () => {
      if (typeof window.requestAnimationFrame !== 'function') {
        measureGeometry();
        return;
      }
      if (repositionRafId !== null) return;
      repositionRafId = window.requestAnimationFrame(() => {
        repositionRafId = null;
        measureGeometry();
      });
    };
    window.addEventListener('resize', handleReposition, { passive: true });
    window.addEventListener('scroll', handleReposition, { capture: true, passive: true });
    window.addEventListener('scrollend', handleReposition, { capture: true, passive: true });

    return () => {
      scrollRequestIdRef.current += 1;
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      if (repositionRafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(repositionRafId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, { capture: true });
      window.removeEventListener('scrollend', handleReposition, { capture: true });
    };
  }, [currentRoute, currentStep.anchorId, currentStep.id, currentStep.route, measureGeometry]);

  // Ensure keyboard focus stays inside the tour card if a focused button becomes disabled (e.g. Back on step 0).
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof document === 'undefined') return;
    if (!card.contains(document.activeElement)) {
      primaryButtonRef.current?.focus({ preventScroll: true });
    }
  }, [stepIndex]);

  // Arrow key navigation within the active tour.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        nextStep();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        prevStep();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [nextStep, prevStep]);

  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex >= totalSteps - 1;

  const content = (
    <div data-tour-overlay="true" className="fixed inset-0 z-50">
      {/* Click-blocking backdrop: blocks clicks on spotlighted controls and dismisses via skipTour(). */}
      <div
        data-tour-backdrop="true"
        aria-hidden="true"
        onClick={skipTour}
        className={`fixed inset-0 z-0 ${spotlightRect ? 'bg-transparent' : 'bg-stone-950/75'}`}
      />

      {/* Amber cutout ring around the spotlighted anchor when visible. */}
      {spotlightRect ? (
        <div
          data-tour-spotlight="true"
          aria-hidden="true"
          className="pointer-events-none fixed z-10 rounded-lg ring-2 ring-amber-400"
          style={{
            top: spotlightRect.top,
            left: spotlightRect.left,
            width: spotlightRect.width,
            height: spotlightRect.height,
            boxShadow: '0 0 0 9999px rgba(12, 10, 9, 0.72)',
          }}
        />
      ) : null}

      {/* Accessible tour popover card. */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-tour-step={currentStep.id}
        data-tour-centered={popoverPosition.centered ? 'true' : 'false'}
        className="fixed z-20 flex max-h-[calc(100dvh-2rem)] w-[min(calc(100dvw-2rem),22.5rem)] flex-col overflow-y-auto overscroll-contain rounded-xl border border-amber-500/40 bg-stone-900 p-4 text-stone-100 shadow-2xl motion-safe:transition-opacity motion-safe:duration-150"
        style={{
          top: popoverPosition.top,
          left: popoverPosition.left,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-200">
            {t('tour.controls.stepProgress', {
              current: stepIndex + 1,
              total: totalSteps,
            })}
          </span>
          <button
            type="button"
            onClick={skipTour}
            aria-label={t('tour.controls.closeAria')}
            className="shrink-0 rounded-md p-1 text-stone-400 transition-colors hover:bg-stone-800 hover:text-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <h2 id={titleId} className="mt-3 text-base font-semibold text-amber-100">
          {t(currentStep.titleKey)}
        </h2>
        <p id={bodyId} className="mt-1.5 text-sm leading-relaxed text-stone-300">
          {t(currentStep.bodyKey)}
        </p>

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-stone-800 pt-3">
          <button
            type="button"
            onClick={skipTour}
            className="rounded-md px-2.5 py-1.5 text-xs font-medium text-stone-400 transition-colors hover:bg-stone-800 hover:text-stone-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            {t('tour.controls.skip')}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={prevStep}
              disabled={isFirstStep}
              className="rounded-md border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-medium text-stone-200 transition-colors hover:border-stone-600 hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
            >
              {t('tour.controls.back')}
            </button>
            <button
              ref={primaryButtonRef}
              type="button"
              onClick={isLastStep ? finishTour : nextStep}
              className="rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition-colors hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
            >
              {isLastStep ? t('tour.controls.finish') : t('tour.controls.next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }
  return content;
}

export function WorkshopTourOverlay() {
  const {
    phase,
    currentStep,
    currentRoute,
    stepIndex,
    steps,
    nextStep,
    prevStep,
    finishTour,
    skipTour,
  } = useTour();

  if (phase !== 'active' || !currentStep) {
    return null;
  }

  return (
    <ActiveTourOverlay
      currentStep={currentStep}
      currentRoute={currentRoute}
      stepIndex={stepIndex}
      totalSteps={steps.length}
      nextStep={nextStep}
      prevStep={prevStep}
      finishTour={finishTour}
      skipTour={skipTour}
    />
  );
}

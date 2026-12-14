import type { KoboRoute } from '../workspace/usePathnameRoute';
import type { TourTrack } from './tourStorage';

export type TourAnchorId =
  | 'workshop-stage'
  | 'review-counter'
  | 'new-task'
  | 'artisans-trigger'
  | 'tasks-toolbar'
  | 'atelier-director'
  | 'tour-trigger';

export type TourPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface TourStepDefinition {
  id: string;
  route: KoboRoute;
  anchorId: TourAnchorId;
  titleKey: string;
  bodyKey: string;
  placement: TourPlacement;
}

const STEP_WORKSHOP_STAGE: TourStepDefinition = {
  id: 'workshop-stage',
  route: '/',
  anchorId: 'workshop-stage',
  titleKey: 'tour.steps.workshopStage.title',
  bodyKey: 'tour.steps.workshopStage.body',
  placement: 'bottom',
};

const STEP_REVIEW_COUNTER: TourStepDefinition = {
  id: 'review-counter',
  route: '/',
  anchorId: 'review-counter',
  titleKey: 'tour.steps.reviewCounter.title',
  bodyKey: 'tour.steps.reviewCounter.body',
  placement: 'bottom',
};

const STEP_COMMISSION_AND_ARTISANS: TourStepDefinition = {
  id: 'commission-and-artisans',
  route: '/',
  anchorId: 'new-task',
  titleKey: 'tour.steps.commissionAndArtisans.title',
  bodyKey: 'tour.steps.commissionAndArtisans.body',
  placement: 'bottom',
};

const STEP_COMMISSION_WORK: TourStepDefinition = {
  id: 'commission-work',
  route: '/',
  anchorId: 'new-task',
  titleKey: 'tour.steps.commissionWork.title',
  bodyKey: 'tour.steps.commissionWork.body',
  placement: 'bottom',
};

const STEP_ARTISANS_AND_CONTROLS: TourStepDefinition = {
  id: 'artisans-and-controls',
  route: '/',
  anchorId: 'artisans-trigger',
  titleKey: 'tour.steps.artisansAndControls.title',
  bodyKey: 'tour.steps.artisansAndControls.body',
  placement: 'bottom',
};

const STEP_TASKS_PAGE: TourStepDefinition = {
  id: 'tasks-page',
  route: '/tasks',
  anchorId: 'tasks-toolbar',
  titleKey: 'tour.steps.tasksPage.title',
  bodyKey: 'tour.steps.tasksPage.body',
  placement: 'bottom',
};

const STEP_ATELIER: TourStepDefinition = {
  id: 'atelier',
  route: '/atelier',
  anchorId: 'atelier-director',
  titleKey: 'tour.steps.atelier.title',
  bodyKey: 'tour.steps.atelier.body',
  placement: 'bottom',
};

const STEP_RELAUNCH_ANYTIME: TourStepDefinition = {
  id: 'relaunch-anytime',
  route: '/atelier',
  anchorId: 'tour-trigger',
  titleKey: 'tour.steps.relaunchAnytime.title',
  bodyKey: 'tour.steps.relaunchAnytime.body',
  placement: 'bottom',
};

export const QUICK_TOUR_STEPS: readonly TourStepDefinition[] = [
  STEP_WORKSHOP_STAGE,
  STEP_COMMISSION_AND_ARTISANS,
  STEP_TASKS_PAGE,
  STEP_ATELIER,
];

export const FULL_TOUR_STEPS: readonly TourStepDefinition[] = [
  STEP_WORKSHOP_STAGE,
  STEP_REVIEW_COUNTER,
  STEP_COMMISSION_WORK,
  STEP_ARTISANS_AND_CONTROLS,
  STEP_TASKS_PAGE,
  STEP_ATELIER,
  STEP_RELAUNCH_ANYTIME,
];

export function getStepsForTrack(track: TourTrack): readonly TourStepDefinition[] {
  return track === 'full' ? FULL_TOUR_STEPS : QUICK_TOUR_STEPS;
}

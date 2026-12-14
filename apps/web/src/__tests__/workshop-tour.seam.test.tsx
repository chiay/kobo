import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  computeSubtaskRollup,
  createDefaultReviewPolicy,
  createEmptyUsageRollup,
  type ArchiveCompletedResult,
  type ArchiveTaskResult,
  type Artisan,
  type ArtisanActivityFeedResponse,
  type CreateBlueprintInput,
  type CreatePlaybookInput,
  type CreateProjectInput,
  type CreateRecurringScheduleInput,
  type CreateTaskInput,
  type InstantiateBlueprintInput,
  type InstantiateBlueprintResult,
  type ListTasksQuery,
  type PendingReviewItem,
  type Project,
  type ProjectPlaybook,
  type ProjectTaskGraphResponse,
  type ProjectTelemetrySummary,
  type ProjectTimelineResponse,
  type RecurringTaskSchedule,
  type RegisterArtisanInput,
  type ResolveReviewInput,
  type ScheduleTriggerResult,
  type Task,
  type TaskBlueprint,
  type TaskDetail,
  type UnarchiveTaskResult,
  type UpdateArtisanInput,
  type UpdateBlueprintInput,
  type UpdatePlaybookInput,
  type UpdateProjectInput,
  type UpdateRecurringScheduleInput,
  type UpdateTaskInput,
  type WebhookSubscription,
  type WebhookSubscriptionInput,
  type WorkshopEventEnvelope,
} from '@kobo/shared';
import i18n from '../i18n';
import { App } from '../App';
import type { WorkshopCredentialKind, WorkshopTransport } from '../api/transport';
import { TOUR_SCHEMA_VERSION, TOUR_STORAGE_KEY } from '../tour/tourStorage';

const CREDENTIAL_STORAGE_KEY = 'kobo.credential';

function makeSeedData() {
  const now = '2026-12-13T12:00:00.000Z';
  const project: Project = {
    id: 'proj-default',
    slug: 'default',
    name: 'Default Workshop',
    description: 'Built-in Kobo pool',
    webhooks: [],
    reviewPolicy: createDefaultReviewPolicy(),
    createdAt: now,
    updatedAt: now,
  };
  const reviewTask: Task = {
    id: 'task-review-1',
    projectId: project.id,
    parentTaskId: null,
    title: 'Inspect forged lantern',
    description: 'Verify lantern glass and hinges before shelving.',
    status: 'awaiting_review',
    priority: 2,
    tags: ['craft'],
    requiredCapabilities: ['forge'],
    preferredCapabilities: [],
    routingMode: 'strict',
    budgetUsd: null,
    usageTotals: createEmptyUsageRollup(),
    unroutableNotifiedAt: null,
    blockedBy: [],
    scheduledAt: null,
    requireReview: true,
    assigneeId: 'smith-1',
    leaseDurationSeconds: 900,
    leaseExpiresAt: null,
    retryCount: 0,
    maxRetries: 3,
    result: { summary: 'Lantern assembled and ready for inspection.', artifacts: [] },
    failureReason: null,
    reviewChecklist: [],
    reviewRounds: [],
    revisionCount: 0,
    preferredAssigneeId: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const artisan: Artisan = {
    id: 'art-1',
    handle: 'smith-1',
    name: 'Kuro',
    capabilities: ['forge'],
    scopes: ['tasks:read', 'tasks:claim', 'tasks:write'],
    allowedProjectIds: null,
    spriteConfig: { archetype: 'blacksmith', primaryColor: '#c2410c', accentColor: '#fbbf24' },
    presenceStatus: 'idle',
    maxConcurrentTasks: 1,
    activeTaskIds: [],
    currentTaskId: null,
    usageTotals: createEmptyUsageRollup(),
    hasApiKey: true,
    lastSeenAt: now,
    createdAt: now,
    updatedAt: now,
  };
  return { project, reviewTask, artisan };
}

interface FakeTransportOptions {
  requireAuth?: boolean;
  listProjectsGate?: () => Promise<void>;
}

class TourFakeWorkshopTransport implements WorkshopTransport {
  projects: Project[];
  tasks: Task[];
  artisans: Artisan[];
  mutations: string[] = [];
  credential: { token: string; kind: WorkshopCredentialKind } | null = null;
  private requireAuth: boolean;
  private listProjectsGate?: () => Promise<void>;
  private listeners = new Set<(event: WorkshopEventEnvelope) => void>();

  constructor(options: FakeTransportOptions = {}) {
    const seed = makeSeedData();
    this.projects = [seed.project];
    this.tasks = [seed.reviewTask];
    this.artisans = [seed.artisan];
    this.requireAuth = options.requireAuth ?? false;
    this.listProjectsGate = options.listProjectsGate;
  }

  private assertAuthorized(): void {
    if (this.requireAuth && !this.credential?.token) {
      throw new Error('Request failed with status code 401');
    }
  }

  setCredential(token: string | null, kind: WorkshopCredentialKind): void {
    this.credential = token ? { token, kind } : null;
  }

  setAdminToken(token: string | null): void {
    this.credential = token ? { token, kind: 'admin' } : null;
  }

  async listProjects(): Promise<Project[]> {
    if (this.listProjectsGate) {
      const gate = this.listProjectsGate;
      this.listProjectsGate = undefined;
      await gate();
    }
    this.assertAuthorized();
    return [...this.projects];
  }

  async createProject(_input: CreateProjectInput): Promise<Project> {
    this.mutations.push('createProject');
    throw new Error('Unexpected mutation: createProject');
  }

  async updateProject(_projectId: string, _input: UpdateProjectInput): Promise<Project> {
    this.mutations.push('updateProject');
    throw new Error('Unexpected mutation: updateProject');
  }

  async listTasks(query?: ListTasksQuery): Promise<Task[]> {
    this.assertAuthorized();
    const archivedScope = query?.archived ?? 'active';
    return this.tasks.filter((task) => {
      if (archivedScope === 'active' && task.archivedAt !== null) return false;
      if (archivedScope === 'archived' && task.archivedAt === null) return false;
      if (query?.projectId && task.projectId !== query.projectId) return false;
      return true;
    });
  }

  async getTask(taskId: string): Promise<TaskDetail> {
    this.assertAuthorized();
    const task = this.tasks.find((item) => item.id === taskId);
    if (!task) throw new Error('Task not found');
    const subtasks = this.tasks.filter((item) => item.parentTaskId === taskId);
    return {
      ...task,
      blockedByStatuses: [],
      subtasks,
      subtaskRollup: computeSubtaskRollup(subtasks.map((s) => s.status)),
      activities: [],
      incomingHandoffs: [],
      outgoingHandoffs: [],
    };
  }

  async createTask(_input: CreateTaskInput): Promise<Task> {
    this.mutations.push('createTask');
    throw new Error('Unexpected mutation: createTask');
  }

  async updateTask(_taskId: string, _input: UpdateTaskInput): Promise<Task> {
    this.mutations.push('updateTask');
    throw new Error('Unexpected mutation: updateTask');
  }

  async listArtisans(): Promise<Artisan[]> {
    this.assertAuthorized();
    return [...this.artisans];
  }

  async listPendingReviews(projectId: string): Promise<PendingReviewItem[]> {
    this.assertAuthorized();
    return this.tasks
      .filter((t) => t.projectId === projectId && t.status === 'awaiting_review' && !t.archivedAt)
      .map((task) => ({
        task: {
          id: task.id,
          projectId: task.projectId,
          parentTaskId: task.parentTaskId,
          title: task.title,
          status: task.status,
          priority: task.priority,
          tags: task.tags,
          requiredCapabilities: task.requiredCapabilities,
          preferredCapabilities: task.preferredCapabilities,
          routingMode: task.routingMode,
          blockedBy: task.blockedBy,
          requireReview: task.requireReview,
          assigneeId: task.assigneeId,
          budgetUsd: task.budgetUsd,
          totalCostUsd: 0,
          unroutableNotifiedAt: task.unroutableNotifiedAt,
          revisionCount: task.revisionCount,
          archivedAt: task.archivedAt,
          updatedAt: task.updatedAt,
        },
        latestRound: null,
        waitingSince: task.updatedAt,
        deliverableCount: 0,
      }));
  }

  async listPlaybooks(): Promise<ProjectPlaybook[]> {
    return [];
  }

  async getProjectGraph(projectId: string): Promise<ProjectTaskGraphResponse> {
    return {
      projectId,
      nodes: [],
      edges: [],
      criticalPathTaskIds: [],
      blockedChainCount: 0,
      nodesTotal: 0,
      truncated: false,
    };
  }

  async listBlueprints(): Promise<TaskBlueprint[]> {
    return [];
  }

  async listSchedules(): Promise<RecurringTaskSchedule[]> {
    return [];
  }

  async getProjectTelemetry(projectId: string): Promise<ProjectTelemetrySummary> {
    return {
      projectId,
      usage: createEmptyUsageRollup(),
      taskCounts: { total: this.tasks.length, completed: 0, failed: 0, inProgress: 0 },
      totalRetries: 0,
      budgetExceededTaskIds: [],
      byArtisan: {},
    };
  }

  async getProjectTimeline(projectId: string): Promise<ProjectTimelineResponse> {
    return {
      projectId,
      rangeStart: null,
      rangeEnd: null,
      events: [],
      tasks: [],
      artisans: [...this.artisans],
    };
  }

  async getArtisanActivities(idOrHandle: string): Promise<ArtisanActivityFeedResponse> {
    const artisan = this.artisans.find((a) => a.handle === idOrHandle || a.id === idOrHandle);
    if (!artisan) throw new Error('Artisan not found');
    return { artisan, activeTasks: [], activities: [] };
  }

  async registerArtisan(_input: RegisterArtisanInput): Promise<Artisan> {
    this.mutations.push('registerArtisan');
    throw new Error('Unexpected mutation: registerArtisan');
  }

  async updateArtisan(_id: string, _input: UpdateArtisanInput): Promise<Artisan> {
    this.mutations.push('updateArtisan');
    throw new Error('Unexpected mutation: updateArtisan');
  }

  async rotateArtisanApiKey(_id: string): Promise<{ apiKey: string; artisan: Artisan }> {
    this.mutations.push('rotateArtisanApiKey');
    throw new Error('Unexpected mutation: rotateArtisanApiKey');
  }

  async revokeArtisanApiKey(_id: string): Promise<Artisan> {
    this.mutations.push('revokeArtisanApiKey');
    throw new Error('Unexpected mutation: revokeArtisanApiKey');
  }

  async assignTask(_taskId: string, _assigneeId: string): Promise<Task> {
    this.mutations.push('assignTask');
    throw new Error('Unexpected mutation: assignTask');
  }

  async cancelTask(_taskId: string): Promise<Task> {
    this.mutations.push('cancelTask');
    throw new Error('Unexpected mutation: cancelTask');
  }

  async requeueTask(_taskId: string): Promise<Task> {
    this.mutations.push('requeueTask');
    throw new Error('Unexpected mutation: requeueTask');
  }

  async resolveReview(_taskId: string, _input: ResolveReviewInput): Promise<Task> {
    this.mutations.push('resolveReview');
    throw new Error('Unexpected mutation: resolveReview');
  }

  async archiveTask(_taskId: string): Promise<ArchiveTaskResult> {
    this.mutations.push('archiveTask');
    throw new Error('Unexpected mutation: archiveTask');
  }

  async unarchiveTask(_taskId: string): Promise<UnarchiveTaskResult> {
    this.mutations.push('unarchiveTask');
    throw new Error('Unexpected mutation: unarchiveTask');
  }

  async archiveCompleted(_projectId?: string): Promise<ArchiveCompletedResult> {
    this.mutations.push('archiveCompleted');
    throw new Error('Unexpected mutation: archiveCompleted');
  }

  async addWebhook(
    _projectId: string,
    _input: WebhookSubscriptionInput,
  ): Promise<WebhookSubscription> {
    this.mutations.push('addWebhook');
    throw new Error('Unexpected mutation: addWebhook');
  }

  async deleteWebhook(_projectId: string, _webhookId: string): Promise<void> {
    this.mutations.push('deleteWebhook');
    throw new Error('Unexpected mutation: deleteWebhook');
  }

  async createPlaybook(_input: CreatePlaybookInput): Promise<ProjectPlaybook> {
    this.mutations.push('createPlaybook');
    throw new Error('Unexpected mutation: createPlaybook');
  }

  async updatePlaybook(_id: string, _input: UpdatePlaybookInput): Promise<ProjectPlaybook> {
    this.mutations.push('updatePlaybook');
    throw new Error('Unexpected mutation: updatePlaybook');
  }

  async deletePlaybook(_id: string): Promise<void> {
    this.mutations.push('deletePlaybook');
    throw new Error('Unexpected mutation: deletePlaybook');
  }

  async createBlueprint(_input: CreateBlueprintInput): Promise<TaskBlueprint> {
    this.mutations.push('createBlueprint');
    throw new Error('Unexpected mutation: createBlueprint');
  }

  async updateBlueprint(_id: string, _input: UpdateBlueprintInput): Promise<TaskBlueprint> {
    this.mutations.push('updateBlueprint');
    throw new Error('Unexpected mutation: updateBlueprint');
  }

  async deleteBlueprint(_id: string): Promise<void> {
    this.mutations.push('deleteBlueprint');
    throw new Error('Unexpected mutation: deleteBlueprint');
  }

  async instantiateBlueprint(
    _idOrSlug: string,
    _input: InstantiateBlueprintInput,
  ): Promise<InstantiateBlueprintResult> {
    this.mutations.push('instantiateBlueprint');
    throw new Error('Unexpected mutation: instantiateBlueprint');
  }

  async createSchedule(
    _projectId: string,
    _input: CreateRecurringScheduleInput,
  ): Promise<RecurringTaskSchedule> {
    this.mutations.push('createSchedule');
    throw new Error('Unexpected mutation: createSchedule');
  }

  async updateSchedule(
    _id: string,
    _input: UpdateRecurringScheduleInput,
  ): Promise<RecurringTaskSchedule> {
    this.mutations.push('updateSchedule');
    throw new Error('Unexpected mutation: updateSchedule');
  }

  async deleteSchedule(_id: string): Promise<void> {
    this.mutations.push('deleteSchedule');
    throw new Error('Unexpected mutation: deleteSchedule');
  }

  async triggerSchedule(_id: string): Promise<ScheduleTriggerResult> {
    this.mutations.push('triggerSchedule');
    throw new Error('Unexpected mutation: triggerSchedule');
  }

  subscribeEvents(
    _projectId: string | null,
    onEvent: (event: WorkshopEventEnvelope) => void,
    onStatus?: (status: 'connected' | 'reconnecting') => void,
  ): () => void {
    this.listeners.add(onEvent);
    onStatus?.('connected');
    return () => {
      this.listeners.delete(onEvent);
    };
  }
}

function readPersistedTour() {
  const raw = window.localStorage.getItem(TOUR_STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

describe('Workshop Tour Seam (SPEC-0004)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(TOUR_STORAGE_KEY);
    window.sessionStorage.removeItem(CREDENTIAL_STORAGE_KEY);
    window.history.pushState({}, '', '/');
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.removeItem(TOUR_STORAGE_KEY);
    window.sessionStorage.removeItem(CREDENTIAL_STORAGE_KEY);
    window.history.pushState({}, '', '/');
    await i18n.changeLanguage('en');
  });

  describe('first-visit auto-prompt & boot gating', () => {
    it.each(['/', '/tasks', '/atelier'] as const)(
      'auto-opens the Welcome Prompt after initial boot succeeds on %s',
      async (route) => {
        const transport = new TourFakeWorkshopTransport();
        render(<App transport={transport} initialPath={route} />);

        const dialog = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
        expect(within(dialog).getByRole('button', { name: /Quick Tour/i })).toBeInTheDocument();
        expect(within(dialog).getByText(/4 steps/i)).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: /Full Tour/i })).toBeInTheDocument();
        expect(within(dialog).getByText(/7 steps/i)).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: /^Skip$/i })).toBeInTheDocument();
        expect(transport.mutations).toEqual([]);
      },
    );

    it('suppresses auto-prompt on initial 401 boot failure and triggers once Access token succeeds', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport({ requireAuth: true });
      render(<App transport={transport} />);

      expect(await screen.findByText(/401/)).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Access/i }));
      const tokenInput = screen
        .getAllByLabelText(/Token/i)
        .find((el) => el.tagName === 'INPUT') as HTMLInputElement;
      await user.type(tokenInput, 'foreman-secret');
      await user.click(screen.getByRole('button', { name: /Use token/i }));

      expect(await screen.findByRole('dialog', { name: /Welcome to Kobo/i })).toBeInTheDocument();
      expect(transport.mutations).toEqual([]);
    });

    it('suppresses auto-prompt while another modal is already open', async () => {
      const user = userEvent.setup();
      let releaseBoot!: () => void;
      const bootGate = new Promise<void>((resolve) => {
        releaseBoot = resolve;
      });
      const transport = new TourFakeWorkshopTransport({ listProjectsGate: () => bootGate });
      render(<App transport={transport} />);

      // Open Create Task modal before initial workspace boot finishes
      await user.click(screen.getByRole('button', { name: /New Task/i }));
      expect(screen.getByRole('dialog', { name: /Create Workshop Task/i })).toBeInTheDocument();

      await act(async () => {
        releaseBoot();
      });

      await waitFor(() => {
        expect(screen.getAllByText(/Default Workshop/i).length).toBeGreaterThan(0);
      });
      expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: /Create Workshop Task/i })).toBeInTheDocument();
    });
  });

  describe('Welcome Prompt dismissal persistence', () => {
    it('persists skipped state when clicking Skip and does not auto-prompt on remount', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();
      const firstMount = render(<App transport={transport} />);

      const dialog = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(dialog).getByRole('button', { name: /^Skip$/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();
      });
      expect(readPersistedTour()).toEqual({ status: 'skipped', version: TOUR_SCHEMA_VERSION });

      firstMount.unmount();

      render(<App transport={transport} />);
      expect((await screen.findAllByText(/Default Workshop/i)).length).toBeGreaterThan(0);
      expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();
    });

    it('persists skipped state on native dialog Escape/close and close button dismissal', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();

      // Dismiss via native <dialog> close (browser Escape / closedby="any" dismissal path)
      const firstMount = render(<App transport={transport} />);
      const dialog = (await screen.findByRole('dialog', {
        name: /Welcome to Kobo/i,
      })) as HTMLDialogElement;
      act(() => {
        dialog.close();
      });

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();
      });
      expect(readPersistedTour()).toEqual({ status: 'skipped', version: TOUR_SCHEMA_VERSION });
      firstMount.unmount();

      // Clear state and test close button dismissal
      window.localStorage.removeItem(TOUR_STORAGE_KEY);
      const secondMount = render(<App transport={transport} />);
      const secondDialog = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(secondDialog).getByRole('button', { name: /Close/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();
      });
      expect(readPersistedTour()).toEqual({ status: 'skipped', version: TOUR_SCHEMA_VERSION });
      secondMount.unmount();

      // Remount should remain quiet
      render(<App transport={transport} />);
      expect((await screen.findAllByText(/Default Workshop/i)).length).toBeGreaterThan(0);
      expect(screen.queryByRole('dialog', { name: /Welcome to Kobo/i })).not.toBeInTheDocument();
    });
  });

  describe('Quick Tour (4 steps) & Full Tour (7 steps) cross-route journeys', () => {
    it('completes the Quick Tour across / -> /tasks -> /atelier with buttons, keyboard nav, focus trap, and zero writes', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} />);

      const launcher = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(launcher).getByRole('button', { name: /Quick Tour/i }));

      // Step 1 of 4 on /
      let tourCard = await screen.findByRole('dialog', { name: /Workshop Stage/i });
      expect(within(tourCard).getByText('Step 1 of 4')).toBeInTheDocument();
      expect(within(tourCard).getByRole('button', { name: /^Back$/i })).toBeDisabled();
      expect(window.location.pathname).toBe('/');

      // Focus trap: Tab cycles strictly within the tour dialog card
      await waitFor(() => {
        expect(tourCard.contains(document.activeElement)).toBe(true);
      });
      for (let i = 0; i < 6; i += 1) {
        await user.tab();
        expect(tourCard.contains(document.activeElement)).toBe(true);
      }
      await user.tab({ shift: true });
      expect(tourCard.contains(document.activeElement)).toBe(true);

      // Step 2 of 4 on / via Next button
      await user.click(within(tourCard).getByRole('button', { name: /^Next$/i }));
      tourCard = await screen.findByRole('dialog', { name: /Commission Work & Connect Artisans/i });
      expect(within(tourCard).getByText('Step 2 of 4')).toBeInTheDocument();
      expect(within(tourCard).getByRole('button', { name: /^Back$/i })).toBeEnabled();
      expect(window.location.pathname).toBe('/');

      // Step 3 of 4 on /tasks via ArrowRight
      await user.keyboard('{ArrowRight}');
      tourCard = await screen.findByRole('dialog', { name: /Tasks Page, Views & Blueprints/i });
      expect(within(tourCard).getByText('Step 3 of 4')).toBeInTheDocument();
      expect(window.location.pathname).toBe('/tasks');

      // Step backward via ArrowLeft -> back to step 2 on /
      await user.keyboard('{ArrowLeft}');
      tourCard = await screen.findByRole('dialog', { name: /Commission Work & Connect Artisans/i });
      expect(within(tourCard).getByText('Step 2 of 4')).toBeInTheDocument();
      expect(window.location.pathname).toBe('/');

      // Forward to step 3 (/tasks) and step 4 (/atelier)
      await user.click(within(tourCard).getByRole('button', { name: /^Next$/i }));
      tourCard = await screen.findByRole('dialog', { name: /Tasks Page, Views & Blueprints/i });
      await user.click(within(tourCard).getByRole('button', { name: /^Next$/i }));
      tourCard = await screen.findByRole('dialog', {
        name: /Atelier, Director Mode & Sprite Loupe/i,
      });
      expect(within(tourCard).getByText('Step 4 of 4')).toBeInTheDocument();
      expect(window.location.pathname).toBe('/atelier');

      // Finish returns to origin route (/) and persists completed quick track
      await user.click(within(tourCard).getByRole('button', { name: /^Finish$/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(window.location.pathname).toBe('/');
      expect(readPersistedTour()).toEqual({
        status: 'completed',
        track: 'quick',
        version: TOUR_SCHEMA_VERSION,
      });
      expect(transport.mutations).toEqual([]);
    });

    it('completes the Full Tour (7 steps) across /, /tasks, and /atelier with zero writes', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} />);

      const launcher = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(launcher).getByRole('button', { name: /Full Tour/i }));

      const expectedSteps: Array<{ title: RegExp; progress: string; route: string }> = [
        { title: /Workshop Stage/i, progress: 'Step 1 of 7', route: '/' },
        { title: /Review Counter & Review Queue/i, progress: 'Step 2 of 7', route: '/' },
        { title: /Commission Tasks & Switch Projects/i, progress: 'Step 3 of 7', route: '/' },
        { title: /Artisans & Foreman Controls/i, progress: 'Step 4 of 7', route: '/' },
        { title: /Tasks Page, Views & Blueprints/i, progress: 'Step 5 of 7', route: '/tasks' },
        {
          title: /Atelier, Director Mode & Sprite Loupe/i,
          progress: 'Step 6 of 7',
          route: '/atelier',
        },
        {
          title: /Relaunch the Workshop Tour Anytime/i,
          progress: 'Step 7 of 7',
          route: '/atelier',
        },
      ];

      for (let i = 0; i < expectedSteps.length; i += 1) {
        const expected = expectedSteps[i];
        const card = await screen.findByRole('dialog', { name: expected.title });
        expect(within(card).getByText(expected.progress)).toBeInTheDocument();
        expect(window.location.pathname).toBe(expected.route);

        if (i < expectedSteps.length - 1) {
          await user.click(within(card).getByRole('button', { name: /^Next$/i }));
        } else {
          await user.click(within(card).getByRole('button', { name: /^Finish$/i }));
        }
      }

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(window.location.pathname).toBe('/');
      expect(readPersistedTour()).toEqual({
        status: 'completed',
        track: 'full',
        version: TOUR_SCHEMA_VERSION,
      });
      expect(transport.mutations).toEqual([]);
    });

    it('falls back cleanly to a usable centered card when a step target anchor is missing or hidden', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} />);

      const launcher = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(launcher).getByRole('button', { name: /Quick Tour/i }));

      // Remove the step-2 anchor element from the DOM before advancing to it
      document.querySelector('[data-tour-id="new-task"]')?.remove();

      const step1 = await screen.findByRole('dialog', { name: /Workshop Stage/i });
      await user.click(within(step1).getByRole('button', { name: /^Next$/i }));

      const step2 = await screen.findByRole('dialog', {
        name: /Commission Work & Connect Artisans/i,
      });
      expect(within(step2).getByText('Step 2 of 4')).toBeInTheDocument();
      expect(within(step2).getByRole('button', { name: /^Next$/i })).toBeEnabled();

      // Escape exits cleanly even from centered-card fallback
      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(readPersistedTour()).toEqual({
        status: 'skipped',
        track: 'quick',
        version: TOUR_SCHEMA_VERSION,
      });
      expect(transport.mutations).toEqual([]);
    });
  });

  describe('origin-route restoration & closing pre-existing overlays', () => {
    it('returns to /tasks after finishing a tour started from /tasks', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} initialPath="/tasks" />);

      const launcher = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(launcher).getByRole('button', { name: /Quick Tour/i }));

      // Navigates to step 1 on /
      let card = await screen.findByRole('dialog', { name: /Workshop Stage/i });
      expect(window.location.pathname).toBe('/');

      await user.click(within(card).getByRole('button', { name: /^Next$/i }));
      card = await screen.findByRole('dialog', { name: /Commission Work & Connect Artisans/i });
      await user.click(within(card).getByRole('button', { name: /^Next$/i }));
      card = await screen.findByRole('dialog', { name: /Tasks Page, Views & Blueprints/i });
      await user.click(within(card).getByRole('button', { name: /^Next$/i }));
      card = await screen.findByRole('dialog', { name: /Atelier, Director Mode & Sprite Loupe/i });
      await user.click(within(card).getByRole('button', { name: /^Finish$/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(window.location.pathname).toBe('/tasks');
      expect(transport.mutations).toEqual([]);
    });

    it('returns to /atelier after skipping a tour started from /atelier', async () => {
      const user = userEvent.setup();
      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} initialPath="/atelier" />);

      const launcher = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(launcher).getByRole('button', { name: /Quick Tour/i }));

      // Step 1 navigates to /
      const card = await screen.findByRole('dialog', { name: /Workshop Stage/i });
      expect(window.location.pathname).toBe('/');

      await user.click(within(card).getByRole('button', { name: /^Skip$/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(window.location.pathname).toBe('/atelier');
      expect(readPersistedTour()).toEqual({
        status: 'skipped',
        track: 'quick',
        version: TOUR_SCHEMA_VERSION,
      });
      expect(transport.mutations).toEqual([]);
    });

    it('closes an open Review Queue or Task Inspector before starting the active tour', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem(
        TOUR_STORAGE_KEY,
        JSON.stringify({ status: 'completed', track: 'quick', version: TOUR_SCHEMA_VERSION }),
      );
      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} />);

      expect((await screen.findAllByText(/Default Workshop/i)).length).toBeGreaterThan(0);

      // Open Review Queue drawer first
      await user.click(screen.getByRole('button', { name: /1 awaiting review/i }));
      expect(await screen.findByRole('dialog', { name: /Review Queue/i })).toBeInTheDocument();

      // Relaunch tour via header trigger and start Quick Tour
      await user.click(screen.getByRole('button', { name: /Open Workshop Tour/i }));
      const launcher = await screen.findByRole('dialog', { name: /Workshop Tour/i });
      await user.click(within(launcher).getByRole('button', { name: /Quick Tour/i }));

      await screen.findByRole('dialog', { name: /Workshop Stage/i });
      expect(screen.queryByRole('dialog', { name: /Review Queue/i })).not.toBeInTheDocument();

      // Exit tour, open Task Inspector, then relaunch tour again
      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      const table = await screen.findByRole('table');
      await user.click(within(table).getByText('Inspect forged lantern'));
      expect(await screen.findByLabelText(/^Task Title$/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /Open Workshop Tour/i }));
      const secondLauncher = await screen.findByRole('dialog', { name: /Workshop Tour/i });
      await user.click(within(secondLauncher).getByRole('button', { name: /Quick Tour/i }));

      await screen.findByRole('dialog', { name: /Workshop Stage/i });
      expect(screen.queryByLabelText(/^Task Title$/i)).not.toBeInTheDocument();
      expect(transport.mutations).toEqual([]);
    });
  });

  describe('header relaunch trigger & Viewer mode', () => {
    it.each(['/', '/tasks', '/atelier'] as const)(
      'relaunches the Launcher Dialog with Close instead of Skip from %s',
      async (route) => {
        const user = userEvent.setup();
        window.localStorage.setItem(
          TOUR_STORAGE_KEY,
          JSON.stringify({ status: 'completed', track: 'full', version: TOUR_SCHEMA_VERSION }),
        );
        const transport = new TourFakeWorkshopTransport();
        render(<App transport={transport} initialPath={route} />);

        const trigger = await screen.findByRole('button', { name: /Open Workshop Tour/i });
        await user.click(trigger);

        const launcher = await screen.findByRole('dialog', { name: /Workshop Tour/i });
        expect(within(launcher).getByRole('button', { name: /Quick Tour/i })).toBeInTheDocument();
        expect(within(launcher).getByRole('button', { name: /Full Tour/i })).toBeInTheDocument();
        expect(within(launcher).queryByRole('button', { name: /^Skip$/i })).not.toBeInTheDocument();

        const closeButtons = within(launcher).getAllByRole('button', { name: /^Close$/i });
        expect(closeButtons.length).toBeGreaterThan(0);
        await user.click(closeButtons[closeButtons.length - 1]);

        await waitFor(() => {
          expect(screen.queryByRole('dialog', { name: /Workshop Tour/i })).not.toBeInTheDocument();
        });
        // Closing relaunch preserves prior completion state
        expect(readPersistedTour()).toEqual({
          status: 'completed',
          track: 'full',
          version: TOUR_SCHEMA_VERSION,
        });
        expect(transport.mutations).toEqual([]);
      },
    );

    it('supports first-visit prompt and header relaunch in Viewer mode with zero write calls', async () => {
      const user = userEvent.setup();
      window.sessionStorage.setItem(
        CREDENTIAL_STORAGE_KEY,
        JSON.stringify({ token: 'viewer-token', kind: 'viewer' }),
      );
      const transport = new TourFakeWorkshopTransport({ requireAuth: true });
      render(<App transport={transport} />);

      const welcome = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(welcome).getByRole('button', { name: /Quick Tour/i }));

      const step1 = await screen.findByRole('dialog', { name: /Workshop Stage/i });
      await user.click(within(step1).getByRole('button', { name: /^Skip$/i }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });

      // Relaunch via header Tour trigger in Viewer mode
      await user.click(screen.getByRole('button', { name: /Open Workshop Tour/i }));
      const relaunch = await screen.findByRole('dialog', { name: /Workshop Tour/i });
      expect(within(relaunch).queryByRole('button', { name: /^Skip$/i })).not.toBeInTheDocument();
      expect(within(relaunch).getAllByRole('button', { name: /^Close$/i }).length).toBeGreaterThan(
        0,
      );
      expect(transport.mutations).toEqual([]);
    });
  });

  describe('private-mode localStorage resilience & 4-locale localization', () => {
    it('degrades cleanly without errors when localStorage throws', async () => {
      const user = userEvent.setup();
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('QuotaExceededError');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new DOMException('SecurityError');
      });

      const transport = new TourFakeWorkshopTransport();
      render(<App transport={transport} />);

      const welcome = await screen.findByRole('dialog', { name: /Welcome to Kobo/i });
      await user.click(within(welcome).getByRole('button', { name: /Quick Tour/i }));

      const step1 = await screen.findByRole('dialog', { name: /Workshop Stage/i });
      await user.click(within(step1).getByRole('button', { name: /^Skip$/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(transport.mutations).toEqual([]);
    });

    it.each([
      {
        locale: 'en',
        welcomeTitle: /Welcome to Kobo/i,
        quickBadge: /4 steps/i,
        fullBadge: /7 steps/i,
        tourTriggerAria: /Open Workshop Tour/i,
      },
      {
        locale: 'ja',
        welcomeTitle: /Kobo \(工房\) へようこそ/,
        quickBadge: /4ステップ/,
        fullBadge: /7ステップ/,
        tourTriggerAria: /工房ツアーを開く/,
      },
      {
        locale: 'zh-CN',
        welcomeTitle: /欢迎来到 Kobo \(工房\)/,
        quickBadge: /4 步/,
        fullBadge: /7 步/,
        tourTriggerAria: /打开工坊导览/,
      },
      {
        locale: 'zh-TW',
        welcomeTitle: /歡迎來到 Kobo \(工房\)/,
        quickBadge: /4 步/,
        fullBadge: /7 步/,
        tourTriggerAria: /開啟工坊導覽/,
      },
    ] as const)(
      'renders localized Welcome Prompt and header Tour trigger in $locale',
      async ({ locale, welcomeTitle, quickBadge, fullBadge, tourTriggerAria }) => {
        await i18n.changeLanguage(locale);
        const transport = new TourFakeWorkshopTransport();
        render(<App transport={transport} />);

        const welcome = await screen.findByRole('dialog', { name: welcomeTitle });
        expect(within(welcome).getByText(quickBadge)).toBeInTheDocument();
        expect(within(welcome).getByText(fullBadge)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: tourTriggerAria })).toBeInTheDocument();
        expect(transport.mutations).toEqual([]);
      },
    );
  });
});

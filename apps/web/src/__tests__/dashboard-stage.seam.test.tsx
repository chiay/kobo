import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import {
  DEFAULT_ARTISAN_SCOPES,
  computeSubtaskRollup,
  createDefaultReviewPolicy,
  createEmptyUsageRollup,
  evaluateClearShelf,
  resolveSpriteConfig,
  type ArchiveCompletedResult,
  type ArchiveTaskResult,
  type Artisan,
  type CreatePlaybookInput,
  type CreateProjectInput,
  type CreateTaskInput,
  type ListTasksQuery,
  type ArtisanActivityFeedResponse,
  type PendingReviewItem,
  type Project,
  type ProjectPlaybook,
  type TaskHandoff,
  type ProjectTimelineResponse,
  type TaskActivity,
  type TimelineEvent,
  type ResolveReviewInput,
  type Task,
  type TaskDetail,
  type UnarchiveTaskResult,
  type UpdateArtisanInput,
  type UpdatePlaybookInput,
  type UpdateProjectInput,
  type UpdateTaskInput,
  type WorkshopEventEnvelope,
} from '@kobo/shared';
import { App } from '../App';
import { AxiosSseWorkshopTransport, type WorkshopTransport } from '../api/transport';
import { projectWorkshopScene } from '../workshop/sceneProjection';
import {
  ATELIER_FURNITURE_RECTS,
  buildLifecycleErrandWaypoints,
  isObstacleTile,
  STAGE_FURNITURE_RECTS,
} from '../workshop/choreography';
import {
  ATELIER_LAYOUT,
  STAGE_LAYOUT,
  stepWorkshopActors,
  type ActorRuntime,
} from '../workshop/workshopCanvasRenderer';
import type { ProjectedArtisan } from '../workshop/sceneProjection';

class FakeWorkshopTransport implements WorkshopTransport {
  projects: Project[];
  tasks: Task[];
  artisans: Artisan[];
  private listeners = new Set<(event: WorkshopEventEnvelope) => void>();
  private statusListeners = new Set<(status: 'connected' | 'reconnecting') => void>();

  constructor(seed?: { projects?: Project[]; tasks?: Task[]; artisans?: Artisan[] }) {
    const now = '2026-11-29T12:00:00.000Z';
    this.projects = seed?.projects ?? [
      {
        id: 'proj-default',
        slug: 'default',
        name: 'Default Workshop',
        description: 'Built-in Kobo pool',
        webhooks: [],
        reviewPolicy: createDefaultReviewPolicy(),
        createdAt: now,
        updatedAt: now,
      },
    ];
    this.tasks = seed?.tasks ?? [];
    this.artisans = seed?.artisans ?? [];
  }

  async listProjects(): Promise<Project[]> {
    return [...this.projects];
  }

  async createProject(input: CreateProjectInput): Promise<Project> {
    const now = new Date().toISOString();
    const project: Project = {
      id: `proj-${this.projects.length + 1}`,
      slug: input.slug,
      name: input.name,
      description: input.description ?? '',
      webhooks: [],
      reviewPolicy: { ...createDefaultReviewPolicy(), ...(input.reviewPolicy ?? {}) },
      createdAt: now,
      updatedAt: now,
    };
    this.projects.push(project);
    return project;
  }

  lastResolveReview: { taskId: string; input: ResolveReviewInput } | null = null;
  lastUpdateProject: { projectId: string; input: UpdateProjectInput } | null = null;

  async updateProject(projectId: string, input: UpdateProjectInput): Promise<Project> {
    const project = this.projects.find((proj) => proj.id === projectId);
    if (!project) throw new Error('Project not found');
    this.lastUpdateProject = { projectId, input };
    Object.assign(project, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.reviewPolicy !== undefined
        ? { reviewPolicy: { ...createDefaultReviewPolicy(), ...input.reviewPolicy } }
        : {}),
      updatedAt: new Date().toISOString(),
    });
    return { ...project };
  }

  async listPendingReviews(projectId: string): Promise<PendingReviewItem[]> {
    return this.tasks
      .filter((t) => t.projectId === projectId && t.status === 'awaiting_review' && !t.archivedAt)
      .map((task) => {
        const rounds = task.reviewRounds ?? [];
        const latestRound =
          [...rounds].reverse().find((r) => r.status === 'pending') ??
          (rounds.length ? rounds[rounds.length - 1] : null);
        return {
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
            totalCostUsd: task.usageTotals?.totalCostUsd ?? 0,
            unroutableNotifiedAt: task.unroutableNotifiedAt,
            revisionCount: task.revisionCount ?? 0,
            archivedAt: task.archivedAt,
            updatedAt: task.updatedAt,
          },
          latestRound,
          waitingSince: latestRound?.submittedAt ?? task.updatedAt,
          deliverableCount: latestRound?.deliverables?.length ?? 0,
        } satisfies PendingReviewItem;
      })
      .sort((a, b) => a.waitingSince.localeCompare(b.waitingSince));
  }

  async listTasks(query?: ListTasksQuery): Promise<Task[]> {
    const archivedScope = query?.archived ?? 'active';
    return this.tasks.filter((t) => {
      if (archivedScope === 'active' && t.archivedAt !== null) return false;
      if (archivedScope === 'archived' && t.archivedAt === null) return false;
      if (query?.projectId && t.projectId !== query.projectId) return false;
      if (query?.status && t.status !== query.status) return false;
      if (query?.search && !t.title.toLowerCase().includes(query.search.toLowerCase()))
        return false;
      return true;
    });
  }

  async getTask(taskId: string): Promise<TaskDetail> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error('Not found');
    const subtasks = this.tasks.filter((t) => t.parentTaskId === taskId);
    const activities: TaskDetail['activities'] = [
      {
        id: `act-${task.id}-1`,
        taskId: task.id,
        actorType: 'foreman',
        actorId: 'foreman',
        kind: 'created',
        message: 'Task created',
        fromStatus: null,
        toStatus: task.status,
        createdAt: task.createdAt,
      },
      ...(this.extraActivities.get(task.id) ?? []),
    ];
    return {
      ...task,
      blockedByStatuses: [],
      subtasks,
      subtaskRollup: computeSubtaskRollup(subtasks.map((s) => s.status)),
      activities,
      incomingHandoffs: this.incomingHandoffsByTask.get(taskId) ?? [],
      outgoingHandoffs: [],
    };
  }

  private extraActivities = new Map<string, TaskDetail['activities']>();

  async createTask(input: CreateTaskInput): Promise<Task> {
    const now = new Date().toISOString();
    const task: Task = {
      id: `task-${this.tasks.length + 1}`,
      projectId: input.projectId ?? this.projects[0].id,
      parentTaskId: input.parentTaskId ?? null,
      title: input.title,
      description: input.description ?? '',
      status:
        input.scheduledAt || (input.blockedBy && input.blockedBy.length > 0) ? 'pending' : 'ready',
      priority: input.priority ?? 1,
      tags: input.tags ?? [],
      requiredCapabilities: input.requiredCapabilities ?? [],

      preferredCapabilities: input.preferredCapabilities ?? [],
      routingMode: input.routingMode ?? 'strict',
      budgetUsd: input.budgetUsd ?? null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: input.blockedBy ?? [],
      scheduledAt: input.scheduledAt ?? null,
      requireReview: input.requireReview ?? false,
      assigneeId: null,
      leaseDurationSeconds: input.leaseDurationSeconds ?? 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: input.maxRetries ?? 3,
      result: null,
      failureReason: null,
      reviewChecklist: (input.reviewChecklist ?? []).map((item, i) => ({
        id: item.id ?? `check-${i + 1}`,
        label: item.label,
        required: item.required ?? true,
        checked: item.checked ?? false,
        checkedBy: null,
        ...(item.note !== undefined ? { note: item.note } : {}),
      })),
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.unshift(task);
    return task;
  }

  async updateTask(taskId: string, input: UpdateTaskInput): Promise<Task> {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) throw new Error('Not found');
    const { reviewChecklist: inputChecklist, ...restInput } = input;
    this.tasks[idx] = {
      ...this.tasks[idx],
      ...restInput,
      ...(inputChecklist !== undefined
        ? {
            reviewChecklist: inputChecklist.map((item, i) => ({
              id: item.id ?? `check-${i + 1}`,
              label: item.label,
              required: item.required ?? true,
              checked: item.checked ?? false,
              checkedBy: null,
              ...(item.note !== undefined ? { note: item.note } : {}),
            })),
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    return this.tasks[idx];
  }

  async listArtisans(): Promise<Artisan[]> {
    return [...this.artisans];
  }

  async registerArtisan(input: {
    handle: string;
    name: string;
    capabilities?: string[];
    spriteConfig?: Artisan['spriteConfig'];
  }): Promise<Artisan> {
    const now = new Date().toISOString();
    const artisan: Artisan = {
      id: `art-${this.artisans.length + 1}`,
      handle: input.handle,
      name: input.name,
      capabilities: input.capabilities ?? [],
      scopes: [...DEFAULT_ARTISAN_SCOPES],
      allowedProjectIds: null,
      spriteConfig: input.spriteConfig ?? {
        archetype: 'blacksmith',
        primaryColor: '#c2410c',
        accentColor: '#fbbf24',
      },
      presenceStatus: 'idle',
      currentTaskId: null,
      maxConcurrentTasks: 1,
      activeTaskIds: [],
      usageTotals: createEmptyUsageRollup(),
      hasApiKey: false,
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.artisans.push(artisan);
    return artisan;
  }

  async rotateArtisanApiKey(id: string): Promise<{ apiKey: string; artisan: Artisan }> {
    const art = this.artisans.find((a) => a.id === id);
    if (!art) throw new Error('Artisan not found');
    art.hasApiKey = true;
    return { apiKey: 'kobo_test_key_123456', artisan: { ...art } };
  }

  async revokeArtisanApiKey(id: string): Promise<Artisan> {
    const art = this.artisans.find((a) => a.id === id);
    if (!art) throw new Error('Artisan not found');
    art.hasApiKey = false;
    return { ...art };
  }

  lastUpdateArtisan: { id: string; input: UpdateArtisanInput } | null = null;

  async updateArtisan(id: string, input: UpdateArtisanInput): Promise<Artisan> {
    const art = this.artisans.find((a) => a.id === id);
    if (!art) throw new Error('Artisan not found');
    this.lastUpdateArtisan = { id, input };
    Object.assign(art, input, { updatedAt: new Date().toISOString() });
    return { ...art };
  }

  playbooks: ProjectPlaybook[] = [];
  incomingHandoffsByTask = new Map<string, TaskHandoff[]>();

  async listPlaybooks(projectId?: string): Promise<ProjectPlaybook[]> {
    return this.playbooks.filter(
      (playbook) => playbook.projectId === null || playbook.projectId === projectId,
    );
  }

  async createPlaybook(input: CreatePlaybookInput): Promise<ProjectPlaybook> {
    const now = new Date().toISOString();
    const playbook: ProjectPlaybook = {
      id: `playbook-${this.playbooks.length + 1}`,
      projectId: input.projectId ?? null,
      slug: input.slug,
      title: input.title,
      description: input.description ?? '',
      template: input.template,
      variables: (input.variables ?? []).map((variable) => ({
        name: variable.name,
        description: variable.description ?? '',
        required: variable.required ?? false,
        ...(variable.defaultValue ? { defaultValue: variable.defaultValue } : {}),
      })),
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
    };
    this.playbooks.push(playbook);
    return playbook;
  }

  async updatePlaybook(id: string, input: UpdatePlaybookInput): Promise<ProjectPlaybook> {
    const playbook = this.playbooks.find((candidate) => candidate.id === id);
    if (!playbook) throw new Error('Playbook not found');
    Object.assign(playbook, input, { updatedAt: new Date().toISOString() });
    return { ...playbook };
  }

  async deletePlaybook(id: string): Promise<void> {
    this.playbooks = this.playbooks.filter((playbook) => playbook.id !== id);
  }

  async assignTask(taskId: string, assigneeId: string): Promise<Task> {
    const t = this.tasks.find((item) => item.id === taskId);
    if (!t) throw new Error('Not found');
    t.status = 'in_progress';
    t.assigneeId = assigneeId;
    return { ...t };
  }

  async cancelTask(taskId: string): Promise<Task> {
    const t = this.tasks.find((item) => item.id === taskId);
    if (!t) throw new Error('Not found');
    t.status = 'cancelled';
    return { ...t };
  }

  async requeueTask(taskId: string): Promise<Task> {
    const t = this.tasks.find((item) => item.id === taskId);
    if (!t) throw new Error('Not found');
    t.status = 'ready';
    t.assigneeId = null;
    t.failureReason = null;
    return { ...t };
  }

  async resolveReview(taskId: string, input: ResolveReviewInput): Promise<Task> {
    const t = this.tasks.find((item) => item.id === taskId);
    if (!t) throw new Error('Not found');
    this.lastResolveReview = { taskId, input };
    if (input.checklistUpdates?.length) {
      const updates = new Map(input.checklistUpdates.map((u) => [u.id, u.checked]));
      t.reviewChecklist = t.reviewChecklist.map((item) =>
        updates.has(item.id)
          ? { ...item, checked: updates.get(item.id)!, checkedBy: 'foreman' }
          : item,
      );
    }
    const pendingRound = [...t.reviewRounds].reverse().find((r) => r.status === 'pending');
    if (pendingRound) {
      pendingRound.status = input.decision === 'approve' ? 'approved' : 'changes_requested';
      pendingRound.reviewerId = input.foremanId ?? 'foreman';
      pendingRound.decisionMessage = input.message ?? null;
      pendingRound.comments = (input.comments ?? []).map((c, i) => ({
        id: c.id ?? `comment-${i + 1}`,
        ...(c.artifactId ? { artifactId: c.artifactId } : {}),
        body: c.body,
      }));
    }
    if (input.decision === 'approve') {
      t.status = 'completed';
      t.preferredAssigneeId = null;
    } else {
      t.revisionCount += 1;
      t.status = t.assigneeId ? 'in_progress' : 'ready';
      t.preferredAssigneeId = t.assigneeId
        ? null
        : input.reassignToSameArtisan === false
          ? null
          : (pendingRound?.submittedBy ?? null);
    }
    return { ...t };
  }

  async archiveTask(taskId: string): Promise<ArchiveTaskResult> {
    const target = this.tasks.find((item) => item.id === taskId);
    if (!target) throw new Error('Not found');
    const children = this.tasks.filter((item) => item.parentTaskId === taskId);
    const blocking = [target, ...children].filter(
      (item) =>
        !item.archivedAt &&
        item.status !== 'completed' &&
        item.status !== 'cancelled' &&
        item.status !== 'failed',
    );
    if (blocking.length > 0) {
      throw new Error(
        `409 Conflict: Cannot archive task "${target.title}" while active descendants exist (${blocking.map((b) => b.title).join(', ')})`,
      );
    }
    const now = '2026-12-02T10:00:00.000Z';
    const archivedIds: string[] = [];
    for (const node of [target, ...children]) {
      if (!node.archivedAt) {
        node.archivedAt = now;
        node.updatedAt = now;
        archivedIds.push(node.id);
        const list = this.extraActivities.get(node.id) ?? [];
        list.push({
          id: `act-${node.id}-arch-${list.length + 1}`,
          taskId: node.id,
          actorType: 'foreman',
          actorId: 'foreman',
          kind: 'archived',
          message: 'Task archived by Foreman',
          fromStatus: node.status,
          toStatus: node.status,
          createdAt: now,
        });
        this.extraActivities.set(node.id, list);
      }
    }
    return { task: { ...target }, archivedIds };
  }

  async unarchiveTask(taskId: string): Promise<UnarchiveTaskResult> {
    const target = this.tasks.find((item) => item.id === taskId);
    if (!target) throw new Error('Not found');
    const now = '2026-12-02T10:05:00.000Z';
    const unarchivedIds: string[] = [];
    const nodes = [
      target,
      ...this.tasks.filter((item) => item.parentTaskId === taskId),
      ...(target.parentTaskId ? this.tasks.filter((item) => item.id === target.parentTaskId) : []),
    ];
    for (const node of nodes) {
      if (node.archivedAt) {
        node.archivedAt = null;
        node.updatedAt = now;
        unarchivedIds.push(node.id);
        const list = this.extraActivities.get(node.id) ?? [];
        list.push({
          id: `act-${node.id}-unarch-${list.length + 1}`,
          taskId: node.id,
          actorType: 'foreman',
          actorId: 'foreman',
          kind: 'unarchived',
          message: 'Task unarchived by Foreman',
          fromStatus: node.status,
          toStatus: node.status,
          createdAt: now,
        });
        this.extraActivities.set(node.id, list);
      }
    }
    return { task: { ...target }, unarchivedIds };
  }

  async archiveCompleted(projectId?: string): Promise<ArchiveCompletedResult> {
    const scoped = projectId ? this.tasks.filter((t) => t.projectId === projectId) : this.tasks;
    const evaluation = evaluateClearShelf(scoped);
    const now = '2026-12-02T10:30:00.000Z';
    const targetSet = new Set(evaluation.archiveTargetIds);
    const archivedIds: string[] = [];
    for (const task of scoped) {
      if (targetSet.has(task.id) && !task.archivedAt) {
        task.archivedAt = now;
        task.updatedAt = now;
        archivedIds.push(task.id);
      }
    }
    return {
      archivedCount: archivedIds.length,
      archivedIds,
      skippedActiveParentCount: evaluation.skippedActiveParentCount,
    };
  }

  artisanActivities: TaskActivity[] = [];
  timelineEvents: TimelineEvent[] = [];

  async getArtisanActivities(idOrHandle: string): Promise<ArtisanActivityFeedResponse> {
    const artisan = this.artisans.find((a) => a.handle === idOrHandle || a.id === idOrHandle);
    if (!artisan) throw new Error('Artisan not found');
    return {
      artisan,
      activeTasks: this.tasks
        .filter(
          (t) =>
            t.assigneeId === artisan.handle &&
            (t.status === 'in_progress' || t.status === 'awaiting_review'),
        )
        .map((t) => ({
          id: t.id,
          projectId: t.projectId,
          parentTaskId: t.parentTaskId,
          title: t.title,
          status: t.status,
          priority: t.priority,
          tags: t.tags,
          requiredCapabilities: t.requiredCapabilities,
          preferredCapabilities: t.preferredCapabilities,
          routingMode: t.routingMode,
          blockedBy: t.blockedBy,
          requireReview: t.requireReview,
          assigneeId: t.assigneeId,
          budgetUsd: t.budgetUsd,
          totalCostUsd: 0,
          unroutableNotifiedAt: t.unroutableNotifiedAt,
          revisionCount: t.revisionCount,
          archivedAt: t.archivedAt,
          updatedAt: t.updatedAt,
        })),
      activities: [...this.artisanActivities].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      ),
    };
  }

  async getProjectTimeline(projectId: string): Promise<ProjectTimelineResponse> {
    const events = [...this.timelineEvents].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return {
      projectId,
      rangeStart: events[0]?.timestamp ?? null,
      rangeEnd: events[events.length - 1]?.timestamp ?? null,
      events,
      tasks: this.tasks
        .filter((t) => t.projectId === projectId)
        .map((t) => ({
          id: t.id,
          projectId: t.projectId,
          parentTaskId: t.parentTaskId,
          title: t.title,
          status: t.status,
          priority: t.priority,
          tags: t.tags,
          requiredCapabilities: t.requiredCapabilities,
          preferredCapabilities: t.preferredCapabilities,
          routingMode: t.routingMode,
          blockedBy: t.blockedBy,
          requireReview: t.requireReview,
          assigneeId: t.assigneeId,
          budgetUsd: t.budgetUsd,
          totalCostUsd: 0,
          unroutableNotifiedAt: t.unroutableNotifiedAt,
          revisionCount: t.revisionCount,
          archivedAt: t.archivedAt,
          updatedAt: t.updatedAt,
        })),
      artisans: [...this.artisans],
    };
  }

  subscribeEvents(
    _projectId: string | null,
    onEvent: (event: WorkshopEventEnvelope) => void,
    onStatus?: (status: 'connected' | 'reconnecting') => void,
  ): () => void {
    this.listeners.add(onEvent);
    if (onStatus) {
      this.statusListeners.add(onStatus);
      onStatus('connected');
    }
    return () => {
      this.listeners.delete(onEvent);
      if (onStatus) this.statusListeners.delete(onStatus);
    };
  }

  emit(event: WorkshopEventEnvelope) {
    for (const listener of this.listeners) listener(event);
  }

  emitStatus(status: 'connected' | 'reconnecting') {
    for (const listener of this.statusListeners) listener(status);
  }
}

describe('Dashboard & Workshop Stage Seam', () => {
  beforeEach(() => {
    window.localStorage.setItem(
      'kobo:tour:state',
      JSON.stringify({ status: 'completed', track: 'quick', version: 1 }),
    );
  });

  afterEach(async () => {
    window.localStorage.removeItem('kobo:tour:state');
    window.history.pushState({}, '', '/');
    await i18n.changeLanguage('en');
  });

  it('lets a Foreman create, filter, inspect, and edit a Task in the default Project', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    expect((await screen.findAllByText(/Default Workshop/i)).length).toBeGreaterThan(0);

    // Create task via native <dialog>
    await user.click(screen.getByRole('button', { name: /New Task/i }));
    const titleInput = screen.getByLabelText(/Title/i);
    await user.type(titleInput, 'Build scroll board renderer');
    await user.type(screen.getByLabelText(/Required capabilities/i), 'frontend, threejs');
    await user.click(screen.getByRole('button', { name: /Create Task/i }));

    // Verify it appears in the accessible table
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Build scroll board renderer')).toBeInTheDocument();

    // Open inspection drawer and edit title
    await user.click(within(table).getByText('Build scroll board renderer'));
    const editTitle = await screen.findByLabelText(/^Task Title$/i);
    await user.clear(editTitle);
    await user.type(editTitle, 'Build pixel scroll board');
    await user.click(screen.getByRole('button', { name: /Save Changes/i }));

    expect(await within(table).findByText('Build pixel scroll board')).toBeInTheDocument();
  });

  it('lets a Foreman switch Projects and add Subtasks with rollup visibility', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    await transport.createProject({ slug: 'guild-2', name: 'Guild Hall', description: '' });
    const parent = await transport.createTask({ title: 'Parent Quest' });
    await transport.createTask({ title: 'Child Step 1', parentTaskId: parent.id });

    render(<App transport={transport} />);
    expect(await screen.findByText('Parent Quest')).toBeInTheDocument();

    // Open parent task to see subtask rollup
    await user.click(screen.getByText('Parent Quest'));
    const subtasksHeading = await screen.findByText(/Subtasks \(0\/1 done\)/i);
    expect(subtasksHeading).toBeInTheDocument();
    expect(screen.getAllByText('Child Step 1').length).toBeGreaterThanOrEqual(2);
    await user.click(screen.getByRole('button', { name: /Close Task:/i }));

    // Switch project
    const projectSelect = screen.getByLabelText(/Active Project/i);
    await user.selectOptions(projectSelect, 'proj-2');
    expect(await screen.findByText(/No tasks match/i)).toBeInTheDocument();
  });

  it('lets a Foreman register an Artisan and issue/revoke an API key', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /Artisans \(0\)/i }));
    await user.type(screen.getByLabelText(/Handle/i), 'scribe-1');
    await user.type(screen.getByLabelText(/Display Name/i), 'Scribe One');
    await user.type(screen.getByLabelText(/Capabilities \(CSV\)/i), 'docs, review');
    await user.click(screen.getByRole('button', { name: /Save Artisan/i }));

    expect((await screen.findAllByText('Scribe One')).length).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole('button', { name: /Issue Key/i }));
    expect(await screen.findByText(/kobo_test_key_123456/i)).toBeInTheDocument();
  });

  it('lets a Foreman cancel and re-queue a Task from the Task detail drawer', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    await transport.createTask({ title: 'Flaky anvil calibration' });
    render(<App transport={transport} />);

    await user.click(await screen.findByText('Flaky anvil calibration'));
    await user.click(await screen.findByRole('button', { name: /Cancel Task/i }));
    expect(await screen.findByRole('button', { name: /Re-queue/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Re-queue/i }));
    expect(await screen.findByRole('button', { name: /Cancel Task/i })).toBeInTheDocument();
  });

  it('lets a Foreman approve an awaiting_review Task from the Review Counter drawer', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const created = await transport.createTask({
      title: 'Verify lacquer finish',
      requireReview: true,
    });
    created.status = 'awaiting_review';
    render(<App transport={transport} />);

    await user.click(await screen.findByText('Verify lacquer finish'));
    await user.click(await screen.findByRole('tab', { name: /Review & Deliverables/i }));
    expect(await screen.findByText(/Awaiting Foreman Review/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Review feedback/i), 'Looks crisp!');
    await user.click(screen.getByRole('button', { name: /Approve & Complete/i }));

    expect(screen.queryByText(/Awaiting Foreman Review/i)).not.toBeInTheDocument();
  });

  it('updates the Kanban Board live on /tasks when Workshop Event Stream envelopes arrive', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('link', { name: /^Tasks$/i }));
    expect(window.location.pathname).toBe('/tasks');
    await user.click(await screen.findByRole('button', { name: /Kanban/i }));
    expect(screen.getByLabelText(/Workshop Kanban Board/i)).toBeInTheDocument();

    const now = new Date().toISOString();
    const liveTask: Task = {
      id: 'task-live-1',
      projectId: 'proj-default',
      parentTaskId: null,
      title: 'Live MCP forged sword',
      description: '',
      status: 'in_progress',
      priority: 2,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: 'smith-alpha',
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    act(() => {
      transport.emit({
        eventId: 'evt-live-1',
        type: 'task.claimed',
        projectId: 'proj-default',
        timestamp: now,
        payload: { task: liveTask },
      });
    });

    const workbenchesCol = screen.getByLabelText(/Workbenches column/i);
    expect(await within(workbenchesCol).findByText('Live MCP forged sword')).toBeInTheDocument();
  });

  it('projects Tasks, Artisans, Review Counter lantern, and timed speech bubbles deterministically onto Workshop stations', () => {
    const now = '2026-11-29T12:00:00.000Z';
    const baseTask: Task = {
      id: 't-1',
      projectId: 'proj-default',
      parentTaskId: null,
      title: 'Forge katana blade',
      description: '',
      status: 'in_progress',
      priority: 2,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: 'smith-1',
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const reviewTask: Task = {
      ...baseTask,
      id: 't-2',
      title: 'Inspect temper line',
      status: 'awaiting_review',
      assigneeId: 'scribe-1',
    };

    const artisans: Artisan[] = [
      {
        id: 'a-1',
        handle: 'smith-1',
        name: 'Smith One',
        capabilities: ['backend'],
        scopes: [...DEFAULT_ARTISAN_SCOPES],
        allowedProjectIds: null,
        spriteConfig: { archetype: 'blacksmith', primaryColor: '#c2410c', accentColor: '#fbbf24' },
        presenceStatus: 'working',
        currentTaskId: 't-1',
        maxConcurrentTasks: 1,
        activeTaskIds: ['t-1'],
        usageTotals: createEmptyUsageRollup(),
        hasApiKey: false,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'a-2',
        handle: 'scribe-1',
        name: 'Scribe One',
        capabilities: ['review'],
        scopes: [...DEFAULT_ARTISAN_SCOPES],
        allowedProjectIds: null,
        spriteConfig: { archetype: 'scribe', primaryColor: '#1d4ed8', accentColor: '#93c5fd' },
        presenceStatus: 'idle',
        currentTaskId: null,
        maxConcurrentTasks: 1,
        activeTaskIds: [],
        usageTotals: createEmptyUsageRollup(),
        hasApiKey: false,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const projection = projectWorkshopScene({
      tasks: [baseTask, reviewTask],
      artisans,
      bubbles: [
        {
          artisanHandle: 'smith-1',
          taskId: 't-1',
          message: 'Hammering steel at 800C',
          expiresAtMs: 5000,
        },
      ],
      nowMs: 2000,
    });

    expect(projection.reviewLanternLit).toBe(true);
    expect(projection.stations.workbenches.count).toBe(1);
    expect(projection.stations.review_counter.count).toBe(1);

    const smith = projection.artisans.find((a) => a.handle === 'smith-1')!;
    expect(smith.station).toBe('workbenches');
    expect(smith.animationState).toBe('crafting');
    expect(smith.speechBubble).toBe('Hammering steel at 800C');

    const scribe = projection.artisans.find((a) => a.handle === 'scribe-1')!;
    expect(scribe.station).toBe('review_counter');
    expect(scribe.animationState).toBe('waiting_review');

    // Bubble expires cleanly after expiresAtMs
    const expiredProj = projectWorkshopScene({
      tasks: [baseTask, reviewTask],
      artisans,
      bubbles: [
        {
          artisanHandle: 'smith-1',
          taskId: 't-1',
          message: 'Hammering steel at 800C',
          expiresAtMs: 5000,
        },
      ],
      nowMs: 6000,
    });
    expect(expiredProj.artisans.find((a) => a.handle === 'smith-1')!.speechBubble).toBeNull();
  });

  it('renders Workshop Stage in Split View and opens the Review Counter task drawer on station click', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const reviewTask = await transport.createTask({
      title: 'Review lantern shader',
      requireReview: true,
    });
    reviewTask.status = 'awaiting_review';
    render(<App transport={transport} />);

    expect(await screen.findByLabelText(/Kobo Pixel-Art Workshop Stage/i)).toBeInTheDocument();
    expect(await screen.findByText(/Review Lantern Lit \(1\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Review Counter/i }));
    const drawer = await screen.findByRole('dialog', { name: /Review Queue/i });
    await user.click(within(drawer).getByRole('button', { name: /Review lantern shader/i }));
    expect(await screen.findByText(/Awaiting Foreman Review/i)).toBeInTheDocument();
  });

  it('exposes touch-friendly Workshop camera zoom/reset controls and mobile bottom dock navigation', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    expect(
      await screen.findByRole('group', { name: /Workshop camera controls/i }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Zoom in workshop/i }));
    await user.click(screen.getByRole('button', { name: /Zoom out workshop/i }));
    await user.click(screen.getByRole('button', { name: /Reset workshop camera/i }));

    const navDock = screen.getByRole('group', { name: /Workspace view/i });
    expect(navDock).toHaveClass('mobile-bottom-dock');
    expect(within(navDock).getByRole('button', { name: /Stage/i })).toBeInTheDocument();
  });

  it('deduplicates created Task when SSE task.created arrives before createTask HTTP resolves', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const baseCreate = transport.createTask.bind(transport);
    transport.createTask = async (input) => {
      const task = await baseCreate(input);
      // Mirror NestJS backend: SSE task.created arrives before HTTP response settles
      act(() => {
        transport.emit({
          eventId: `evt-created-${task.id}`,
          type: 'task.created',
          projectId: task.projectId,
          timestamp: task.createdAt,
          payload: { task },
        });
      });
      return task;
    };

    render(<App transport={transport} />);
    await user.click(await screen.findByRole('button', { name: /New Task/i }));
    await user.type(screen.getByLabelText(/Title/i), 'Unique single forge task');
    await user.click(screen.getByRole('button', { name: /Create Task/i }));

    const table = await screen.findByRole('table');
    expect(await within(table).findAllByText('Unique single forge task')).toHaveLength(1);
  });

  it('defaults to English and switches dynamically between zh-CN, zh-TW, ja, and en', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    // Default language is always English
    expect(document.documentElement.lang).toBe('en');
    expect(await screen.findByRole('button', { name: /New Task/i })).toBeInTheDocument();

    const langSelect = screen.getByLabelText(/^Language$/i);

    // Simplified Chinese (zh-CN)
    await user.selectOptions(langSelect, 'zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(await screen.findByRole('button', { name: /新建任务/ })).toBeInTheDocument();

    // Traditional Chinese (zh-TW)
    await user.selectOptions(langSelect, 'zh-TW');
    expect(document.documentElement.lang).toBe('zh-TW');
    expect(await screen.findByRole('button', { name: /新增任務/ })).toBeInTheDocument();

    // Japanese (ja)
    await user.selectOptions(langSelect, 'ja');
    expect(document.documentElement.lang).toBe('ja');
    expect(await screen.findByRole('button', { name: /新規タスク/ })).toBeInTheDocument();

    // Switch back to English (en)
    await user.selectOptions(langSelect, 'en');
    expect(document.documentElement.lang).toBe('en');
    expect(await screen.findByRole('button', { name: /New Task/i })).toBeInTheDocument();
  });

  it('deterministically seeds omitted Artisan appearance traits from @handle and supports layered customization with live 96×96 portrait preview', async () => {
    const baseScribe = {
      archetype: 'scribe' as const,
      primaryColor: '#1d4ed8',
      accentColor: '#fbbf24',
    };
    const alpha1 = resolveSpriteConfig(baseScribe, 'scribe-alpha');
    const alpha2 = resolveSpriteConfig(baseScribe, 'scribe-alpha');
    const beta = resolveSpriteConfig(baseScribe, 'scribe-beta');
    expect(alpha1).toEqual(alpha2);
    expect(
      alpha1.skinTone !== beta.skinTone ||
        alpha1.hairStyle !== beta.hairStyle ||
        alpha1.hairColor !== beta.hairColor ||
        alpha1.accessory !== beta.accessory,
    ).toBe(true);

    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /Artisans \(0\)/i }));
    expect(screen.getByRole('img', { name: /Artisan portrait preview/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Handle/i), 'luna-craft');
    await user.type(screen.getByLabelText(/Display Name/i), 'Luna Craft');
    await user.selectOptions(screen.getByLabelText(/Skin Tone/i), 'amber_tan');
    await user.selectOptions(screen.getByLabelText(/Hair Style/i), 'braided');
    await user.selectOptions(screen.getByLabelText(/Accessory/i), 'kitsune_mask');
    await user.click(screen.getByRole('button', { name: /Save Artisan/i }));

    expect((await screen.findAllByText('Luna Craft')).length).toBeGreaterThanOrEqual(1);
    const saved = transport.artisans.find((a) => a.handle === 'luna-craft');
    expect(saved?.spriteConfig).toMatchObject({
      skinTone: 'amber_tan',
      hairStyle: 'braided',
      accessory: 'kitsune_mask',
    });
  });

  it('projects 4-direction obstacle-avoiding grid paths, trade-specific Craft Alcoves, Tea Hearth idle resting, reactive prop counts, and task.failed flustered reactions', () => {
    const now = '2026-11-30T12:00:00.000Z';
    const makeTask = (id: string, status: Task['status'], assigneeId: string | null): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId: null,
      title: `Task ${id}`,
      description: '',
      status,
      priority: 2,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: status === 'failed' ? 'Kiln overheated' : null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const artisans: Artisan[] = [
      {
        id: 'a-smith',
        handle: 'smith-1',
        name: 'Smith',
        capabilities: [],
        scopes: [...DEFAULT_ARTISAN_SCOPES],
        allowedProjectIds: null,
        spriteConfig: { archetype: 'blacksmith', primaryColor: '#c2410c', accentColor: '#fbbf24' },
        presenceStatus: 'working',
        currentTaskId: 't-craft-1',
        maxConcurrentTasks: 1,
        activeTaskIds: ['t-craft-1'],
        usageTotals: createEmptyUsageRollup(),
        hasApiKey: false,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'a-alch',
        handle: 'alch-1',
        name: 'Alchemist',
        capabilities: [],
        scopes: [...DEFAULT_ARTISAN_SCOPES],
        allowedProjectIds: null,
        spriteConfig: { archetype: 'alchemist', primaryColor: '#4338ca', accentColor: '#38bdf8' },
        presenceStatus: 'working',
        currentTaskId: 't-craft-2',
        maxConcurrentTasks: 1,
        activeTaskIds: ['t-craft-2'],
        usageTotals: createEmptyUsageRollup(),
        hasApiKey: false,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'a-carp',
        handle: 'carp-1',
        name: 'Carpenter',
        capabilities: [],
        scopes: [...DEFAULT_ARTISAN_SCOPES],
        allowedProjectIds: null,
        spriteConfig: { archetype: 'carpenter', primaryColor: '#15803d', accentColor: '#fde68a' },
        presenceStatus: 'idle',
        currentTaskId: null,
        maxConcurrentTasks: 1,
        activeTaskIds: [],
        usageTotals: createEmptyUsageRollup(),
        hasApiKey: false,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'a-scribe',
        handle: 'scribe-1',
        name: 'Scribe',
        capabilities: [],
        scopes: [...DEFAULT_ARTISAN_SCOPES],
        allowedProjectIds: null,
        spriteConfig: { archetype: 'scribe', primaryColor: '#1d4ed8', accentColor: '#93c5fd' },
        presenceStatus: 'idle',
        currentTaskId: null,
        maxConcurrentTasks: 1,
        activeTaskIds: [],
        usageTotals: createEmptyUsageRollup(),
        hasApiKey: false,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const projection = projectWorkshopScene({
      tasks: [
        makeTask('t-ready-1', 'ready', null),
        makeTask('t-pending-1', 'pending', null),
        makeTask('t-craft-1', 'in_progress', 'smith-1'),
        makeTask('t-craft-2', 'in_progress', 'alch-1'),
        makeTask('t-done-1', 'completed', 'scribe-1'),
        makeTask('t-done-2', 'completed', 'scribe-1'),
        makeTask('t-fail-1', 'failed', 'scribe-1'),
      ],
      artisans,
      failures: [{ artisanHandle: 'scribe-1', taskId: 't-fail-1', expiresAtMs: 8000 }],
      nowMs: 3000,
    });

    expect(projection.pinnedScrollCount).toBe(2);
    expect(projection.stackedArtifactCount).toBe(2);
    expect(projection.teaHearthCount).toBe(1);

    const smith = projection.artisans.find((a) => a.handle === 'smith-1')!;
    expect(smith.craftAlcove).toBe('forge');
    expect(smith.errandPhase).toBe('crafting');
    expect(smith.waypoints && smith.waypoints.length).toBeGreaterThan(1);
    // Every waypoint step must be strictly orthogonal (1 tile cardinal step) and avoid obstacles
    for (let i = 1; i < smith.waypoints!.length; i++) {
      const prev = smith.waypoints![i - 1];
      const curr = smith.waypoints![i];
      expect(Math.abs(curr.col - prev.col) + Math.abs(curr.row - prev.row)).toBe(1);
      expect(['up', 'down', 'left', 'right']).toContain(curr.facing);
      expect(isObstacleTile(curr.col, curr.row)).toBe(false);
    }

    const alch = projection.artisans.find((a) => a.handle === 'alch-1')!;
    expect(alch.craftAlcove).toBe('alchemy');

    const carp = projection.artisans.find((a) => a.handle === 'carp-1')!;
    expect(carp.zone).toBe('tea_hearth');
    expect(carp.errandPhase).toBe('resting');

    const scribe = projection.artisans.find((a) => a.handle === 'scribe-1')!;
    expect(scribe.animationState).toBe('failed_flustered');
    expect(scribe.errandPhase).toBe('failed_flustered');
    expect(scribe.emoteIcon).toBe('!');
  });

  it('navigates cleanly between / and /atelier while retaining live SSE state, shoji ambiance controls, Artisan HUD portrait card, and shared Task review modal', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const reviewTask = await transport.createTask({
      title: 'Inspect Atelier lacquer',
      requireReview: true,
    });
    reviewTask.status = 'awaiting_review';
    reviewTask.assigneeId = 'scribe-atelier';
    await transport.registerArtisan({
      handle: 'scribe-atelier',
      name: 'Scribe Atelier',
      capabilities: ['frontend'],
      spriteConfig: {
        archetype: 'scribe',
        primaryColor: '#1d4ed8',
        accentColor: '#fbbf24',
        hairStyle: 'topknot',
        accessory: 'round_spectacles',
      },
    });

    render(<App transport={transport} />);
    await user.click(await screen.findByRole('button', { name: /Open Atelier/i }));

    expect(window.location.pathname).toBe('/atelier');
    expect(await screen.findByLabelText(/Kobo Grand Atelier/i)).toBeInTheDocument();

    // Switch shoji ambiance to Rain
    const ambianceSelect = screen.getByLabelText(/Window Ambiance/i);
    await user.selectOptions(ambianceSelect, 'rain');
    expect(ambianceSelect).toHaveValue('rain');

    // Select Artisan in Atelier roster to view 96×96 HUD card & toggle Follow Camera
    await user.click(screen.getByRole('button', { name: /Scribe Atelier/i }));
    expect(screen.getByRole('img', { name: /Scribe Atelier portrait/i })).toBeInTheDocument();
    const followBtn = screen.getByRole('button', { name: /Follow Camera/i });
    expect(followBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(followBtn);
    expect(followBtn).toHaveAttribute('aria-pressed', 'true');

    // Open Review Queue drawer from Atelier Review Counter, then the shared
    // TaskInspectorModal Review tab, and approve review
    await user.click(screen.getByRole('button', { name: /Review Counter/i }));
    const drawer = await screen.findByRole('dialog', { name: /Review Queue/i });
    await user.click(within(drawer).getByRole('button', { name: /Inspect Atelier lacquer/i }));
    expect(await screen.findByText(/Awaiting Foreman Review/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Approve & Complete/i }));
    expect(screen.queryByText(/Awaiting Foreman Review/i)).not.toBeInTheDocument();

    // Navigate back to Dashboard
    await user.click(screen.getByRole('button', { name: /Back to Dashboard/i }));
    expect(window.location.pathname).toBe('/');
  });

  it('supports non-mutating Director Mode choreography beats, accessible toolbar playback controls, and Sprite Loupe inspection on /atelier', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} initialPath="/atelier" />);

    expect(await screen.findByLabelText(/Kobo Grand Atelier/i)).toBeInTheDocument();
    const initialTaskCount = transport.tasks.length;
    const initialArtisanCount = transport.artisans.length;

    // Toolbar exists with Director Mode toggle
    const toolbar = screen.getByRole('toolbar', { name: /Director Mode controls/i });
    const directorToggle = within(toolbar).getByRole('button', { name: /Director Mode/i });
    expect(directorToggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(directorToggle);
    expect(directorToggle).toHaveAttribute('aria-pressed', 'true');

    // Spawn Demo Cast (one-shot action button: MUST NOT have aria-pressed)
    const spawnBtn = within(toolbar).getByRole('button', { name: /Spawn Demo Cast/i });
    expect(spawnBtn).not.toHaveAttribute('aria-pressed');
    await user.click(spawnBtn);

    // Trigger story beats (Review -> lights review lantern; Speech -> shows speech bubble; Fail -> flustered)
    const speechBtn = within(toolbar).getByRole('button', { name: /^Speech$/i });
    expect(speechBtn).not.toHaveAttribute('aria-pressed');
    await user.click(speechBtn);
    expect(await screen.findByText(/Tempering blade edge/i)).toBeInTheDocument();

    const failBtn = within(toolbar).getByRole('button', { name: /^Fail$/i });
    await user.click(failBtn);
    expect(screen.getAllByText(/\[flustered\]/i).length).toBeGreaterThanOrEqual(1);

    // Playback controls: speed toggle (aria-pressed), pause (aria-pressed), frame step (no aria-pressed)
    const slowBtn = within(toolbar).getByRole('button', { name: /0\.25×/i });
    await user.click(slowBtn);
    expect(slowBtn).toHaveAttribute('aria-pressed', 'true');

    const pauseBtn = within(toolbar).getByRole('button', { name: /Pause/i });
    await user.click(pauseBtn);
    expect(pauseBtn).toHaveAttribute('aria-pressed', 'true');

    const nextFrameBtn = within(toolbar).getByRole('button', { name: /Next frame/i });
    expect(nextFrameBtn).not.toHaveAttribute('aria-pressed');
    await user.click(nextFrameBtn);

    // Toggle Sprite Loupe
    const loupeToggle = within(toolbar).getByRole('button', { name: /Sprite Loupe/i });
    await user.click(loupeToggle);
    expect(loupeToggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/Sprite Loupe Inspector/i)).toBeInTheDocument();
    expect(screen.getByText(/Frame 2 \/ 4/i)).toBeInTheDocument();

    // Director Mode MUST NOT mutate backend transport tasks or artisans
    expect(transport.tasks.length).toBe(initialTaskCount);
    expect(transport.artisans.length).toBe(initialArtisanCount);

    // Exiting Director Mode cleanly restores live empty workshop state
    await user.click(directorToggle);
    expect(directorToggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/Artisans in Atelier \(0\)/i)).toBeInTheDocument();
  });

  it('streamlines Home to Split/Stage, switches Kanban/Table on /tasks, and resets TaskInspectorModal inputs when switching selected tasks', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const parent = await transport.createTask({ title: 'Parent Lantern Craft' });
    await transport.createTask({ title: 'Child Brass Handle', parentTaskId: parent.id });

    render(<App transport={transport} />);
    expect(await screen.findByRole('table')).toBeInTheDocument();

    const navDock = screen.getByRole('group', { name: /Workspace view/i });
    expect(within(navDock).getByRole('button', { name: /Split/i })).toBeInTheDocument();
    expect(within(navDock).getByRole('button', { name: /Stage/i })).toBeInTheDocument();
    expect(within(navDock).queryByRole('button', { name: /Kanban/i })).toBeNull();
    expect(within(navDock).queryByRole('button', { name: /^Table$/i })).toBeNull();

    await user.click(within(navDock).getByRole('button', { name: /Stage/i }));
    expect(screen.queryByRole('table')).toBeNull();
    await user.click(within(navDock).getByRole('button', { name: /Split/i }));
    expect(await screen.findByRole('table')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /^Tasks$/i }));
    expect(window.location.pathname).toBe('/tasks');

    await user.click(await screen.findByRole('button', { name: /Kanban/i }));
    expect(await screen.findByLabelText(/Workshop Kanban Board/i)).toBeInTheDocument();

    await user.click(screen.getByText('Parent Lantern Craft'));
    expect(await screen.findByLabelText(/^Task Title$/i)).toHaveValue('Parent Lantern Craft');

    // Click subtask inside inspector drawer to switch selectedTask IDs cleanly
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Child Brass Handle/i }));
    expect(await screen.findByLabelText(/^Task Title$/i)).toHaveValue('Child Brass Handle');

    await user.click(screen.getByRole('button', { name: /Close Task:/i }));
    await user.click(screen.getByRole('button', { name: /^Table$/i }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('projects multi-stage errand phases and computes obstacle-avoiding Atelier 28×16 BFS waypoints', () => {
    const now = '2026-12-01T08:00:00.000Z';
    const alch: Artisan = {
      id: 'art-alch',
      handle: 'alch-1',
      name: 'Alchemist',
      capabilities: ['alchemy'],
      scopes: [...DEFAULT_ARTISAN_SCOPES],
      allowedProjectIds: null,
      spriteConfig: { archetype: 'alchemist', primaryColor: '#4338ca', accentColor: '#38bdf8' },
      presenceStatus: 'working',
      currentTaskId: 't-1',
      maxConcurrentTasks: 1,
      activeTaskIds: ['t-1'],
      usageTotals: createEmptyUsageRollup(),
      hasApiKey: false,
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    };
    const inProgressTask: Task = {
      id: 't-1',
      projectId: 'proj-default',
      parentTaskId: null,
      title: 'Distill phosphor ink',
      description: '',
      status: 'in_progress',
      priority: 2,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: 'alch-1',
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const pluckProj = projectWorkshopScene({
      tasks: [inProgressTask],
      artisans: [alch],
      errands: [
        { artisanHandle: 'alch-1', taskId: 't-1', phase: 'pluck_scroll', expiresAtMs: 5000 },
      ],
      nowMs: 1000,
    });
    expect(pluckProj.artisans[0]).toMatchObject({
      station: 'scroll_board',
      animationState: 'walking',
      errandPhase: 'pluck_scroll',
    });

    const carryProj = projectWorkshopScene({
      tasks: [inProgressTask],
      artisans: [alch],
      errands: [
        { artisanHandle: 'alch-1', taskId: 't-1', phase: 'carry_to_alcove', expiresAtMs: 5000 },
      ],
      nowMs: 1000,
    });
    expect(carryProj.artisans[0]).toMatchObject({
      station: 'workbenches',
      animationState: 'walking',
      errandPhase: 'carry_to_alcove',
    });

    const reviewTask: Task = { ...inProgressTask, status: 'awaiting_review' };
    const reviewCarryProj = projectWorkshopScene({
      tasks: [reviewTask],
      artisans: [alch],
      errands: [
        { artisanHandle: 'alch-1', taskId: 't-1', phase: 'carry_to_review', expiresAtMs: 5000 },
      ],
      nowMs: 1000,
    });
    expect(reviewCarryProj.artisans[0]).toMatchObject({
      station: 'review_counter',
      animationState: 'walking',
      errandPhase: 'carry_to_review',
    });

    for (const zone of [
      'workbenches',
      'review_counter',
      'completed_shelf',
      'tea_hearth',
    ] as const) {
      const path = buildLifecycleErrandWaypoints(zone, 'alchemy', 'atelier');
      expect(path.length).toBeGreaterThan(1);
      for (let i = 1; i < path.length; i++) {
        const prev = path[i - 1];
        const curr = path[i];
        expect(Math.abs(curr.col - prev.col) + Math.abs(curr.row - prev.row)).toBe(1);
        expect(isObstacleTile(curr.col, curr.row, 'atelier')).toBe(false);
      }
    }
  });

  it('routes artisans through aisles around furniture, never over desks or benches', () => {
    // Furniture footprints must match the rendered layout positions/sizes.
    const layoutRects = (layout: typeof STAGE_LAYOUT) => [
      { label: 'scroll_board', ...layout.scrollBoard, w: 144, h: 111 },
      ...(['forge', 'scriptorium', 'carpentry', 'alchemy'] as const).map((a) => ({
        label: a,
        ...layout.alcoves[a],
        w: 120,
        h: 96,
      })),
      { label: 'review_counter', ...layout.reviewCounter, w: 144, h: 102 },
      { label: 'completed_shelf', ...layout.completedShelf, w: 144, h: 123 },
    ];
    for (const [rects, layout] of [
      [STAGE_FURNITURE_RECTS, STAGE_LAYOUT],
      [ATELIER_FURNITURE_RECTS, ATELIER_LAYOUT],
    ] as const) {
      for (const expected of layoutRects(layout)) {
        expect(rects.find((r) => r.label === expected.label)).toMatchObject(expected);
      }
    }

    const makeArtisan = (over: Partial<ProjectedArtisan>): ProjectedArtisan => ({
      id: 'a1',
      handle: 'smith-1',
      name: 'Smith',
      station: 'workbenches',
      zone: 'workbenches',
      craftAlcove: 'forge',
      errandPhase: 'crafting',
      animationState: 'crafting',
      spriteConfig: { archetype: 'blacksmith' } as ProjectedArtisan['spriteConfig'],
      activeTaskId: 't1',
      activeTaskTitle: 'Forge',
      speechBubble: null,
      waypoints: buildLifecycleErrandWaypoints('workbenches', 'forge'),
      ...over,
    });
    const artisan = makeArtisan;

    const actors = new Map<string, ActorRuntime>();
    const phases: Array<Partial<ProjectedArtisan>> = [
      {},
      {
        station: 'review_counter',
        zone: 'review_counter',
        errandPhase: 'carry_to_review',
        animationState: 'walking',
        waypoints: buildLifecycleErrandWaypoints('review_counter', 'forge'),
      },
      {
        station: 'completed_shelf',
        zone: 'completed_shelf',
        errandPhase: 'carry_to_shelf',
        animationState: 'walking',
        waypoints: buildLifecycleErrandWaypoints('completed_shelf', 'forge'),
      },
      {
        station: 'scroll_board',
        zone: 'tea_hearth',
        craftAlcove: null,
        errandPhase: 'resting',
        animationState: 'idle',
        waypoints: buildLifecycleErrandWaypoints('tea_hearth', null),
      },
      {
        station: 'workbenches',
        zone: 'workbenches',
        errandPhase: 'carry_to_alcove',
        animationState: 'walking',
        waypoints: buildLifecycleErrandWaypoints('workbenches', 'forge'),
      },
    ];

    for (const phase of phases) {
      const art = artisan(phase);
      for (let frame = 0; frame < 900; frame++) {
        const [drawn] = stepWorkshopActors([art], actors, STAGE_LAYOUT, 'stage', 1 / 30, 1, false);
        const footX = drawn.x + 16;
        const footY = drawn.y + 60;
        for (const rect of STAGE_FURNITURE_RECTS) {
          const inside =
            footX >= rect.x &&
            footX < rect.x + rect.w &&
            footY >= rect.y &&
            footY < rect.y + rect.h;
          expect(inside, `feet (${footX},${footY}) inside ${rect.label}`).toBe(false);
        }
        if (!drawn.moving && frame > 10) break;
      }
    }
  });

  it('transitions live Artisan choreography through pluck_scroll, carry, craft, review, and celebrate on SSE lifecycle events', async () => {
    const transport = new FakeWorkshopTransport();
    await transport.registerArtisan({
      handle: 'tetsu-smith',
      name: 'Tetsu Smith',
      capabilities: ['forge'],
    });
    const task = await transport.createTask({ title: 'Forge temple bell', requireReview: true });

    render(<App transport={transport} />);
    expect(await screen.findByText('Tetsu Smith')).toBeInTheDocument();
    // Flush React passive effects so useWorkshopStream subscribes before emitting SSE events
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(screen.getByText(/\[idle\]/i)).toBeInTheDocument();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // task.claimed -> pluck_scroll (walking) -> carry_to_alcove (walking) -> crafting
      act(() => {
        transport.emit({
          eventId: 'evt-claim-1',
          type: 'task.claimed',
          projectId: task.projectId,
          timestamp: new Date().toISOString(),
          payload: { task: { ...task, status: 'in_progress', assigneeId: 'tetsu-smith' } },
        });
      });
      expect(screen.getByText(/\[walking\]/i)).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1450);
      });
      expect(screen.getByText(/\[walking\]/i)).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2100);
      });
      expect(screen.getByText(/\[crafting\]/i)).toBeInTheDocument();

      // task.awaiting_review -> carry_to_review (walking) -> waiting_review
      act(() => {
        transport.emit({
          eventId: 'evt-review-1',
          type: 'task.awaiting_review',
          projectId: task.projectId,
          timestamp: new Date().toISOString(),
          payload: { task: { ...task, status: 'awaiting_review', assigneeId: 'tetsu-smith' } },
        });
      });
      expect(screen.getByText(/\[walking\]/i)).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2100);
      });
      expect(screen.getByText(/\[waiting_review\]/i)).toBeInTheDocument();

      // task.completed -> carry_to_shelf (walking) -> celebrating
      act(() => {
        transport.emit({
          eventId: 'evt-done-1',
          type: 'task.completed',
          projectId: task.projectId,
          timestamp: new Date().toISOString(),
          payload: { task: { ...task, status: 'completed', assigneeId: 'tetsu-smith' } },
        });
      });
      expect(screen.getByText(/\[walking\]/i)).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1900);
      });
      expect(screen.getByText(/\[celebrating\]/i)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders GFM task descriptions by default and persists Markdown/Plain toggle in session', async () => {
    const user = userEvent.setup();
    const gfmDescription = [
      '# Forging Spec',
      '',
      'Use **tempered steel** with ~~iron~~ and `quench()`.',
      '',
      '- [x] Heat ingot',
      '- [ ] Polish blade',
      '',
      '| Step | Temp |',
      '| :--- | :--- |',
      '| Forge | 820C |',
      '',
      '```ts',
      'const temp = 820;',
      '```',
      '',
      '[Guide](https://example.com/guide) and [Email](mailto:smith@example.com)',
    ].join('\n');

    const transport = new FakeWorkshopTransport();
    await transport.createTask({ title: 'Blade Spec Task', description: gfmDescription });
    await transport.createTask({
      title: 'Second Markdown Task',
      description: '## Secondary Spec',
    });

    const firstMount = render(<App transport={transport} />);
    await user.click(await screen.findByText('Blade Spec Task'));

    const dialog = screen.getByRole('dialog');
    const modeGroup = within(dialog).getByRole('group', { name: /Description display mode/i });
    const markdownBtn = within(modeGroup).getByRole('button', { name: /^Markdown$/i });
    const plainBtn = within(modeGroup).getByRole('button', { name: /^Plain$/i });
    expect(markdownBtn).toHaveAttribute('aria-pressed', 'true');
    expect(plainBtn).toHaveAttribute('aria-pressed', 'false');

    expect(
      within(dialog).getByRole('heading', { level: 1, name: 'Forging Spec' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('tempered steel').tagName).toBe('STRONG');
    expect(within(dialog).getByText('iron').tagName).toBe('DEL');
    expect(within(dialog).getByText('quench()').tagName).toBe('CODE');
    expect(within(dialog).getByRole('table')).toBeInTheDocument();
    expect(within(dialog).getByText('const temp = 820;')).toBeInTheDocument();

    const checkboxes = within(dialog).getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[0]).toBeDisabled();
    expect(checkboxes[1]).not.toBeChecked();
    expect(checkboxes[1]).toBeDisabled();

    const guideLink = within(dialog).getByRole('link', { name: 'Guide' });
    expect(guideLink).toHaveAttribute('href', 'https://example.com/guide');
    expect(guideLink).toHaveAttribute('target', '_blank');
    expect(guideLink).toHaveAttribute('rel', 'noopener noreferrer');

    const mailLink = within(dialog).getByRole('link', { name: 'Email' });
    expect(mailLink).toHaveAttribute('href', 'mailto:smith@example.com');
    expect(mailLink).toHaveAttribute('target', '_blank');
    expect(mailLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Toggle to Plain and verify raw Markdown text is shown
    await user.click(plainBtn);
    expect(plainBtn).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByRole('heading', { level: 1, name: 'Forging Spec' })).toBeNull();
    expect(within(dialog).getByText(/# Forging Spec/)).toBeInTheDocument();

    // Close and open another Task: session preference stays Plain
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));
    await user.click(screen.getByText('Second Markdown Task'));
    const secondDialog = screen.getByRole('dialog');
    expect(within(secondDialog).getByText('## Secondary Spec')).toBeInTheDocument();
    expect(within(secondDialog).getByRole('button', { name: /^Plain$/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Fresh mount resets session preference back to Markdown
    firstMount.unmount();
    render(<App transport={transport} />);
    await user.click(await screen.findByText('Second Markdown Task'));
    const freshDialog = screen.getByRole('dialog');
    expect(
      within(freshDialog).getByRole('heading', { level: 2, name: 'Secondary Spec' }),
    ).toBeInTheDocument();
  });

  it('supports Edit, unsaved draft preview, and Save returning to read mode', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const created = await transport.createTask({
      title: 'Editable Task',
      description: 'Initial plain note',
    });

    render(<App transport={transport} />);
    await user.click(await screen.findByText('Editable Task'));
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).queryByRole('textbox', { name: /^Description$/i })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: /^Edit$/i }));

    const descInput = within(dialog).getByRole('textbox', { name: /^Description$/i });
    await user.clear(descInput);
    await user.type(descInput, '## Unsaved Draft');

    // Toggle back to Markdown to preview unsaved draft before saving
    await user.click(within(dialog).getByRole('button', { name: /^Markdown$/i }));
    expect(
      within(dialog).getByRole('heading', { level: 2, name: 'Unsaved Draft' }),
    ).toBeInTheDocument();
    expect(transport.tasks.find((t) => t.id === created.id)?.description).toBe(
      'Initial plain note',
    );

    // Re-enter Edit, append text, and Save Changes
    await user.click(within(dialog).getByRole('button', { name: /^Edit$/i }));
    await user.type(
      within(dialog).getByRole('textbox', { name: /^Description$/i }),
      '\n\nSaved detail.',
    );
    await user.click(within(dialog).getByRole('button', { name: /Save Changes/i }));

    expect(transport.tasks.find((t) => t.id === created.id)?.description).toBe(
      '## Unsaved Draft\n\nSaved detail.',
    );
    expect(within(dialog).queryByRole('textbox', { name: /^Description$/i })).toBeNull();
    expect(
      within(dialog).getByRole('heading', { level: 2, name: 'Unsaved Draft' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Saved detail.')).toBeInTheDocument();
  });

  it('shows empty description placeholder and locks terminal Tasks while keeping failed Tasks editable', async () => {
    const user = userEvent.setup();
    const now = '2026-12-01T08:00:00.000Z';
    const makeSeedTask = (id: string, status: Task['status'], description: string): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId: null,
      title: `Seed ${status}`,
      description,
      status,
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: status === 'failed' ? 'Kiln stall' : null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const transport = new FakeWorkshopTransport({
      tasks: [
        makeSeedTask('t-empty', 'ready', ''),
        makeSeedTask('t-done', 'completed', '# Done Summary'),
        makeSeedTask('t-cancel', 'cancelled', '**Aborted**'),
        makeSeedTask('t-fail', 'failed', '## Failure Context'),
      ],
    });

    render(<App transport={transport} />);

    // Empty description placeholder
    await user.click(await screen.findByText('Seed ready'));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('No description provided.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));

    // Completed task is read-only with Markdown/Plain toggle still active
    await user.click(screen.getByText('Seed completed'));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/^Task Title$/i)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Priority$/i)).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: /^Edit$/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Save Changes/i })).toBeNull();
    expect(
      within(dialog).getByRole('heading', { level: 1, name: 'Done Summary' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^Plain$/i }));
    expect(within(dialog).getByText('# Done Summary')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^Markdown$/i }));
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));

    // Cancelled task is also terminal/read-only
    await user.click(screen.getByText('Seed cancelled'));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/^Task Title$/i)).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: /^Edit$/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Save Changes/i })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));

    // Failed task remains editable
    await user.click(screen.getByText('Seed failed'));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/^Task Title$/i)).not.toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /^Edit$/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Save Changes/i })).toBeInTheDocument();
  });

  it('supports Write/Preview toggle in CreateTaskModal and submits raw Markdown', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /New Task/i }));
    const dialog = screen.getByRole('dialog');

    await user.type(within(dialog).getByLabelText(/Title/i), 'Previewed Craft');

    // Empty preview placeholder
    await user.click(within(dialog).getByRole('button', { name: /^Preview$/i }));
    expect(within(dialog).getByText('Nothing to preview yet.')).toBeInTheDocument();

    // Write Markdown and preview it
    await user.click(within(dialog).getByRole('button', { name: /^Write$/i }));
    const descField = within(dialog).getByLabelText(/^Description$/i);
    await user.click(descField);
    await user.paste('# Create Spec\n\n- Step A\n- Step B');

    await user.click(within(dialog).getByRole('button', { name: /^Preview$/i }));
    expect(
      within(dialog).getByRole('heading', { level: 1, name: 'Create Spec' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Step A')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Create Task/i }));
    expect(transport.tasks[0]?.description).toBe('# Create Spec\n\n- Step A\n- Step B');
  });

  it('escapes raw HTML, neutralizes unsafe URLs, and renders Markdown images as safe links', async () => {
    const user = userEvent.setup();
    const dangerousDescription = [
      '<script>window.__xss = true;</script>',
      '',
      '<img src="https://evil.example/pixel.png" onerror="alert(1)" />',
      '',
      '[Bad Link](javascript:alert(1))',
      '',
      '![Forge Diagram](https://example.com/forge.png)',
      '',
      '![Unsafe Img](javascript:alert(2))',
    ].join('\n');

    const transport = new FakeWorkshopTransport();
    await transport.createTask({ title: 'Untrusted Spec', description: dangerousDescription });

    render(<App transport={transport} />);
    await user.click(await screen.findByText('Untrusted Spec'));

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('script')).toBeNull();
    expect(dialog.querySelector('img')).toBeNull();
    expect(within(dialog).getByText(/<script>window\.__xss = true;<\/script>/)).toBeInTheDocument();
    expect(within(dialog).getByText('Bad Link')).toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: 'Bad Link' })).toBeNull();

    const imageLink = within(dialog).getByRole('link', { name: '[Forge Diagram]' });
    expect(imageLink).toHaveAttribute('href', 'https://example.com/forge.png');
    expect(imageLink).toHaveAttribute('target', '_blank');
    expect(imageLink).toHaveAttribute('rel', 'noopener noreferrer');

    expect(within(dialog).getByText('[Unsafe Img]')).toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: '[Unsafe Img]' })).toBeNull();
  });

  it('translates Markdown/Plain/Edit and Write/Preview controls in non-English locales', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    await transport.createTask({ title: 'Locale Spec', description: '' });

    render(<App transport={transport} />);
    const langSelect = await screen.findByLabelText(/Language/i);
    await user.selectOptions(langSelect, 'ja');

    await user.click(await screen.findByRole('button', { name: /新規タスク/i }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /^編集$/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^プレビュー$/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /^プレビュー$/ }));
    expect(within(dialog).getByText('プレビューする内容がありません。')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /キャンセル/i }));

    await user.click(screen.getByText('Locale Spec'));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /^Markdown$/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^プレーン$/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^編集$/ })).toBeInTheDocument();
    expect(within(dialog).getByText('説明はありません。')).toBeInTheDocument();
  });

  it('excludes archived Tasks from Scene Projection and resets Completed Shelf stackedArtifactCount', () => {
    const now = '2026-12-02T09:00:00.000Z';
    const makeStageTask = (
      id: string,
      status: Task['status'],
      archivedAt: string | null,
    ): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId: null,
      title: `Stage ${id}`,
      description: '',
      status,
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: status === 'in_progress' || status === 'awaiting_review' ? 'smith-1' : null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt,
      createdAt: now,
      updatedAt: now,
    });

    const projection = projectWorkshopScene({
      tasks: [
        makeStageTask('active-ready', 'ready', null),
        makeStageTask('archived-ready', 'ready', now),
        makeStageTask('active-wip', 'in_progress', null),
        makeStageTask('archived-review', 'awaiting_review', now),
        makeStageTask('active-done', 'completed', null),
        makeStageTask('archived-done-1', 'completed', now),
        makeStageTask('archived-done-2', 'completed', now),
      ],
      artisans: [],
    });

    expect(projection.stations.scroll_board.taskIds).toEqual(['active-ready']);
    expect(projection.stations.workbenches.taskIds).toEqual(['active-wip']);
    expect(projection.stations.review_counter.taskIds).toEqual([]);
    expect(projection.stations.completed_shelf.taskIds).toEqual(['active-done']);
    expect(projection.stations.completed_shelf.count).toBe(1);
    expect(projection.stackedArtifactCount).toBe(1);

    const clearedProjection = projectWorkshopScene({
      tasks: [
        makeStageTask('archived-done-1', 'completed', now),
        makeStageTask('archived-done-2', 'completed', now),
      ],
      artisans: [],
    });
    expect(clearedProjection.stations.completed_shelf.count).toBe(0);
    expect(clearedProjection.stackedArtifactCount).toBe(0);
  });

  it('supports Task Inspector Archive/Unarchive, inline 409 Conflict errors, read-only archived lock, live SSE reactivity, and 4-locale i18n', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T09:30:00.000Z';
    const makeItem = (
      id: string,
      title: string,
      status: Task['status'],
      parentTaskId: string | null = null,
      archivedAt: string | null = null,
    ): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId,
      title,
      description: '## Craft Notes',
      status,
      priority: 2,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: status === 'failed' ? 'Kiln stall' : null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt,
      createdAt: now,
      updatedAt: now,
    });

    const parentTask = makeItem('t-parent', 'Completed Parent With Active Child', 'completed');
    const activeChild = makeItem('t-child-ready', 'Active Child Subtask', 'ready', 't-parent');
    const archivableDone = makeItem('t-done-clean', 'Clean Completed Scroll', 'completed');
    const archivedFailed = makeItem(
      't-archived-fail',
      'Archived Failed Task',
      'failed',
      null,
      '2026-12-02T08:00:00.000Z',
    );
    const sseDone = makeItem('t-sse-done', 'SSE Shelf Artifact', 'completed');

    const transport = new FakeWorkshopTransport({
      tasks: [parentTask, activeChild, archivableDone, archivedFailed, sseDone],
    });

    render(<App transport={transport} />);

    // Completed Shelf starts with 3 unarchived completed tasks
    expect(await screen.findByText('Clean Completed Scroll')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Completed Shelf.*3/i })).toBeInTheDocument();
    // Pre-archived failed task is excluded from active list
    expect(screen.queryByText('Archived Failed Task')).toBeNull();

    // Attempting to archive parent with active child shows inline 409 Conflict alert
    await user.click(screen.getByText('Completed Parent With Active Child'));
    let dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Archive$/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/409 Conflict/i);
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));

    // Archiving clean completed task removes it from active list, drops Completed Shelf count,
    // displays archived banner, locks controls, and exposes Unarchive
    await user.click(screen.getByText('Clean Completed Scroll'));
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Archive$/i }));

    expect(await within(dialog).findByText('Archived — Read-only')).toBeInTheDocument();
    expect(within(dialog).getByText(/\(archived\)/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Task Title$/i)).toBeDisabled();
    expect(within(dialog).getByLabelText(/^Priority$/i)).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: /^Edit$/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Save Changes/i })).toBeNull();
    expect(within(dialog).getByLabelText(/New Subtask Title/i)).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Add Subtask/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Completed Shelf.*2/i })).toBeInTheDocument();

    // Unarchive restores the task to active list and Completed Shelf
    await user.click(within(dialog).getByRole('button', { name: /^Unarchive$/i }));
    await within(dialog).findByRole('button', { name: /^Archive$/i });
    expect(within(dialog).queryByText('Archived — Read-only')).toBeNull();
    expect(within(dialog).getByText(/\(unarchived\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Completed Shelf.*3/i })).toBeInTheDocument();

    // Live SSE task.archived removes SSE Shelf Artifact from active list and updates shelf
    const archivedSseTask: Task = { ...sseDone, archivedAt: '2026-12-02T10:15:00.000Z' };
    act(() => {
      transport.emit({
        eventId: 'evt-arch-1',
        type: 'task.archived',
        projectId: 'proj-default',
        timestamp: '2026-12-02T10:15:00.000Z',
        payload: { task: archivedSseTask, archivedIds: [sseDone.id] },
      });
    });
    expect(screen.queryByText('SSE Shelf Artifact')).toBeNull();
    expect(screen.getByRole('button', { name: /Completed Shelf.*2/i })).toBeInTheDocument();

    // Live SSE task.unarchived restores SSE Shelf Artifact to active list and shelf
    act(() => {
      transport.emit({
        eventId: 'evt-unarch-1',
        type: 'task.unarchived',
        projectId: 'proj-default',
        timestamp: '2026-12-02T10:16:00.000Z',
        payload: { task: { ...sseDone, archivedAt: null }, unarchivedIds: [sseDone.id] },
      });
    });
    expect(await screen.findByText('SSE Shelf Artifact')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Completed Shelf.*3/i })).toBeInTheDocument();

    // Close modal and verify archived failed task lock via Unarchive SSE / direct open + 4 locales
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));
    // Emit task.unarchived then task.archived on archivedFailed while open? Instead emit task.archived on Clean Completed Scroll while open and check ja / zh-CN / zh-TW translations
    await user.click(screen.getByText('Clean Completed Scroll'));
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Archive$/i }));
    await within(dialog).findByText('Archived — Read-only');

    const langSelect = screen.getByLabelText(/Language/i);
    await user.selectOptions(langSelect, 'ja');
    expect(within(dialog).getByText('アーカイブ済み — 読み取り専用')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^アーカイブ解除$/ })).toBeInTheDocument();

    await user.selectOptions(langSelect, 'zh-CN');
    expect(within(dialog).getByText('已归档 — 只读')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^取消归档$/ })).toBeInTheDocument();

    await user.selectOptions(langSelect, 'zh-TW');
    expect(within(dialog).getByText('已封存 — 唯讀')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^取消封存$/ })).toBeInTheDocument();

    // Reset to English and verify archiving a failed task locks Re-queue & Cancel Task
    await user.selectOptions(langSelect, 'en');
    await user.click(within(dialog).getByRole('button', { name: /Close Task:/i }));
    await transport.unarchiveTask(archivedFailed.id);
    act(() => {
      transport.emit({
        eventId: 'evt-unarch-fail',
        type: 'task.unarchived',
        projectId: 'proj-default',
        timestamp: '2026-12-02T10:17:00.000Z',
        payload: {
          task: { ...archivedFailed, archivedAt: null },
          unarchivedIds: [archivedFailed.id],
        },
      });
    });
    await user.click(await screen.findByText('Archived Failed Task'));
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Archive$/i }));
    expect(await within(dialog).findByText('Archived — Read-only')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Re-queue/i })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Cancel Task/i })).toBeDisabled();
  });

  it('shows Clear Shelf only when eligible completed work exists, clears shelf across Stage and Atelier, and reports skipped subtasks under active parents in all 4 locales', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T11:00:00.000Z';
    const makeItem = (
      id: string,
      title: string,
      status: Task['status'],
      parentTaskId: string | null = null,
    ): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId,
      title,
      description: '',
      status,
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: status === 'in_progress' ? 'smith-1' : null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    // Case A: only an active parent with a completed subtask -> Clear Shelf hidden
    const activeParentOnly = new FakeWorkshopTransport({
      tasks: [
        makeItem('t-active-p', 'Active Parent', 'in_progress'),
        makeItem('t-done-sub', 'Completed Subtask Under Active', 'completed', 't-active-p'),
      ],
    });
    const firstRender = render(<App transport={activeParentOnly} />);
    expect(await screen.findByText('Completed Subtask Under Active')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clear Shelf/i })).toBeNull();
    firstRender.unmount();

    // Case B: eligible completed root + completed subtask under active parent
    const mixedTransport = new FakeWorkshopTransport({
      tasks: [
        makeItem('t-clean-1', 'Clean Completed One', 'completed'),
        makeItem('t-clean-2', 'Clean Completed Two', 'completed'),
        makeItem('t-wip-parent', 'WIP Parent', 'in_progress'),
        makeItem('t-skipped-sub', 'Skipped Subtask', 'completed', 't-wip-parent'),
      ],
    });
    const secondRender = render(<App transport={mixedTransport} />);
    expect(await screen.findByRole('button', { name: /Completed Shelf.*3/i })).toBeInTheDocument();
    const clearBtn = screen.getByRole('button', { name: /Clear Shelf/i });
    await user.click(clearBtn);

    // Eligible completed tasks archived; skipped subtask remains on Completed Shelf
    const stageSection = screen.getByRole('region', { name: /Kobo Pixel-Art Workshop Stage/i });
    const notice = await within(stageSection).findByRole('status');
    expect(notice).toHaveTextContent(
      /Cleared 2 completed task\(s\) into the archive \(1 completed subtask\(s\) under active parents were kept on the floor\)/i,
    );
    expect(screen.getByRole('button', { name: /Completed Shelf.*1/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clear Shelf/i })).toBeNull();

    // Notice localizes across ja, zh-CN, zh-TW and dismisses cleanly
    const langSelect = screen.getByLabelText(/Language/i);
    await user.selectOptions(langSelect, 'ja');
    const jaStage = screen.getByRole('region', { name: /Kobo ピクセルアート工房ステージ/i });
    expect(within(jaStage).getByRole('status')).toHaveTextContent(
      /完了タスク 2 件をアーカイブへ整理しました/,
    );

    await user.selectOptions(langSelect, 'zh-CN');
    const zhCnStage = screen.getByRole('region', { name: /Kobo 像素风工坊舞台/i });
    expect(within(zhCnStage).getByRole('status')).toHaveTextContent(/已归档 2 个已完成任务/);

    await user.selectOptions(langSelect, 'zh-TW');
    const zhTwStage = screen.getByRole('region', { name: /Kobo 像素風工坊舞台/i });
    expect(within(zhTwStage).getByRole('status')).toHaveTextContent(/已封存 2 個已完成任務/);

    await user.selectOptions(langSelect, 'en');
    const enStage = screen.getByRole('region', { name: /Kobo Pixel-Art Workshop Stage/i });
    await user.click(
      within(within(enStage).getByRole('status')).getByRole('button', { name: /Dismiss/i }),
    );
    expect(within(enStage).queryByRole('status')).toBeNull();
    secondRender.unmount();

    // Case C: clearing all completed tasks resets shelf to 0 across Stage and live Atelier
    const cleanTransport = new FakeWorkshopTransport({
      tasks: [
        makeItem('t-shelf-1', 'Shelf Item 1', 'completed'),
        makeItem('t-shelf-2', 'Shelf Item 2', 'completed'),
      ],
    });
    render(<App transport={cleanTransport} />);
    expect(await screen.findByRole('button', { name: /Completed Shelf.*2/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Clear Shelf/i }));

    const cleanStage = screen.getByRole('region', { name: /Kobo Pixel-Art Workshop Stage/i });
    expect(await within(cleanStage).findByRole('status')).toHaveTextContent(
      /Cleared 2 completed task\(s\) from the shelf into the archive/i,
    );
    expect(screen.getByRole('button', { name: /Completed Shelf.*0/i })).toBeInTheDocument();

    // Navigate to /atelier and verify live Atelier Completed Shelf is also 0
    await user.click(screen.getByRole('button', { name: /Open Atelier/i }));
    expect(await screen.findByRole('button', { name: /Completed Shelf.*0/i })).toBeInTheDocument();
  });

  it('supports unified /, /tasks, /atelier navigation with aria-current, popstate, preserved Project/Modal/SSE state, and Completed Shelf inspection on Home', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T12:00:00.000Z';
    const transport = new FakeWorkshopTransport({
      tasks: [
        {
          id: 't-home-ready',
          projectId: 'proj-default',
          parentTaskId: null,
          title: 'Active Home Scroll',
          description: '',
          status: 'ready',
          priority: 1,
          tags: [],
          requiredCapabilities: [],

          preferredCapabilities: [],
          routingMode: 'strict' as const,
          budgetUsd: null,
          usageTotals: createEmptyUsageRollup(),
          unroutableNotifiedAt: null,
          blockedBy: [],
          scheduledAt: null,
          requireReview: false,
          assigneeId: null,
          leaseDurationSeconds: 900,
          leaseExpiresAt: null,
          retryCount: 0,
          maxRetries: 3,
          result: null,
          failureReason: null,
          reviewChecklist: [],
          reviewRounds: [],
          revisionCount: 0,
          preferredAssigneeId: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 't-home-done',
          projectId: 'proj-default',
          parentTaskId: null,
          title: 'Unarchived Shelf Finish',
          description: '',
          status: 'completed',
          priority: 1,
          tags: [],
          requiredCapabilities: [],

          preferredCapabilities: [],
          routingMode: 'strict' as const,
          budgetUsd: null,
          usageTotals: createEmptyUsageRollup(),
          unroutableNotifiedAt: null,
          blockedBy: [],
          scheduledAt: null,
          requireReview: false,
          assigneeId: null,
          leaseDurationSeconds: 900,
          leaseExpiresAt: null,
          retryCount: 0,
          maxRetries: 3,
          result: null,
          failureReason: null,
          reviewChecklist: [],
          reviewRounds: [],
          revisionCount: 0,
          preferredAssigneeId: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
    const guildProject = await transport.createProject({
      slug: 'guild-nav',
      name: 'Guild Nav Hall',
      description: '',
    });
    const guildTask = await transport.createTask({
      projectId: guildProject.id,
      title: 'Guild Hall Beam',
    });

    // Direct load at /tasks
    render(<App transport={transport} initialPath="/tasks" />);
    expect(window.location.pathname).toBe('/tasks');
    expect(screen.queryByRole('group', { name: /Workspace view/i })).toBeNull();

    const nav = await screen.findByRole('navigation', { name: /Primary workspace navigation/i });
    const tasksLink = within(nav).getByRole('link', { name: /^Tasks$/i });
    const workshopLink = within(nav).getByRole('link', { name: /^Workshop$/i });
    const atelierLink = within(nav).getByRole('link', { name: /^Atelier$/i });
    expect(tasksLink).toHaveAttribute('aria-current', 'page');
    expect(workshopLink).not.toHaveAttribute('aria-current');
    expect(atelierLink).not.toHaveAttribute('aria-current');

    // Switch project on /tasks and open TaskInspectorModal before navigating to /
    await user.selectOptions(screen.getByLabelText(/Active Project/i), guildProject.id);
    await user.click(await screen.findByText(guildTask.title));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    await user.click(workshopLink);
    expect(window.location.pathname).toBe('/');
    expect(
      within(screen.getByRole('navigation', { name: /Primary workspace navigation/i })).getByRole(
        'link',
        { name: /^Workshop$/i },
      ),
    ).toHaveAttribute('aria-current', 'page');
    // Active Project and open TaskInspectorModal stay intact across route change
    expect(screen.getByLabelText(/Active Project/i)).toHaveValue(guildProject.id);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close Task:/i }));

    // Switch back to default project on Home and verify Completed Shelf inspection filters Home list
    await user.selectOptions(screen.getByLabelText(/Active Project/i), 'proj-default');
    expect(await screen.findByText('Active Home Scroll')).toBeInTheDocument();
    expect(screen.getByText('Unarchived Shelf Finish')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Completed Shelf.*1/i }));
    const homeTable = screen.getByRole('table');
    expect(within(homeTable).getByText('Unarchived Shelf Finish')).toBeInTheDocument();
    expect(within(homeTable).queryByText('Active Home Scroll')).toBeNull();

    // Navigate to /atelier via header nav link
    await user.click(
      within(screen.getByRole('navigation', { name: /Primary workspace navigation/i })).getByRole(
        'link',
        { name: /^Atelier$/i },
      ),
    );
    expect(window.location.pathname).toBe('/atelier');
    expect(await screen.findByLabelText(/Kobo Grand Atelier/i)).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: /Primary workspace navigation/i })).getByRole(
        'link',
        { name: /^Atelier$/i },
      ),
    ).toHaveAttribute('aria-current', 'page');

    // Browser popstate back to /tasks
    act(() => {
      window.history.pushState({}, '', '/tasks');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(await screen.findByRole('main', { name: /Workshop Tasks Page/i })).toBeInTheDocument();
  });

  it('supports Active/Archived/All scopes, Project switching, empty states, live archive/unarchive SSE sync, and 4-locale i18n on /tasks', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T12:30:00.000Z';
    const makeScopedTask = (
      id: string,
      projectId: string,
      title: string,
      status: Task['status'],
      archivedAt: string | null = null,
    ): Task => ({
      id,
      projectId,
      parentTaskId: null,
      title,
      description: '',
      status,
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt,
      createdAt: now,
      updatedAt: now,
    });

    const activeDefault = makeScopedTask('t-act-1', 'proj-default', 'Active Blade Forge', 'ready');
    const archivedDefault = makeScopedTask(
      't-arc-1',
      'proj-default',
      'Archived Kiln Run',
      'completed',
      '2026-12-02T11:00:00.000Z',
    );
    const archivedGuild = makeScopedTask(
      't-arc-2',
      'proj-2',
      'Archived Guild Seal',
      'cancelled',
      '2026-12-02T11:15:00.000Z',
    );

    const transport = new FakeWorkshopTransport({
      tasks: [activeDefault, archivedDefault, archivedGuild],
    });
    await transport.createProject({ slug: 'guild-tasks', name: 'Guild Tasks', description: '' });
    const emptyProj = await transport.createProject({
      slug: 'empty-forge',
      name: 'Empty Forge',
      description: '',
    });

    render(<App transport={transport} initialPath="/tasks" />);

    const scopeTabs = await screen.findByRole('tablist', { name: /Archive scope/i });
    const activeTab = within(scopeTabs).getByRole('tab', { name: /^Active$/i });
    const archivedTab = within(scopeTabs).getByRole('tab', { name: /^Archived$/i });
    const allTab = within(scopeTabs).getByRole('tab', { name: /^All$/i });

    expect(activeTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Active Blade Forge')).toBeInTheDocument();
    expect(screen.queryByText('Archived Kiln Run')).toBeNull();

    // Switch to Archived scope -> loads archivedDefault, hides activeDefault
    await user.click(archivedTab);
    expect(archivedTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Archived Kiln Run')).toBeInTheDocument();
    expect(screen.queryByText('Active Blade Forge')).toBeNull();

    // Navigating back to Home (/) keeps WorkshopStage active tasks intact
    await user.click(
      within(screen.getByRole('navigation', { name: /Primary workspace navigation/i })).getByRole(
        'link',
        { name: /^Workshop$/i },
      ),
    );
    expect(await screen.findByText('Active Blade Forge')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Scroll Board.*1/i })).toBeInTheDocument();
    expect(screen.queryByText('Archived Kiln Run')).toBeNull();

    // Return to /tasks (still Archived) and verify SSE task.archived / task.unarchived reactivity
    await user.click(
      within(screen.getByRole('navigation', { name: /Primary workspace navigation/i })).getByRole(
        'link',
        { name: /^Tasks$/i },
      ),
    );
    expect(await screen.findByText('Archived Kiln Run')).toBeInTheDocument();

    act(() => {
      transport.emit({
        eventId: 'evt-tasks-arch-1',
        type: 'task.archived',
        projectId: 'proj-default',
        timestamp: '2026-12-02T12:35:00.000Z',
        payload: {
          task: { ...activeDefault, status: 'completed', archivedAt: '2026-12-02T12:35:00.000Z' },
          archivedIds: [activeDefault.id],
        },
      });
    });
    expect(await screen.findByText('Active Blade Forge')).toBeInTheDocument();

    act(() => {
      transport.emit({
        eventId: 'evt-tasks-unarch-1',
        type: 'task.unarchived',
        projectId: 'proj-default',
        timestamp: '2026-12-02T12:36:00.000Z',
        payload: {
          task: { ...archivedDefault, archivedAt: null },
          unarchivedIds: [archivedDefault.id],
        },
      });
    });
    expect(screen.queryByText('Archived Kiln Run')).toBeNull();

    // Switch to All scope
    await user.click(screen.getByRole('tab', { name: /^All$/i }));
    expect(screen.getByRole('tab', { name: /^All$/i })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Active Blade Forge')).toBeInTheDocument();

    // Switch Project on /tasks -> refreshes scoped list and shows empty states cleanly
    await user.selectOptions(screen.getByLabelText(/Active Project/i), 'proj-2');
    expect(await screen.findByText('Archived Guild Seal')).toBeInTheDocument();
    expect(screen.queryByText('Active Blade Forge')).toBeNull();

    // Active scope on proj-2 has 0 tasks -> localized Active empty state
    await user.click(screen.getByRole('tab', { name: /^Active$/i }));
    expect(
      await screen.findByText(
        /No active tasks in this project yet\. Create a task to get started\./i,
      ),
    ).toBeInTheDocument();

    // Empty Archived scope in a brand-new project -> localized Archived empty state
    await user.selectOptions(screen.getByLabelText(/Active Project/i), emptyProj.id);
    await user.click(screen.getByRole('tab', { name: /^Archived$/i }));
    expect(await screen.findByText(/No archived tasks in this project yet\./i)).toBeInTheDocument();

    // 4-locale i18n verification on /tasks (ja, zh-CN, zh-TW, en)
    const langSelect = screen.getByLabelText(/Language/i);
    await user.selectOptions(langSelect, 'ja');
    expect(screen.getByRole('link', { name: /^工房$/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^タスク$/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('tab', { name: /^アクティブ$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^アーカイブ済み$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^すべて$/ })).toBeInTheDocument();
    expect(
      screen.getByText('このプロジェクトにアーカイブ済みのタスクはまだありません。'),
    ).toBeInTheDocument();

    await user.selectOptions(langSelect, 'zh-CN');
    expect(screen.getByRole('link', { name: /^工坊$/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^任务$/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('tab', { name: /^活跃$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^已归档$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^全部$/ })).toBeInTheDocument();
    expect(screen.getByText('此项目中暂无已归档任务。')).toBeInTheDocument();

    await user.selectOptions(langSelect, 'zh-TW');
    expect(screen.getByRole('link', { name: /^工坊$/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^任務$/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('tab', { name: /^活躍$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^已封存$/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^全部$/ })).toBeInTheDocument();
    expect(screen.getByText('此專案中尚無已封存任務。')).toBeInTheDocument();
  });

  it('defaults /tasks to recursive Tree view with multi-level rollups, Expand/Collapse All, and out-of-scope orphan root promotion', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T13:00:00.000Z';
    const makeNode = (
      id: string,
      title: string,
      status: Task['status'],
      parentTaskId: string | null = null,
      archivedAt: string | null = null,
    ): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId,
      title,
      description: '',
      status,
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: status === 'in_progress' ? 'smith-1' : null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt,
      createdAt: now,
      updatedAt: now,
    });

    const transport = new FakeWorkshopTransport({
      tasks: [
        makeNode('n-root', 'Root Epic', 'in_progress', null),
        makeNode('n-mid-a', 'Mid Stage A', 'in_progress', 'n-root'),
        makeNode('n-mid-b', 'Mid Stage B', 'completed', 'n-root'),
        makeNode('n-leaf-done', 'Leaf Done', 'completed', 'n-mid-a'),
        makeNode('n-leaf-ready', 'Leaf Ready', 'ready', 'n-mid-a'),
        makeNode('n-grand-done', 'Grandchild Done', 'completed', 'n-mid-b'),
        makeNode(
          'n-orphan-arch',
          'Orphan Archived Leaf',
          'completed',
          'n-root',
          '2026-12-02T12:00:00.000Z',
        ),
      ],
    });

    render(<App transport={transport} initialPath="/tasks" />);

    const treeBtn = await screen.findByRole('button', { name: /^Tree$/i });
    expect(treeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('tab', { name: /^Active$/i })).toHaveAttribute('aria-selected', 'true');

    const treeSection = screen.getByRole('region', { name: /Hierarchical task tree/i });
    expect(within(treeSection).getByText('Root Epic')).toBeInTheDocument();
    expect(within(treeSection).getByText('Leaf Done')).toBeInTheDocument();
    expect(within(treeSection).getByText('Grandchild Done')).toBeInTheDocument();

    // Recursive descendant rollups across all depths
    expect(within(treeSection).getByText('3/5 done')).toBeInTheDocument();
    expect(within(treeSection).getByText('1/2 done')).toBeInTheDocument();
    expect(within(treeSection).getByText('1/1 done')).toBeInTheDocument();
    expect(
      within(treeSection).getByRole('progressbar', {
        name: /3 of 5 descendant tasks completed/i,
      }),
    ).toBeInTheDocument();

    // Per-node collapse & expand
    const collapseMidA = within(treeSection).getByRole('button', { name: /Collapse Mid Stage A/i });
    expect(collapseMidA).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseMidA);
    expect(
      within(treeSection).getByRole('button', { name: /Expand Mid Stage A/i }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(within(treeSection).queryByText('Leaf Done')).toBeNull();

    await user.click(within(treeSection).getByRole('button', { name: /Expand Mid Stage A/i }));
    expect(within(treeSection).getByText('Leaf Done')).toBeInTheDocument();

    // Collapse All & Expand All
    await user.click(within(treeSection).getByRole('button', { name: /Collapse All/i }));
    expect(within(treeSection).queryByText('Mid Stage A')).toBeNull();
    expect(within(treeSection).queryByText('Grandchild Done')).toBeNull();

    await user.click(within(treeSection).getByRole('button', { name: /Expand All/i }));
    expect(within(treeSection).getByText('Mid Stage A')).toBeInTheDocument();
    expect(within(treeSection).getByText('Grandchild Done')).toBeInTheDocument();

    // Out-of-scope orphan promotion in Archived tab
    await user.click(screen.getByRole('tab', { name: /^Archived$/i }));
    expect(await within(treeSection).findByText('Orphan Archived Leaf')).toBeInTheDocument();
    expect(within(treeSection).queryByText('Root Epic')).toBeNull();
  });

  it('supports muted-ancestor filtering, inline + Subtask, row Archive/Unarchive with 409 feedback, and 4-locale i18n in TaskTree', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T13:30:00.000Z';
    const makeNode = (
      id: string,
      title: string,
      status: Task['status'],
      parentTaskId: string | null = null,
    ): Task => ({
      id,
      projectId: 'proj-default',
      parentTaskId,
      title,
      description: '',
      status,
      priority: 2,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const transport = new FakeWorkshopTransport({
      tasks: [
        makeNode('r-1', 'Parent Lantern', 'in_progress', null),
        makeNode('c-1', 'Branch Frame', 'in_progress', 'r-1'),
        makeNode('g-1', 'Target Copper Pin', 'ready', 'c-1'),
        makeNode('c-2', 'Clean Completed Finial', 'completed', 'r-1'),
        makeNode('r-blocked', 'Blocked Done Root', 'completed', null),
        makeNode('c-active-block', 'Active Blocker Child', 'ready', 'r-blocked'),
      ],
    });

    render(<App transport={transport} initialPath="/tasks" />);
    const treeSection = await screen.findByRole('region', { name: /Hierarchical task tree/i });
    expect(await within(treeSection).findByText('Target Copper Pin')).toBeInTheDocument();

    // Collapse all, then search for Target Copper Pin -> auto-expands muted ancestors
    await user.click(within(treeSection).getByRole('button', { name: /Collapse All/i }));
    expect(within(treeSection).queryByText('Target Copper Pin')).toBeNull();

    const searchInput = screen.getByLabelText(/Search tasks/i);
    await user.type(searchInput, 'Target Copper Pin');
    expect(await within(treeSection).findByText('Target Copper Pin')).toBeInTheDocument();
    expect(within(treeSection).queryByText('Clean Completed Finial')).toBeNull();

    const parentCard = within(treeSection)
      .getByText('Parent Lantern')
      .closest('[data-muted-ancestor]');
    const branchCard = within(treeSection)
      .getByText('Branch Frame')
      .closest('[data-muted-ancestor]');
    const targetCard = within(treeSection)
      .getByText('Target Copper Pin')
      .closest('[data-muted-ancestor]');
    expect(parentCard).toHaveAttribute('data-muted-ancestor', 'true');
    expect(branchCard).toHaveAttribute('data-muted-ancestor', 'true');
    expect(targetCard).toBeNull();

    await user.clear(searchInput);

    // Status filter also renders non-matching ancestors muted
    const statusSelect = screen.getByLabelText(/^Status$/i);
    await user.selectOptions(statusSelect, 'ready');
    expect(
      within(treeSection).getByText('Parent Lantern').closest('[data-muted-ancestor]'),
    ).toHaveAttribute('data-muted-ancestor', 'true');
    expect(within(treeSection).getByText('Target Copper Pin')).toBeInTheDocument();
    expect(within(treeSection).queryByText('Clean Completed Finial')).toBeNull();
    await user.selectOptions(statusSelect, '');

    // Inline + Subtask on Branch Frame (without popping open TaskInspectorModal)
    await user.click(
      within(treeSection).getByRole('button', { name: /Add subtask under Branch Frame/i }),
    );
    const subtaskInput = within(treeSection).getByLabelText(/New subtask title for Branch Frame/i);
    await user.type(subtaskInput, 'Polish Brass Rivet');
    await user.click(within(treeSection).getByRole('button', { name: /^Add$/i }));
    expect(await within(treeSection).findByText('Polish Brass Rivet')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();

    // Row-level Archive on Blocked Done Root displays inline 409 Conflict alert
    await user.click(
      within(treeSection).getByRole('button', { name: /Archive Blocked Done Root/i }),
    );
    expect(await within(treeSection).findByRole('alert')).toHaveTextContent(/409 Conflict/i);

    // Row-level Archive on Clean Completed Finial removes from Active tree; Unarchive in All scope restores
    await user.click(
      within(treeSection).getByRole('button', { name: /Archive Clean Completed Finial/i }),
    );
    expect(within(treeSection).queryByText('Clean Completed Finial')).toBeNull();

    await user.click(screen.getByRole('tab', { name: /^All$/i }));
    expect(await within(treeSection).findByText('Clean Completed Finial')).toBeInTheDocument();
    expect(
      within(treeSection).queryByRole('button', {
        name: /Add subtask under Clean Completed Finial/i,
      }),
    ).toBeNull();
    expect(
      within(treeSection).getByRole('button', { name: /Unarchive Clean Completed Finial/i }),
    ).toBeInTheDocument();
    await user.click(
      within(treeSection).getByRole('button', { name: /Unarchive Clean Completed Finial/i }),
    );
    expect(
      await within(treeSection).findByRole('button', {
        name: /Add subtask under Clean Completed Finial/i,
      }),
    ).toBeInTheDocument();

    // 4-locale i18n for Tree view controls (ja, zh-CN, zh-TW)
    const langSelect = screen.getByLabelText(/Language/i);
    await user.selectOptions(langSelect, 'ja');
    expect(screen.getByRole('button', { name: /^ツリー$/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /すべて展開/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /すべて折りたたむ/ })).toBeInTheDocument();

    await user.selectOptions(langSelect, 'zh-CN');
    expect(screen.getByRole('button', { name: /^树形$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /全部展开/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /全部折叠/ })).toBeInTheDocument();

    await user.selectOptions(langSelect, 'zh-TW');
    expect(screen.getByRole('button', { name: /^樹狀$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /全部展開/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /全部收合/ })).toBeInTheDocument();
  });

  it('deduplicates archived listTasks fetch on project switch and caps TaskTree visual depth at 12rem', async () => {
    const user = userEvent.setup();
    const now = '2026-12-02T14:00:00.000Z';
    const makeDeepNode = (
      id: string,
      projectId: string,
      title: string,
      parentTaskId: string | null,
      archivedAt: string | null = null,
    ): Task => ({
      id,
      projectId,
      parentTaskId,
      title,
      description: '',
      status: archivedAt ? 'completed' : 'ready',
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt,
      createdAt: now,
      updatedAt: now,
    });

    const deepChain: Task[] = [];
    for (let i = 0; i < 10; i++) {
      deepChain.push(
        makeDeepNode(
          `deep-${i}`,
          'proj-default',
          `Depth Level ${i}`,
          i === 0 ? null : `deep-${i - 1}`,
        ),
      );
    }

    const transport = new FakeWorkshopTransport({
      projects: [
        {
          id: 'proj-default',
          slug: 'default',
          name: 'Default Workshop',
          description: '',
          webhooks: [],
          reviewPolicy: createDefaultReviewPolicy(),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'proj-2',
          slug: 'second',
          name: 'Second Guild',
          description: '',
          webhooks: [],
          reviewPolicy: createDefaultReviewPolicy(),
          createdAt: now,
          updatedAt: now,
        },
      ],
      tasks: [
        ...deepChain,
        makeDeepNode('arch-p2', 'proj-2', 'Archived Guild Item', null, '2026-12-02T13:00:00.000Z'),
      ],
    });
    const listTasksSpy = vi.spyOn(transport, 'listTasks');

    render(<App transport={transport} initialPath="/tasks" />);
    const treeSection = await screen.findByRole('region', { name: /Hierarchical task tree/i });
    expect(await within(treeSection).findByText('Depth Level 9')).toBeInTheDocument();

    const depth8Card = within(treeSection)
      .getByText('Depth Level 8')
      .closest('div[style]') as HTMLElement;
    const depth9Card = within(treeSection)
      .getByText('Depth Level 9')
      .closest('div[style]') as HTMLElement;
    expect(depth8Card.style.marginLeft).toBe('12rem');
    expect(depth9Card.style.marginLeft).toBe('12rem');

    await user.click(screen.getByRole('tab', { name: /^Archived$/i }));
    listTasksSpy.mockClear();

    await user.selectOptions(screen.getByLabelText(/Active Project/i), 'proj-2');
    expect(await within(treeSection).findByText('Archived Guild Item')).toBeInTheDocument();

    const archivedCallsForProj2 = listTasksSpy.mock.calls.filter(
      ([q]) => q?.projectId === 'proj-2' && q?.archived === 'archived',
    );
    expect(archivedCallsForProj2).toHaveLength(1);
  });
  it('opens the Artisan Stream drawer live and enters/exits Time-Lapse Replay', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const artisan = await transport.registerArtisan({
      handle: 'smith-alpha',
      name: 'Smith Alpha',
      capabilities: ['typescript'],
    });
    artisan.presenceStatus = 'working';
    const task = await transport.createTask({ title: 'Forge replay lantern' });
    task.status = 'in_progress';
    task.assigneeId = 'smith-alpha';
    artisan.activeTaskIds = [task.id];
    artisan.currentTaskId = task.id;
    const t0 = '2026-12-11T10:00:00.000Z';
    transport.artisanActivities = [
      {
        id: 'act-stream-1',
        taskId: task.id,
        actorType: 'artisan',
        actorId: 'smith-alpha',
        kind: 'status_post',
        message: 'Tempering the lantern frame',
        fromStatus: 'in_progress',
        toStatus: 'in_progress',
        createdAt: t0,
      },
    ];
    transport.timelineEvents = [
      {
        id: 'tl-1',
        taskId: task.id,
        taskTitle: task.title,
        actorType: 'foreman',
        actorId: 'foreman',
        kind: 'created',
        message: 'Task created',
        fromStatus: null,
        toStatus: 'ready',
        timestamp: t0,
      },
      {
        id: 'tl-2',
        taskId: task.id,
        taskTitle: task.title,
        actorType: 'artisan',
        actorId: 'smith-alpha',
        kind: 'state_change',
        message: 'Task claimed by smith-alpha',
        fromStatus: 'ready',
        toStatus: 'in_progress',
        timestamp: '2026-12-11T10:05:00.000Z',
      },
    ];

    render(<App transport={transport} />);
    expect(await screen.findByText('Forge replay lantern')).toBeInTheDocument();

    // Soundscape starts muted and toggles from the HUD.
    const muteToggle = screen.getByRole('button', { name: /Unmute Pixel Soundscape/i });
    expect(muteToggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(muteToggle);
    expect(screen.getByRole('button', { name: /Mute Pixel Soundscape/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: /Mute Pixel Soundscape/i }));

    // Roster click opens the Artisan Stream drawer with history + active task.
    await user.click(screen.getByRole('button', { name: /Smith Alpha/i }));
    const drawer = await screen.findByRole('dialog', {
      name: /Artisan Stream for @smith-alpha/i,
    });
    expect(within(drawer).getByText('Tempering the lantern frame')).toBeInTheDocument();
    expect(within(drawer).getByText('@smith-alpha · working')).toBeInTheDocument();
    expect(
      within(drawer).getByRole('button', { name: /Forge replay lantern\s*in progress/i }),
    ).toBeInTheDocument();

    // Live SSE status post appends to the stream.
    await act(async () => {
      transport.emit({
        eventId: 'evt-stream-2',
        type: 'task.status_posted',
        projectId: 'proj-default',
        timestamp: new Date().toISOString(),
        payload: {
          task: { ...task },
          activity: {
            id: 'act-stream-2',
            taskId: task.id,
            actorType: 'artisan',
            actorId: 'smith-alpha',
            kind: 'status_post',
            message: 'Lantern frame polished',
            fromStatus: 'in_progress',
            toStatus: 'in_progress',
            createdAt: new Date().toISOString(),
          },
        },
      });
    });
    expect(within(drawer).getByText('Lantern frame polished')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('dialog', { name: /Artisan Stream for @smith-alpha/i }),
    ).not.toBeInTheDocument();

    // Enter replay: transport bar with scrubber/counter, then exit to live.
    await user.click(screen.getByRole('button', { name: /Time-Lapse Replay/i }));
    const transportBar = await screen.findByRole('group', {
      name: /Time-Lapse Replay controls/i,
    });
    expect(within(transportBar).getByLabelText(/Replay timeline scrubber/i)).toBeInTheDocument();
    expect(within(transportBar).getByText(/Event \d+ \/ 2/i)).toBeInTheDocument();
    await user.click(within(transportBar).getByRole('button', { name: /Exit Replay/i }));
    expect(
      screen.queryByRole('group', { name: /Time-Lapse Replay controls/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Time-Lapse Replay/i })).toBeInTheDocument();
  });
});

class MockEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: MockEventSource[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;
  readyState = 0;
  closed = false;
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  private listeners = new Map<string, Set<(ev: Event) => void>>();

  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const fn = typeof listener === 'function' ? listener : (ev: Event) => listener.handleEvent(ev);
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const set = this.listeners.get(type);
    if (!set) return;
    if (typeof listener === 'function') {
      set.delete(listener);
    }
  }

  close() {
    this.readyState = MockEventSource.CLOSED;
    this.closed = true;
  }

  triggerOpen() {
    this.readyState = MockEventSource.OPEN;
    this.onopen?.(new Event('open'));
  }

  triggerError(fatalClosed = true) {
    if (fatalClosed) {
      this.readyState = MockEventSource.CLOSED;
    }
    this.onerror?.(new Event('error'));
  }

  triggerPing() {
    const event = new MessageEvent('ping', { data: JSON.stringify({ ok: true }) });
    for (const listener of this.listeners.get('ping') ?? []) {
      listener(event);
    }
  }
}

async function flushFakeTimerMicrotasks() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('Frontend SSE Reconnect & Boot Recovery Seam', () => {
  beforeEach(() => {
    window.localStorage.setItem(
      'kobo:tour:state',
      JSON.stringify({ status: 'completed', track: 'quick', version: 1 }),
    );
  });

  afterEach(() => {
    cleanup();
    window.localStorage.removeItem('kobo:tour:state');
    vi.restoreAllMocks();
    vi.useRealTimers();
    MockEventSource.instances = [];
  });

  function setupMockTransport(
    options?: ConstructorParameters<typeof AxiosSseWorkshopTransport>[1],
  ) {
    const now = '2026-12-02T12:00:00.000Z';
    const project: Project = {
      id: 'proj-1',
      slug: 'default',
      name: 'Default Workshop',
      description: 'Test workshop',
      webhooks: [],
      reviewPolicy: createDefaultReviewPolicy(),
      createdAt: now,
      updatedAt: now,
    };
    const task: Task = {
      id: 'task-1',
      projectId: 'proj-1',
      parentTaskId: null,
      title: 'Initial Task',
      description: 'Desc',
      status: 'ready',
      priority: 1,
      tags: [],
      requiredCapabilities: [],

      preferredCapabilities: [],
      routingMode: 'strict' as const,
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: [],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 120,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const transport = new AxiosSseWorkshopTransport('/api', options);
    const listProjectsSpy = vi.spyOn(transport, 'listProjects').mockResolvedValue([project]);
    const listTasksSpy = vi.spyOn(transport, 'listTasks').mockResolvedValue([task]);
    vi.spyOn(transport, 'listArtisans').mockResolvedValue([]);
    const getTaskSpy = vi.spyOn(transport, 'getTask').mockResolvedValue({
      ...task,
      blockedByStatuses: [],
      subtasks: [],
      subtaskRollup: computeSubtaskRollup([]),
      activities: [],
      incomingHandoffs: [],
      outgoingHandoffs: [],
    });

    return { transport, project, task, listProjectsSpy, listTasksSpy, getTaskSpy };
  }

  it('recovers from EventSource.CLOSED with capped exponential backoff and resyncs open task details', async () => {
    const originalEventSource = globalThis.EventSource;
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    vi.useFakeTimers();

    try {
      const { transport, task, listTasksSpy, getTaskSpy } = setupMockTransport({
        initialDelayMs: 1_000,
        maxDelayMs: 4_000,
        jitterRatio: 0,
        heartbeatTimeoutMs: 40_000,
      });

      render(<App transport={transport} />);
      await flushFakeTimerMicrotasks();

      expect(MockEventSource.instances).toHaveLength(1);
      const es0 = MockEventSource.instances[0];
      await act(async () => {
        es0.triggerOpen();
      });
      expect(screen.getByText('Live')).toBeInTheDocument();

      // Open the task inspector so we verify open-modal resync on reconnect
      fireEvent.click(screen.getByText('Initial Task'));
      await flushFakeTimerMicrotasks();
      expect(screen.getByRole('dialog')).toHaveTextContent('Initial Task');

      const updatedTask: Task = { ...task, title: 'Synced After Reconnect' };
      listTasksSpy.mockResolvedValue([updatedTask]);
      getTaskSpy.mockResolvedValue({
        ...updatedTask,
        blockedByStatuses: [],
        subtasks: [],
        subtaskRollup: computeSubtaskRollup([]),
        activities: [],
        incomingHandoffs: [],
        outgoingHandoffs: [],
      });

      // Fatal HTTP error sets EventSource.CLOSED — native browser would never retry
      await act(async () => {
        es0.triggerError(true);
      });
      expect(es0.closed).toBe(true);
      expect(screen.getByText('Reconnecting')).toBeInTheDocument();

      // 1st retry after 1000ms
      await act(async () => {
        await vi.advanceTimersByTimeAsync(999);
      });
      expect(MockEventSource.instances).toHaveLength(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(MockEventSource.instances).toHaveLength(2);

      // 2nd retry after 2000ms
      await act(async () => {
        MockEventSource.instances[1].triggerError(true);
        await vi.advanceTimersByTimeAsync(1_999);
      });
      expect(MockEventSource.instances).toHaveLength(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(MockEventSource.instances).toHaveLength(3);

      // 3rd retry after 4000ms
      await act(async () => {
        MockEventSource.instances[2].triggerError(true);
        await vi.advanceTimersByTimeAsync(3_999);
      });
      expect(MockEventSource.instances).toHaveLength(3);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(MockEventSource.instances).toHaveLength(4);

      // 4th retry capped at 4000ms
      await act(async () => {
        MockEventSource.instances[3].triggerError(true);
        await vi.advanceTimersByTimeAsync(4_000);
      });
      expect(MockEventSource.instances).toHaveLength(5);

      // Stream recovers: status returns to Live and workspace + open task refresh
      await act(async () => {
        MockEventSource.instances[4].triggerOpen();
      });
      await flushFakeTimerMicrotasks();

      expect(screen.getByText('Live')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveTextContent('Synced After Reconnect');

      // Backoff counter was reset on open -> next error retries in 1000ms
      await act(async () => {
        MockEventSource.instances[4].triggerError(true);
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(MockEventSource.instances).toHaveLength(6);
    } finally {
      cleanup();
      vi.useRealTimers();
      globalThis.EventSource = originalEventSource;
    }
  });

  it('keeps stream alive on ping events and reconnects when heartbeat watchdog expires', async () => {
    const originalEventSource = globalThis.EventSource;
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    vi.useFakeTimers();

    try {
      const { transport } = setupMockTransport({
        initialDelayMs: 1_000,
        maxDelayMs: 10_000,
        jitterRatio: 0,
        heartbeatTimeoutMs: 5_000,
      });

      render(<App transport={transport} />);
      await flushFakeTimerMicrotasks();

      const es0 = MockEventSource.instances[0];
      await act(async () => {
        es0.triggerOpen();
      });
      expect(screen.getByText('Live')).toBeInTheDocument();

      // Advance 4s, receive a ping, advance another 4s -> total 8s elapsed, still alive
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
        es0.triggerPing();
        await vi.advanceTimersByTimeAsync(4_000);
      });
      expect(es0.closed).toBe(false);
      expect(MockEventSource.instances).toHaveLength(1);
      expect(screen.getByText('Live')).toBeInTheDocument();

      // Advance remaining 1s with no ping -> watchdog closes zombie EventSource
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(es0.closed).toBe(true);
      expect(screen.getByText('Reconnecting')).toBeInTheDocument();

      // Backoff creates a fresh EventSource after 1000ms
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(MockEventSource.instances).toHaveLength(2);
      await act(async () => {
        MockEventSource.instances[1].triggerOpen();
      });
      expect(screen.getByText('Live')).toBeInTheDocument();
    } finally {
      cleanup();
      vi.useRealTimers();
      globalThis.EventSource = originalEventSource;
    }
  });

  it('short-circuits backoff cooldown on online, visibilitychange, and clicking Reconnecting', async () => {
    const originalEventSource = globalThis.EventSource;
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    vi.useFakeTimers();

    const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');

    try {
      const { transport } = setupMockTransport({
        initialDelayMs: 10_000,
        maxDelayMs: 30_000,
        jitterRatio: 0,
        heartbeatTimeoutMs: 40_000,
      });

      render(<App transport={transport} />);
      await flushFakeTimerMicrotasks();

      await act(async () => {
        MockEventSource.instances[0].triggerOpen();
        MockEventSource.instances[0].triggerError(true);
      });
      expect(MockEventSource.instances).toHaveLength(1);
      expect(screen.getByText('Reconnecting')).toBeInTheDocument();

      // 1. Browser 'online' event bypasses the 10s cooldown immediately
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      expect(MockEventSource.instances).toHaveLength(2);

      // 2. Document becoming visible bypasses cooldown immediately
      await act(async () => {
        MockEventSource.instances[1].triggerError(true);
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(MockEventSource.instances).toHaveLength(3);

      // 3. Clicking the Reconnecting badge forces an immediate reconnect
      await act(async () => {
        MockEventSource.instances[2].triggerError(true);
      });
      const reconnectButton = screen.getByRole('button', {
        name: /Reconnect event stream now/i,
      });
      await act(async () => {
        fireEvent.click(reconnectButton);
      });
      expect(MockEventSource.instances).toHaveLength(4);

      await act(async () => {
        MockEventSource.instances[3].triggerOpen();
      });
      expect(screen.getByText('Live')).toBeInTheDocument();
    } finally {
      if (visibilityDescriptor) {
        Object.defineProperty(document, 'visibilityState', visibilityDescriptor);
      }
      cleanup();
      vi.useRealTimers();
      globalThis.EventSource = originalEventSource;
    }
  });

  it('retries initial workspace boot failure with backoff and connects SSE once API recovers', async () => {
    const originalEventSource = globalThis.EventSource;
    MockEventSource.instances = [];
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
    vi.useFakeTimers();

    try {
      const { transport, project, listProjectsSpy } = setupMockTransport({
        initialDelayMs: 1_000,
        jitterRatio: 0,
      });
      listProjectsSpy.mockRejectedValueOnce(new Error('API starting')).mockResolvedValue([project]);

      render(<App transport={transport} />);
      await flushFakeTimerMicrotasks();

      expect(screen.getByText('API starting')).toBeInTheDocument();
      expect(screen.getByText('Reconnecting')).toBeInTheDocument();
      expect(MockEventSource.instances).toHaveLength(0);

      // Initial boot retry uses default 1000ms +/- 20% jitter (<= 1200ms)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_250);
      });
      await flushFakeTimerMicrotasks();

      expect(listProjectsSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('API starting')).toBeNull();
      expect(MockEventSource.instances).toHaveLength(1);

      await act(async () => {
        MockEventSource.instances[0].triggerOpen();
      });
      expect(screen.getByText('Live')).toBeInTheDocument();
    } finally {
      cleanup();
      vi.useRealTimers();
      globalThis.EventSource = originalEventSource;
    }
  });
  it('opens the Review Queue drawer from the header pill and resolves with checklist, inline comment, and round history', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    transport.projects[0].reviewPolicy = {
      ...createDefaultReviewPolicy(),
      requireAllChecklistItems: true,
    };
    const task = await transport.createTask({
      title: 'Polish review lantern',
      requireReview: true,
      reviewChecklist: [
        { id: 'check-tests', label: 'Tests pass', required: true, checked: false },
        { id: 'check-docs', label: 'Docs updated', required: false, checked: true },
      ],
    });
    const submittedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    task.status = 'awaiting_review';
    task.assigneeId = 'smith-1';
    task.revisionCount = 1;
    task.reviewRounds = [
      {
        round: 1,
        submittedBy: 'smith-1',
        submittedAt,
        summary: 'First pass',
        deliverables: [
          { id: 'diff-1', kind: 'diff', label: 'lantern.diff', content: '-old\n+new' },
        ],
        status: 'changes_requested',
        reviewerId: 'foreman',
        reviewedAt: submittedAt,
        decisionMessage: 'Needs a warmer glow',
        comments: [{ id: 'c-1', artifactId: 'diff-1', body: 'Too dim here' }],
      },
      {
        round: 2,
        submittedBy: 'smith-1',
        submittedAt,
        summary: 'Warmer glow applied',
        deliverables: [
          {
            id: 'pr-1',
            kind: 'pr',
            label: 'PR #42',
            uri: 'https://github.com/chiay/kobo/pull/42',
          },
          { id: 'diff-2', kind: 'diff', label: 'glow.diff', content: '-dim\n+bright' },
          {
            id: 'shot-1',
            kind: 'screenshot',
            label: 'lantern.png',
            uri: 'https://images.example.com/lantern.png',
          },
        ],
        status: 'pending',
        reviewerId: null,
        reviewedAt: null,
        decisionMessage: null,
        comments: [],
      },
    ];
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /1 awaiting review/i }));
    const drawer = await screen.findByRole('dialog', { name: /Review Queue/i });
    expect(within(drawer).getByText('@smith-1')).toBeInTheDocument();
    expect(within(drawer).getByText(/Waiting 2 hours/i)).toBeInTheDocument();
    expect(within(drawer).getByText(/1 PR · 1 diff/i)).toBeInTheDocument();

    // Escape closes the drawer; reopening works.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /Review Queue/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /1 awaiting review/i }));
    const drawer2 = await screen.findByRole('dialog', { name: /Review Queue/i });

    await user.click(within(drawer2).getByRole('button', { name: /Polish review lantern/i }));
    expect(await screen.findByText(/Awaiting Foreman Review/i)).toBeInTheDocument();
    expect(screen.getByText('PR #42')).toBeInTheDocument();
    // Screenshot deliverables do not auto-load; explicit click loads.
    expect(screen.queryByRole('img', { name: 'lantern.png' })).not.toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /Load screenshot from images\.example\.com/i }),
    );
    expect(screen.getByRole('img', { name: 'lantern.png' })).toHaveAttribute(
      'referrerpolicy',
      'no-referrer',
    );
    expect(screen.getByText(/Revisions: 1/i)).toBeInTheDocument();

    // Required checklist item gates Approve until checked locally.
    const approveBtn = screen.getByRole('button', { name: /Approve & Complete/i });
    expect(approveBtn).toBeDisabled();
    expect(approveBtn).toHaveAttribute('title', expect.stringMatching(/required checklist items/i));
    await user.click(screen.getByLabelText(/Tests pass/i));
    expect(approveBtn).toBeEnabled();
    expect(screen.getByLabelText(/Prefer same Artisan \(@smith-1\) for revisions/i)).toBeChecked();

    // Inline draft comment on the PR deliverable.
    await user.click(screen.getAllByRole('button', { name: /\+ Comment/i })[0]);
    await user.type(
      screen.getByPlaceholderText(/Comment on this deliverable/i),
      'Please link the issue',
    );
    await user.click(screen.getByRole('button', { name: /Add comment/i }));
    expect(screen.getByText(/Draft comments \(1\)/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Review feedback/i), 'One more pass');
    await user.click(screen.getByRole('button', { name: /Request Changes/i }));

    expect(transport.lastResolveReview?.input).toMatchObject({
      decision: 'request_changes',
      message: 'One more pass',
      reassignToSameArtisan: true,
      comments: [{ artifactId: 'pr-1', body: 'Please link the issue' }],
      checklistUpdates: [{ id: 'check-tests', checked: true }],
    });
    // Decision bar is gone (read-only) and round history shows both rounds
    // with the inline comment on the latest round.
    expect(await screen.findByText(/Round 2 — Changes Requested/i)).toBeInTheDocument();
    expect(screen.getByText(/Round 1 — Changes Requested/i)).toBeInTheDocument();
    expect(screen.getByText('Please link the issue')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve & Complete/i })).not.toBeInTheDocument();
  });

  it('edits Artisan Access & Scopes with presets and distinct all-vs-no projects', async () => {
    const user = userEvent.setup();
    const now = '2026-11-29T12:00:00.000Z';
    const transport = new FakeWorkshopTransport({
      artisans: [
        {
          id: 'a-1',
          handle: 'smith-1',
          name: 'Smith One',
          capabilities: ['backend'],
          scopes: [...DEFAULT_ARTISAN_SCOPES],
          allowedProjectIds: null,
          spriteConfig: {
            archetype: 'blacksmith',
            primaryColor: '#c2410c',
            accentColor: '#fbbf24',
          },
          presenceStatus: 'idle',
          currentTaskId: null,
          maxConcurrentTasks: 1,
          activeTaskIds: [],
          usageTotals: createEmptyUsageRollup(),
          hasApiKey: true,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /Artisans \(1\)/i }));
    await user.click(screen.getByRole('button', { name: /Access & Scopes/i }));
    expect(screen.getByText(/Access & Scopes — @smith-1/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/tasks:read/i)).toBeChecked();
    expect(screen.getByLabelText(/tasks:create/i)).not.toBeChecked();
    expect(screen.getByLabelText(/All projects/i)).toBeChecked();

    // Read-Only preset narrows scopes; specific-projects with none
    // selected is the distinct "no projects" state ([]), not all (null).
    await user.click(screen.getByRole('button', { name: /^Read-Only$/i }));
    expect(screen.getByLabelText(/tasks:claim/i)).not.toBeChecked();
    expect(screen.getByLabelText(/telemetry:read/i)).toBeChecked();
    await user.click(screen.getByLabelText(/Specific projects only/i));
    expect(screen.getByText(/cannot access any project/i)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Default Workshop/i }));
    await user.click(screen.getByRole('button', { name: /Save Access/i }));

    expect(transport.lastUpdateArtisan).toEqual({
      id: 'a-1',
      input: {
        scopes: ['tasks:read', 'prompts:read', 'telemetry:read'],
        allowedProjectIds: ['proj-default'],
      },
    });
    expect(await screen.findByText(/Access saved/i)).toBeInTheDocument();
  });

  it('manages Playbooks in Project Settings with an escaped live preview', async () => {
    const user = userEvent.setup();
    const now = '2026-11-29T12:00:00.000Z';
    const transport = new FakeWorkshopTransport();
    transport.playbooks = [
      {
        id: 'pb-1',
        projectId: 'proj-default',
        slug: 'execute-safely',
        title: 'Execute Safely',
        description: 'Safe execution brief',
        template: 'Build {{feature}} for {{audience}}.',
        variables: [
          { name: 'feature', description: 'Feature name', required: true },
          { name: 'audience', description: '', required: false, defaultValue: 'the Foreman' },
        ],
        tags: ['execution'],
        createdAt: now,
        updatedAt: now,
      },
    ];
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /Project Settings/i }));
    expect(await screen.findByText('Execute Safely')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Edit$/i }));
    // Default value interpolates; missing required value stays a placeholder.
    expect(screen.getByText('Build {{feature}} for the Foreman.')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Sample value for feature/i), '<b>lantern</b>');
    // Rendered as text, never raw HTML.
    expect(screen.getByText('Build <b>lantern</b> for the Foreman.')).toBeInTheDocument();
    expect(document.querySelector('pre b')).toBeNull();

    await user.clear(screen.getByLabelText(/Title/i));
    await user.type(screen.getByLabelText(/Title/i), 'Execute Very Safely');
    await user.click(screen.getByRole('button', { name: /Save Playbook/i }));
    expect(await screen.findByText('Execute Very Safely')).toBeInTheDocument();
    expect(transport.playbooks[0].title).toBe('Execute Very Safely');

    await user.click(screen.getByRole('button', { name: /^Delete$/i }));
    await user.click(screen.getByRole('button', { name: /Confirm delete/i }));
    expect(await screen.findByText(/No playbooks yet/i)).toBeInTheDocument();
    expect(transport.playbooks).toHaveLength(0);
  });

  it('shows the Upstream Handoffs panel above the Task description', async () => {
    const user = userEvent.setup();
    const now = '2026-11-29T12:00:00.000Z';
    const downstream: Task = {
      id: 't-down',
      projectId: 'proj-default',
      parentTaskId: null,
      title: 'Polish downstream lantern',
      description: 'Downstream description text',
      status: 'ready',
      priority: 1,
      tags: [],
      requiredCapabilities: [],
      preferredCapabilities: [],
      routingMode: 'strict',
      budgetUsd: null,
      usageTotals: createEmptyUsageRollup(),
      unroutableNotifiedAt: null,
      blockedBy: ['t-up'],
      scheduledAt: null,
      requireReview: false,
      assigneeId: null,
      leaseDurationSeconds: 900,
      leaseExpiresAt: null,
      retryCount: 0,
      maxRetries: 3,
      result: null,
      failureReason: null,
      reviewChecklist: [],
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const transport = new FakeWorkshopTransport({ tasks: [downstream] });
    transport.incomingHandoffsByTask.set('t-down', [
      {
        id: 'handoff-1',
        projectId: 'proj-default',
        fromTaskId: 't-up',
        toTaskIds: [],
        fromArtisan: 'smith-1',
        summary: 'Frame is forged and tempered.',
        decisions: ['Use the amber glass'],
        caveats: ['Glass is fragile until cooled'],
        nextSteps: ['Polish the frame'],
        artifacts: [
          {
            id: 'artifact-1',
            kind: 'url',
            label: 'Forge notes',
            uri: 'https://example.com/forge-notes',
          },
        ],
        createdAt: now,
      },
    ]);
    render(<App transport={transport} />);

    await user.click(await screen.findByText('Polish downstream lantern'));
    const panel = await screen.findByText(/Upstream Handoffs \(1\)/i);
    expect(panel).toBeInTheDocument();
    expect(screen.getByText(/From @smith-1/i)).toBeInTheDocument();
    expect(screen.getByText('Frame is forged and tempered.')).toBeInTheDocument();
    expect(screen.getByText('Use the amber glass')).toBeInTheDocument();
    expect(screen.getByText('Glass is fragile until cooled')).toBeInTheDocument();
    expect(screen.getByText('Polish the frame')).toBeInTheDocument();
    expect(screen.getByText('Forge notes')).toBeInTheDocument();
    // Panel precedes the description in document order.
    const description = screen.getByText('Downstream description text');
    expect(
      panel.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('saves Project Settings review policy through PATCH updateProject', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

    await user.click(await screen.findByRole('button', { name: /Project Settings/i }));
    await user.click(screen.getByLabelText(/Default require review for all tasks/i));
    await user.selectOptions(screen.getByLabelText(/Auto-approve up to priority/i), '1');
    await user.type(screen.getByLabelText(/Auto-approve tags/i), 'docs, chore');
    await user.type(screen.getByLabelText(/Always require review tags/i), 'security');
    await user.click(screen.getByLabelText(/Require all checklist items before approval/i));
    await user.click(screen.getByRole('button', { name: /Save Settings/i }));

    expect(transport.lastUpdateProject?.input.reviewPolicy).toEqual({
      defaultRequireReview: true,
      autoApproveMaxPriority: 1,
      autoApproveTags: ['docs', 'chore'],
      requireReviewTags: ['security'],
      requireAllChecklistItems: true,
    });
    expect(transport.projects[0].reviewPolicy.requireAllChecklistItems).toBe(true);
  });
});

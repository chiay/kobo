import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import type {
  Artisan,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  Task,
  TaskDetail,
  UpdateTaskInput,
  WorkshopEventEnvelope,
} from '@kobo/shared';
import { computeSubtaskRollup, resolveSpriteConfig } from '@kobo/shared';
import { App } from '../App';
import type { WorkshopTransport } from '../api/transport';
import { projectWorkshopScene } from '../workshop/sceneProjection';
import { buildLifecycleErrandWaypoints, isObstacleTile } from '../workshop/choreography';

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
      createdAt: now,
      updatedAt: now,
    };
    this.projects.push(project);
    return project;
  }

  async listTasks(query?: {
    projectId?: string;
    status?: string;
    search?: string;
  }): Promise<Task[]> {
    return this.tasks.filter((t) => {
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
    return {
      ...task,
      blockedByStatuses: [],
      subtasks,
      subtaskRollup: computeSubtaskRollup(subtasks.map((s) => s.status)),
      activities: [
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
      ],
    };
  }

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
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.unshift(task);
    return task;
  }

  async updateTask(taskId: string, input: UpdateTaskInput): Promise<Task> {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) throw new Error('Not found');
    this.tasks[idx] = {
      ...this.tasks[idx],
      ...input,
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
      spriteConfig: input.spriteConfig ?? {
        archetype: 'blacksmith',
        primaryColor: '#c2410c',
        accentColor: '#fbbf24',
      },
      presenceStatus: 'idle',
      currentTaskId: null,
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

  async resolveReview(
    taskId: string,
    input: { decision: 'approve' | 'request_changes'; message?: string; foremanId?: string },
  ): Promise<Task> {
    const t = this.tasks.find((item) => item.id === taskId);
    if (!t) throw new Error('Not found');
    t.status = input.decision === 'approve' ? 'completed' : 'in_progress';
    return { ...t };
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
  afterEach(async () => {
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
    await user.type(screen.getByLabelText(/Capabilities/i), 'frontend, threejs');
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
    expect(await screen.findByText(/Awaiting Foreman Review/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Review feedback/i), 'Looks crisp!');
    await user.click(screen.getByRole('button', { name: /Approve & Complete/i }));

    expect(screen.queryByText(/Awaiting Foreman Review/i)).not.toBeInTheDocument();
  });

  it('updates the Kanban Board live when Workshop Event Stream envelopes arrive', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    render(<App transport={transport} />);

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
        spriteConfig: { archetype: 'blacksmith', primaryColor: '#c2410c', accentColor: '#fbbf24' },
        presenceStatus: 'working',
        currentTaskId: 't-1',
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
        spriteConfig: { archetype: 'scribe', primaryColor: '#1d4ed8', accentColor: '#93c5fd' },
        presenceStatus: 'idle',
        currentTaskId: null,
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

  it('deterministically seeds omitted Artisan appearance traits from @handle and supports layered customization with live 48×48 portrait preview', async () => {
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
      createdAt: now,
      updatedAt: now,
    });

    const artisans: Artisan[] = [
      {
        id: 'a-smith',
        handle: 'smith-1',
        name: 'Smith',
        capabilities: [],
        spriteConfig: { archetype: 'blacksmith', primaryColor: '#c2410c', accentColor: '#fbbf24' },
        presenceStatus: 'working',
        currentTaskId: 't-craft-1',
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
        spriteConfig: { archetype: 'alchemist', primaryColor: '#4338ca', accentColor: '#38bdf8' },
        presenceStatus: 'working',
        currentTaskId: 't-craft-2',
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
        spriteConfig: { archetype: 'carpenter', primaryColor: '#15803d', accentColor: '#fde68a' },
        presenceStatus: 'idle',
        currentTaskId: null,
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
        spriteConfig: { archetype: 'scribe', primaryColor: '#1d4ed8', accentColor: '#93c5fd' },
        presenceStatus: 'idle',
        currentTaskId: null,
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

    // Select Artisan in Atelier roster to view 48×48 HUD card & toggle Follow Camera
    await user.click(screen.getByRole('button', { name: /Scribe Atelier/i }));
    expect(screen.getByRole('img', { name: /Scribe Atelier portrait/i })).toBeInTheDocument();
    const followBtn = screen.getByRole('button', { name: /Follow Camera/i });
    expect(followBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(followBtn);
    expect(followBtn).toHaveAttribute('aria-pressed', 'true');

    // Open shared TaskInspectorModal from Atelier Review Counter and approve review
    await user.click(screen.getByRole('button', { name: /Review Counter/i }));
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

  it('switches across Kanban/Table/Split views and resets TaskInspectorModal inputs when switching selected tasks', async () => {
    const user = userEvent.setup();
    const transport = new FakeWorkshopTransport();
    const parent = await transport.createTask({ title: 'Parent Lantern Craft' });
    await transport.createTask({ title: 'Child Brass Handle', parentTaskId: parent.id });

    render(<App transport={transport} />);
    expect(await screen.findByRole('table')).toBeInTheDocument();

    const navDock = screen.getByRole('group', { name: /Workspace view/i });
    await user.click(within(navDock).getByRole('button', { name: /Kanban/i }));
    expect(await screen.findByLabelText(/Workshop Kanban Board/i)).toBeInTheDocument();

    await user.click(screen.getByText('Parent Lantern Craft'));
    expect(await screen.findByLabelText(/^Task Title$/i)).toHaveValue('Parent Lantern Craft');

    // Click subtask inside inspector drawer to switch selectedTask IDs cleanly
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Child Brass Handle/i }));
    expect(await screen.findByLabelText(/^Task Title$/i)).toHaveValue('Child Brass Handle');

    await user.click(screen.getByRole('button', { name: /Close Task:/i }));
    await user.click(within(navDock).getByRole('button', { name: /^Table$/i }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('projects multi-stage errand phases and computes obstacle-avoiding Atelier 28×16 BFS waypoints', () => {
    const now = '2026-12-01T08:00:00.000Z';
    const alch: Artisan = {
      id: 'art-alch',
      handle: 'alch-1',
      name: 'Alchemist',
      capabilities: ['alchemy'],
      spriteConfig: { archetype: 'alchemist', primaryColor: '#4338ca', accentColor: '#38bdf8' },
      presenceStatus: 'working',
      currentTaskId: 't-1',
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
});

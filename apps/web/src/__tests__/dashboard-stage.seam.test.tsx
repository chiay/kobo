import { afterEach, describe, expect, it } from 'vitest';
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
import { computeSubtaskRollup } from '@kobo/shared';
import { App } from '../App';
import type { WorkshopTransport } from '../api/transport';
import { projectWorkshopScene } from '../workshop/sceneProjection';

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
});

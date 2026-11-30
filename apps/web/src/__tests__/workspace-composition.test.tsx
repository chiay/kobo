import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '../i18n';
import { computeSubtaskRollup, type TaskDetail } from '@kobo/shared';
import { projectWorkshopScene } from '../workshop/sceneProjection';
import { TaskInspectorModal } from '../workspace/TaskInspectorModal';
import {
  WorkshopContext,
  type WorkshopContextValue,
  type WorkspaceView,
} from '../workspace/WorkshopContext';
import { WorkspaceHeader } from '../workspace/WorkspaceHeader';
import { ActiveWorkspaceView } from '../workspace/WorkspaceViews';

function makeContextValue(overrides?: {
  viewMode?: WorkspaceView;
  selectedTask?: TaskDetail | null;
  openTask?: (id: string) => Promise<void>;
}): WorkshopContextValue {
  const now = '2026-11-30T12:00:00.000Z';
  const task: TaskDetail = {
    id: 'task-parent',
    projectId: 'proj-1',
    parentTaskId: null,
    title: 'Parent Lantern Craft',
    description: 'Parent description',
    status: 'ready',
    priority: 2,
    tags: [],
    requiredCapabilities: [],
    blockedBy: [],
    blockedByStatuses: [],
    scheduledAt: null,
    requireReview: false,
    assigneeId: null,
    leaseDurationSeconds: 900,
    leaseExpiresAt: null,
    retryCount: 0,
    maxRetries: 3,
    result: null,
    failureReason: null,
    createdAt: now,
    updatedAt: now,
    subtasks: [],
    subtaskRollup: computeSubtaskRollup([]),
    activities: [],
  };

  return {
    state: {
      projects: [
        {
          id: 'proj-1',
          slug: 'injected',
          name: 'Injected Workshop',
          description: '',
          webhooks: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
      activeProjectId: 'proj-1',
      activeProject: {
        id: 'proj-1',
        slug: 'injected',
        name: 'Injected Workshop',
        description: '',
        webhooks: [],
        createdAt: now,
        updatedAt: now,
      },
      tasks: [task],
      filteredTasks: [task],
      artisans: [],
      viewMode: overrides?.viewMode ?? 'kanban',
      streamStatus: 'connected',
      sceneProjection: projectWorkshopScene({ tasks: [task], artisans: [] }),
      statusFilter: '',
      searchText: '',
      errorMessage: null,
      selectedTask: overrides?.selectedTask ?? null,
      activeModal: null,
    },
    actions: {
      selectProject: vi.fn(async () => {}),
      setViewMode: vi.fn(),
      setStatusFilter: vi.fn(),
      setSearchText: vi.fn(),
      dismissError: vi.fn(),
      openModal: vi.fn(),
      closeModal: vi.fn(),
      selectStation: vi.fn(),
      selectArtisanFromStage: vi.fn(),
      createProject: vi.fn(async () => true),
      createTask: vi.fn(async () => true),
      openTask: overrides?.openTask ?? vi.fn(async () => {}),
      closeTask: vi.fn(),
      updateTask: vi.fn(async () => {}),
      addSubtask: vi.fn(async () => true),
      assignTask: vi.fn(async () => {}),
      cancelTask: vi.fn(async () => {}),
      requeueTask: vi.fn(async () => {}),
      resolveReview: vi.fn(async () => {}),
      addWebhook: vi.fn(async () => {}),
      deleteWebhook: vi.fn(async () => {}),
      registerArtisan: vi.fn(async () => {}),
      rotateArtisanKey: vi.fn(async () => null),
      revokeArtisanKey: vi.fn(async () => {}),
    },
    meta: {
      capabilities: {
        canAssignTask: true,
        canCancelTask: true,
        canRequeueTask: true,
        canResolveReview: true,
      },
    },
  };
}

describe('Workspace Composition & Dependency Injection', () => {
  it('renders compound WorkspaceHeader and ActiveWorkspaceView with an injected WorkshopContext provider', async () => {
    const user = userEvent.setup();
    const ctx = makeContextValue({ viewMode: 'kanban' });

    render(
      <WorkshopContext value={ctx}>
        <WorkspaceHeader.Root>
          <WorkspaceHeader.TopBar>
            <WorkspaceHeader.Brand />
            <WorkspaceHeader.PrimaryActions />
          </WorkspaceHeader.TopBar>
          <WorkspaceHeader.Controls>
            <WorkspaceHeader.ViewSwitcher />
          </WorkspaceHeader.Controls>
        </WorkspaceHeader.Root>
        <ActiveWorkspaceView />
      </WorkshopContext>,
    );

    expect(screen.getByText('Injected Workshop')).toBeInTheDocument();
    expect(screen.getByLabelText(/Workshop Kanban Board/i)).toBeInTheDocument();
    expect(screen.getByText('Parent Lantern Craft')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /New Task/i }));
    expect(ctx.actions.openModal).toHaveBeenCalledWith('createTask');

    await user.click(screen.getByRole('button', { name: /Table/i }));
    expect(ctx.actions.setViewMode).toHaveBeenCalledWith('table');
  });

  it('resets TaskInspectorModal edit inputs cleanly when switching selectedTask IDs via key composition', () => {
    const firstCtx = makeContextValue();
    const firstTask = firstCtx.state.tasks[0] as TaskDetail;
    const secondTask: TaskDetail = {
      ...firstTask,
      id: 'task-child',
      parentTaskId: firstTask.id,
      title: 'Child Brass Handle',
    };

    const { rerender } = render(
      <WorkshopContext value={makeContextValue({ selectedTask: firstTask })}>
        <TaskInspectorModal />
      </WorkshopContext>,
    );

    expect(screen.getByLabelText(/^Task Title$/i)).toHaveValue('Parent Lantern Craft');

    rerender(
      <WorkshopContext value={makeContextValue({ selectedTask: secondTask })}>
        <TaskInspectorModal />
      </WorkshopContext>,
    );

    expect(screen.getByLabelText(/^Task Title$/i)).toHaveValue('Child Brass Handle');
  });
});

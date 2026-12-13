import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectTaskGraphResponse, TaskBlueprint } from '@kobo/shared';
import i18n from '../i18n';
import { BlueprintsModal } from '../components/BlueprintsModal';
import { SchedulesModal } from '../components/SchedulesModal';
import { estimateNodeTextWidth, fitNodeText, TaskDagView } from '../components/TaskDagView';
import { WorkshopContext } from '../workspace/WorkshopContext';

/**
 * Part 3 web hardening seam: modal drafts survive language/Project
 * switches while open (M12), the DAG refetch cannot starve and keeps
 * its graph on refetch error (L6), and 24-hex slugs are rejected in
 * the Blueprint form (L1 mirror).
 */

const blueprint: TaskBlueprint = {
  id: 'bp-1',
  projectId: null,
  slug: 'release',
  name: 'Release',
  description: '',
  variables: [{ name: 'feature', description: '', required: true }],
  nodes: [
    {
      key: 'design',
      title: 'Design {{feature}}',
      description: '',
      priority: 1,
      tags: [],
      requiredCapabilities: [],
      preferredCapabilities: [],
      routingMode: 'strict',
      requireReview: false,
      budgetUsd: null,
      dependsOnKeys: [],
      reviewChecklist: [],
    },
  ],
  createParentWrapper: false,
  createdAt: '2026-12-13T00:00:00.000Z',
  updatedAt: '2026-12-13T00:00:00.000Z',
};

function contextValue(activeModal: string | null, projectId: string, actions: object) {
  return {
    state: {
      activeModal,
      activeProject: { id: projectId },
      credentialKind: null,
    },
    actions: { closeModal: vi.fn(), openTask: vi.fn(async () => {}), ...actions },
    meta: { capabilities: {} },
  } as never;
}

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('en');
});

describe('modal draft preservation (M12)', () => {
  it('keeps a Blueprint draft across language and Project switches; instantiate targets the current Project', async () => {
    const fetchBlueprints = vi.fn(async () => [blueprint]);
    const instantiateBlueprint = vi.fn(async () => ({ parentTask: null, tasks: [] }));
    const actions = { fetchBlueprints, instantiateBlueprint };
    const { container, rerender } = render(
      <WorkshopContext.Provider value={contextValue('blueprints', 'proj-1', actions)}>
        <BlueprintsModal />
      </WorkshopContext.Provider>,
    );
    await screen.findByText('Release');

    fireEvent.click(screen.getByRole('button', { name: /New Blueprint/ }));
    const nameInput = container.querySelector('#blueprint-name') as HTMLInputElement;
    const slugInput = container.querySelector('#blueprint-slug') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Drafty' } });

    // 24-hex slug mirror (L1): warned and save blocked.
    fireEvent.change(slugInput, { target: { value: 'a'.repeat(24) } });
    expect(screen.getByText(/24-character hex slug/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /Save Blueprint/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(slugInput, { target: { value: 'drafty' } });

    await act(async () => {
      await i18n.changeLanguage('ja');
    });
    expect((container.querySelector('#blueprint-name') as HTMLInputElement).value).toBe('Drafty');
    await act(async () => {
      await i18n.changeLanguage('en');
    });

    rerender(
      <WorkshopContext.Provider value={contextValue('blueprints', 'proj-2', actions)}>
        <BlueprintsModal />
      </WorkshopContext.Provider>,
    );
    expect((container.querySelector('#blueprint-name') as HTMLInputElement).value).toBe('Drafty');
    expect(screen.getByText(/Project changed while this was open/)).toBeTruthy();
    expect(fetchBlueprints).toHaveBeenCalledWith('proj-2');

    // Instantiate targets the current (switched-to) Project.
    await screen.findByText('Release');
    fireEvent.click(screen.getByRole('button', { name: /Release/ }));
    const variableInput = container.querySelector('#blueprint-var-feature') as HTMLInputElement;
    fireEvent.change(variableInput, { target: { value: 'search' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Instantiate$/ }));
    });
    expect(instantiateBlueprint).toHaveBeenCalledWith(
      'bp-1',
      expect.objectContaining({ projectId: 'proj-2' }),
    );
  });

  it('keeps a Schedule draft across language and Project switches with a warning', async () => {
    const fetchSchedules = vi.fn(async () => []);
    const fetchBlueprints = vi.fn(async () => []);
    const actions = { fetchSchedules, fetchBlueprints };
    const { container, rerender } = render(
      <WorkshopContext.Provider value={contextValue('schedules', 'proj-1', actions)}>
        <SchedulesModal />
      </WorkshopContext.Provider>,
    );
    await screen.findByText(/No schedules yet|No recurring/);

    fireEvent.click(screen.getByRole('button', { name: /New Schedule/ }));
    const nameInput = container.querySelector('#schedule-name') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Nightly draft' } });

    await act(async () => {
      await i18n.changeLanguage('ja');
    });
    expect((container.querySelector('#schedule-name') as HTMLInputElement).value).toBe(
      'Nightly draft',
    );
    await act(async () => {
      await i18n.changeLanguage('en');
    });

    rerender(
      <WorkshopContext.Provider value={contextValue('schedules', 'proj-2', actions)}>
        <SchedulesModal />
      </WorkshopContext.Provider>,
    );
    expect((container.querySelector('#schedule-name') as HTMLInputElement).value).toBe(
      'Nightly draft',
    );
    expect(screen.getByText(/Project changed while this was open/)).toBeTruthy();
    expect(fetchSchedules).toHaveBeenCalledWith('proj-2');
  });
});

describe('DAG refetch cadence and error retention (L6)', () => {
  it('filters other Projects, refetches by max-wait under bursty events, and keeps the graph on refetch error', async () => {
    vi.useFakeTimers();
    const graph: ProjectTaskGraphResponse = {
      projectId: 'proj-1',
      nodes: [
        {
          id: 'task-1',
          title: 'Alpha task',
          status: 'ready',
          priority: 1,
          assigneeId: null,
          parentTaskId: null,
          blockedBy: [],
          depth: 0,
          isCriticalPath: true,
          isBlocked: false,
        },
      ],
      edges: [],
      criticalPathTaskIds: ['task-1'],
      blockedChainCount: 0,
      nodesTotal: 1,
      truncated: false,
    };
    const fetchProjectGraph = vi.fn(async () => graph);
    let listener: ((envelope: never) => void) | null = null;
    const subscribeWorkshopEvents = vi.fn((fn: (envelope: never) => void) => {
      listener = fn;
      return () => {};
    });
    render(
      <WorkshopContext.Provider
        value={contextValue(null, 'proj-1', { fetchProjectGraph, subscribeWorkshopEvents })}
      >
        <TaskDagView projectId="proj-1" />
      </WorkshopContext.Provider>,
    );
    await act(async () => {});
    expect(screen.getAllByText('Alpha task').length).toBeGreaterThan(0);
    expect(fetchProjectGraph).toHaveBeenCalledTimes(1);
    const emit = (projectId: string) =>
      act(() => {
        listener?.({ type: 'task.updated', projectId } as never);
      });

    // Other Projects' events never refetch this graph.
    emit('proj-other');
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(fetchProjectGraph).toHaveBeenCalledTimes(1);

    // Events closer than the 400ms debounce still refetch by the
    // 2s max-wait instead of starving.
    for (let i = 0; i < 8; i += 1) {
      emit('proj-1');
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
    }
    expect(fetchProjectGraph.mock.calls.length).toBeGreaterThanOrEqual(2);

    // A failed refetch keeps the rendered graph behind a notice.
    fetchProjectGraph.mockRejectedValueOnce(new Error('boom'));
    const callsBefore = fetchProjectGraph.mock.calls.length;
    emit('proj-1');
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await act(async () => {});
    expect(fetchProjectGraph.mock.calls.length).toBe(callsBefore + 1);
    expect(screen.getAllByText('Alpha task').length).toBeGreaterThan(0);
    expect(screen.getByText(/Could not refresh the graph/)).toBeTruthy();
  });
});

describe('DAG node text fit', () => {
  it('ellipsizes wide-glyph text to the node text width in every locale shape', () => {
    const samples: Array<[string, number, boolean]> = [
      ['Write launch announcement for the payments rollout', 13, true],
      ['pending · Medium · Critical path · Blocked', 11, false],
      ['awaiting review · Medium · Critical path · Blocked', 11, false],
      ['クリティカルパス · ブロック中 · とても長い担当者ハンドル名前です', 10, false],
      ['关键路径 · 已阻塞 · 一个非常长的负责人句柄名称在这里', 10, false],
      ['WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW', 13, true],
    ];
    for (const [text, fontSize, semibold] of samples) {
      const fitted = fitNodeText(text, fontSize, semibold);
      expect(estimateNodeTextWidth(fitted, fontSize, semibold)).toBeLessThanOrEqual(200);
      if (estimateNodeTextWidth(text, fontSize, semibold) > 200) {
        expect(fitted.endsWith('…')).toBe(true);
      }
    }
    // Short text passes through untouched.
    expect(fitNodeText('QA payments launch', 13, true)).toBe('QA payments launch');
  });

  it('splits critical/blocked meta across two lines instead of overflowing one', async () => {
    const graph: ProjectTaskGraphResponse = {
      projectId: 'proj-1',
      nodes: [
        {
          id: 'task-1',
          title: 'Write launch announcement for the payments rollout',
          status: 'pending',
          priority: 1,
          assigneeId: 'a-very-long-artisan-handle-name',
          parentTaskId: null,
          blockedBy: ['task-0'],
          depth: 0,
          isCriticalPath: true,
          isBlocked: true,
        },
      ],
      edges: [],
      criticalPathTaskIds: ['task-1'],
      blockedChainCount: 1,
      nodesTotal: 1,
      truncated: false,
    };
    const actions = {
      fetchProjectGraph: vi.fn(async () => graph),
      subscribeWorkshopEvents: vi.fn(() => () => {}),
    };
    const { container } = render(
      <WorkshopContext.Provider value={contextValue(null, 'proj-1', actions)}>
        <TaskDagView projectId="proj-1" />
      </WorkshopContext.Provider>,
    );
    await screen.findByText('pending · Medium');
    const lines = Array.from(container.querySelectorAll('text')).map((el) => el.textContent);
    // The old single overflowing line is gone; flags + assignee sit
    // on their own fitted line, title ellipsized.
    expect(lines).not.toContain('pending · Medium · Critical path · Blocked');
    expect(lines[0]?.endsWith('…')).toBe(true);
    expect(lines[2]).toContain('Critical path · Blocked');
    for (const [index, line] of lines.entries()) {
      const fontSize = index === 0 ? 13 : index === 1 ? 11 : 10;
      expect(estimateNodeTextWidth(line ?? '', fontSize, index === 0)).toBeLessThanOrEqual(200);
    }
    // Full untruncated text remains available via the tooltip.
    expect(container.querySelector('title')?.textContent).toContain(
      'Write launch announcement for the payments rollout',
    );
    expect(container.querySelector('title')?.textContent).toContain(
      'a-very-long-artisan-handle-name',
    );
    // Clip backstop present so no glyph can paint past the node edge.
    expect(container.querySelector('clipPath')).toBeTruthy();
  });
});

describe('modal viewport containment', () => {
  it('pins the title header and scrolls only the body', async () => {
    const actions = {
      fetchBlueprints: vi.fn(async () => [blueprint]),
      instantiateBlueprint: vi.fn(async () => ({ parentTask: null, tasks: [] })),
    };
    const { container } = render(
      <WorkshopContext.Provider value={contextValue('blueprints', 'proj-1', actions)}>
        <BlueprintsModal />
      </WorkshopContext.Provider>,
    );
    await screen.findByText('Release');
    const dialog = container.querySelector('dialog');
    expect(dialog).toBeTruthy();
    // Dialog is a viewport-capped flex column when open; without the
    // flex column the body cannot shrink and tall content clips.
    expect(dialog?.className).toContain('open:flex');
    expect(dialog?.className).toContain('flex-col');
    expect(dialog?.className).toContain('max-h-[calc(100dvh-2rem)]');
    expect(dialog?.className).toContain('overflow-hidden');
    const header = dialog?.querySelector('header');
    expect(header?.className).toContain('shrink-0');
    expect(header?.textContent).toContain('Task Blueprints');
    const body = dialog?.querySelector('[data-modal-scroll-body="true"]');
    expect(body?.className).toContain('min-h-0');
    expect(body?.className).toContain('flex-1');
    expect(body?.className).toContain('overflow-y-auto');
    // Title lives in the pinned header, not the scrolling body.
    expect(body?.querySelector('h1')).toBeNull();
  });
});

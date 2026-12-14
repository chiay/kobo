import { useMemo, useState, type FormEvent } from 'react';
import { TaskRoutingBadges } from './TaskRoutingBadges';
import { useTranslation } from 'react-i18next';
import { isArchivableTaskStatus, type Task, type TaskStatus } from '@kobo/shared';
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Plus,
} from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { matchesTaskFilter } from '../workspace/WorkshopContext';
import { STATUS_BADGE_STYLES } from './TaskTable';

interface TaskTreeNode {
  task: Task;
  children: TaskTreeNode[];
  rollup: { completed: number; total: number };
}

interface FilteredTreeNode {
  node: TaskTreeNode;
  matchesSelf: boolean;
  hasMatchingDescendant: boolean;
  children: FilteredTreeNode[];
}

const MAX_VISUAL_DEPTH = 8;
const EMPTY_STRING_SET = new Set<string>();

interface InlineSubtaskFormProps {
  task: Task;
  onAddSubtask: (parentTaskId: string, projectId: string, title: string) => Promise<boolean>;
  onSubmitted: (taskId: string) => void;
  onCancel: () => void;
}

function InlineSubtaskForm({ task, onAddSubtask, onSubmitted, onCancel }: InlineSubtaskFormProps) {
  const { t } = useTranslation();
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = subtaskTitle.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAddSubtask(task.id, task.projectId, trimmed);
      if (ok) {
        setSubtaskTitle('');
        onSubmitted(task.id);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-stone-800 pt-2.5"
    >
      <input
        type="text"
        required
        autoFocus
        value={subtaskTitle}
        onChange={(e) => setSubtaskTitle(e.target.value)}
        placeholder={t('taskTree.subtaskPlaceholder')}
        aria-label={t('taskTree.subtaskInputAria', { title: task.title })}
        className="min-w-48 flex-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-xs text-stone-100 placeholder:text-stone-500 focus-visible:outline-2 focus-visible:outline-amber-400"
      />
      <button
        type="submit"
        disabled={submitting || !subtaskTitle.trim()}
        className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-semibold text-stone-950 hover:bg-amber-500 disabled:opacity-50"
      >
        {t('taskTree.submitSubtask')}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="rounded-lg border border-stone-700 px-2.5 py-1 text-xs text-stone-300 hover:bg-stone-800"
      >
        {t('common.cancel')}
      </button>
    </form>
  );
}

function findCycleBreakIds(tasks: Task[], byId: Map<string, Task>): Set<string> {
  const breakIds = new Set<string>();
  const state = new Map<string, 1 | 2>();

  for (const task of tasks) {
    if (state.get(task.id) === 2) continue;
    const path: string[] = [];
    const indexById = new Map<string, number>();
    let cursor: string | null = task.id;

    while (cursor && byId.has(cursor)) {
      const visitedState = state.get(cursor);
      if (visitedState === 2) break;
      if (visitedState === 1) {
        const cycleStart = indexById.get(cursor) ?? 0;
        let minId = path[cycleStart];
        for (let i = cycleStart + 1; i < path.length; i++) {
          if (path[i] < minId) minId = path[i];
        }
        breakIds.add(minId);
        break;
      }
      state.set(cursor, 1);
      indexById.set(cursor, path.length);
      path.push(cursor);
      const nextParent: string | null = byId.get(cursor)?.parentTaskId ?? null;
      cursor = nextParent && nextParent !== cursor ? nextParent : null;
    }

    for (const id of path) {
      state.set(id, 2);
    }
  }

  return breakIds;
}

function buildTaskForest(tasks: Task[]): TaskTreeNode[] {
  const byId = new Map<string, Task>(tasks.map((t) => [t.id, t]));
  const cycleBreakIds = findCycleBreakIds(tasks, byId);
  const childrenMap = new Map<string, Task[]>();
  const rootTasks: Task[] = [];

  for (const task of tasks) {
    const parentId = task.parentTaskId;
    const hasInScopeParent = Boolean(parentId && parentId !== task.id && byId.has(parentId));

    if (hasInScopeParent && parentId && !cycleBreakIds.has(task.id)) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(task);
      childrenMap.set(parentId, list);
    } else {
      rootTasks.push(task);
    }
  }

  const trail = new Set<string>();
  const buildNode = (task: Task): TaskTreeNode => {
    trail.add(task.id);
    const rawChildren = childrenMap.get(task.id) ?? [];
    const children: TaskTreeNode[] = [];
    let completed = 0;
    let total = 0;

    for (const child of rawChildren) {
      if (trail.has(child.id)) continue;
      const childNode = buildNode(child);
      children.push(childNode);
      total += 1 + childNode.rollup.total;
      completed += (child.status === 'completed' ? 1 : 0) + childNode.rollup.completed;
    }

    trail.delete(task.id);
    return { task, children, rollup: { completed, total } };
  };

  return rootTasks.map((root) => buildNode(root));
}

function filterTaskForest(
  forest: TaskTreeNode[],
  normalizedQuery: string,
  statusFilter: TaskStatus | '',
): {
  filteredNodes: FilteredTreeNode[];
  expandableIds: string[];
  autoExpandAncestorIds: Set<string>;
} {
  const hasFilter = Boolean(normalizedQuery || statusFilter);
  const expandableIds: string[] = [];
  const autoExpandAncestorIds = new Set<string>();

  const visit = (node: TaskTreeNode): FilteredTreeNode | null => {
    const matchesSelf = hasFilter
      ? matchesTaskFilter(node.task, normalizedQuery, statusFilter)
      : true;
    const filteredChildren: FilteredTreeNode[] = [];
    for (const child of node.children) {
      const filtered = visit(child);
      if (filtered !== null) {
        filteredChildren.push(filtered);
      }
    }
    const hasMatchingDescendant = filteredChildren.length > 0;

    if (hasFilter && !matchesSelf && !hasMatchingDescendant) {
      return null;
    }

    if (filteredChildren.length > 0) {
      expandableIds.push(node.task.id);
      if (hasFilter) {
        autoExpandAncestorIds.add(node.task.id);
      }
    }

    return {
      node,
      matchesSelf,
      hasMatchingDescendant,
      children: filteredChildren,
    };
  };

  const filteredNodes: FilteredTreeNode[] = [];
  for (const root of forest) {
    const filtered = visit(root);
    if (filtered !== null) {
      filteredNodes.push(filtered);
    }
  }

  return { filteredNodes, expandableIds, autoExpandAncestorIds };
}

interface TaskTreeProps {
  tasks: Task[];
  searchText: string;
  statusFilter: TaskStatus | '';
  canArchive: boolean;
  canUnarchive: boolean;
  onSelectTask: (taskId: string) => void;
  onAddSubtask: (parentTaskId: string, projectId: string, title: string) => Promise<boolean>;
  onArchiveTask: (taskId: string) => Promise<unknown>;
  onUnarchiveTask: (taskId: string) => Promise<unknown>;
}

export function TaskTree({
  tasks,
  searchText,
  statusFilter,
  canArchive,
  canUnarchive,
  onSelectTask,
  onAddSubtask,
  onArchiveTask,
  onUnarchiveTask,
}: TaskTreeProps) {
  const { t } = useTranslation();
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [prevFilterExpand, setPrevFilterExpand] = useState<{
    active: boolean;
    ids: Set<string>;
  }>({ active: false, ids: EMPTY_STRING_SET });
  const [addingSubtaskForId, setAddingSubtaskForId] = useState<string | null>(null);
  const [busyTaskAction, setBusyTaskAction] = useState<{
    taskId: string;
    kind: 'archive' | 'unarchive';
  } | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const normalizedQuery = searchText.trim().toLowerCase();
  const hasActiveFilter = Boolean(normalizedQuery || statusFilter);

  const forest = useMemo(() => buildTaskForest(tasks), [tasks]);
  const { filteredNodes, expandableIds, autoExpandAncestorIds } = useMemo(
    () => filterTaskForest(forest, normalizedQuery, statusFilter),
    [forest, normalizedQuery, statusFilter],
  );

  // Auto-expand ancestor paths when search text or status filter matches descendants.
  if (
    prevFilterExpand.active !== hasActiveFilter ||
    (hasActiveFilter && prevFilterExpand.ids !== autoExpandAncestorIds)
  ) {
    setPrevFilterExpand({ active: hasActiveFilter, ids: autoExpandAncestorIds });
    if (hasActiveFilter && autoExpandAncestorIds.size > 0 && collapsedIds.size > 0) {
      let changed = false;
      const next = new Set(collapsedIds);
      for (const id of autoExpandAncestorIds) {
        if (next.delete(id)) changed = true;
      }
      if (changed) {
        setCollapsedIds(next);
      }
    }
  }

  const toggleNode = (taskId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const expandAll = () => setCollapsedIds(new Set());
  const collapseAll = () => setCollapsedIds(new Set(expandableIds));

  const openInlineSubtask = (taskId: string) => {
    setAddingSubtaskForId(taskId);
    setRowErrors((prev) => {
      if (!(taskId in prev)) return prev;
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
  };

  const handleSubtaskSubmitted = (taskId: string) => {
    setAddingSubtaskForId(null);
    setCollapsedIds((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
  };

  const handleArchiveRow = async (taskId: string) => {
    setBusyTaskAction({ taskId, kind: 'archive' });
    setRowErrors((prev) => {
      if (!(taskId in prev)) return prev;
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    try {
      await onArchiveTask(taskId);
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [taskId]: getWorkshopErrorMessage(err, t('errors.archiveTask')),
      }));
    } finally {
      setBusyTaskAction(null);
    }
  };

  const handleUnarchiveRow = async (taskId: string) => {
    setBusyTaskAction({ taskId, kind: 'unarchive' });
    setRowErrors((prev) => {
      if (!(taskId in prev)) return prev;
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    try {
      await onUnarchiveTask(taskId);
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [taskId]: getWorkshopErrorMessage(err, t('errors.unarchiveTask')),
      }));
    } finally {
      setBusyTaskAction(null);
    }
  };

  const renderBranch = (item: FilteredTreeNode, depth: number) => {
    const { node, matchesSelf, children } = item;
    const { task, rollup } = node;
    const isArchived = Boolean(task.archivedAt);
    const hasChildren = children.length > 0;
    const isExpanded = hasChildren && !collapsedIds.has(task.id);
    const isMutedAncestor = hasActiveFilter && !matchesSelf;
    const rowError = rowErrors[task.id];
    const isRowBusy = busyTaskAction?.taskId === task.id;
    const rollupPercent =
      rollup.total > 0 ? Math.round((rollup.completed / rollup.total) * 100) : 0;

    return (
      <li
        key={task.id}
        className="space-y-2 [content-visibility:auto] [contain-intrinsic-size:auto_52px]"
      >
        <div
          data-muted-ancestor={isMutedAncestor ? 'true' : undefined}
          style={{ marginLeft: `${Math.min(depth, MAX_VISUAL_DEPTH) * 1.5}rem` }}
          className={`rounded-xl border px-3 py-2.5 transition ${
            isMutedAncestor
              ? 'border-stone-800/70 bg-stone-950/40 opacity-60'
              : 'border-stone-800 bg-stone-900/70 hover:border-stone-700'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {hasChildren ? (
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-label={
                    isExpanded
                      ? t('taskTree.collapseNodeAria', { title: task.title })
                      : t('taskTree.expandNodeAria', { title: task.title })
                  }
                  onClick={() => toggleNode(task.id)}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-stone-700 bg-stone-950 text-stone-300 hover:border-amber-500/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span className="inline-block h-6 w-6 shrink-0" aria-hidden="true" />
              )}

              <button
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="min-w-0 truncate text-left text-sm font-medium text-stone-100 hover:text-amber-300 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                {task.title}
              </button>

              <span
                className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE_STYLES[task.status]}`}
              >
                {t(`status.${task.status}`)}
              </span>

              <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">
                {t(`priority.${task.priority}`)}
              </span>

              {task.assigneeId && (
                <span className="shrink-0 rounded bg-sky-950/70 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                  @{task.assigneeId}
                </span>
              )}

              <TaskRoutingBadges task={task} />
              {isArchived && (
                <span className="shrink-0 rounded border border-amber-700/60 bg-amber-950/40 px-1.5 py-0.5 text-[11px] text-amber-200">
                  {t('taskDetail.archivedBadge')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {rollup.total > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[11px] text-stone-300">
                    {t('taskTree.rollupProgress', {
                      completed: rollup.completed,
                      total: rollup.total,
                    })}
                  </span>
                  <div
                    role="progressbar"
                    aria-valuenow={rollup.completed}
                    aria-valuemin={0}
                    aria-valuemax={rollup.total}
                    aria-label={t('taskTree.rollupAria', {
                      completed: rollup.completed,
                      total: rollup.total,
                    })}
                    className="h-1.5 w-16 overflow-hidden rounded-full bg-stone-800"
                  >
                    <div
                      className="h-full rounded-full bg-teal-500 transition-all"
                      style={{ width: `${rollupPercent}%` }}
                    />
                  </div>
                </div>
              )}

              {!isArchived && (
                <button
                  type="button"
                  onClick={() => openInlineSubtask(task.id)}
                  aria-label={t('taskTree.addSubtaskAria', { title: task.title })}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-950 px-2 py-1 text-xs text-stone-200 hover:border-amber-500/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>{t('taskTree.addSubtaskBtn')}</span>
                </button>
              )}

              {!isArchived && canArchive && isArchivableTaskStatus(task.status) && (
                <button
                  type="button"
                  disabled={isRowBusy}
                  onClick={() => void handleArchiveRow(task.id)}
                  aria-label={t('taskTree.archiveRowAria', { title: task.title })}
                  className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-950 px-2 py-1 text-xs text-stone-200 hover:border-amber-500/60 hover:text-amber-200 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  <Archive className="h-3 w-3" aria-hidden="true" />
                  <span>{t('taskDetail.archiveBtn')}</span>
                </button>
              )}

              {isArchived && canUnarchive && (
                <button
                  type="button"
                  disabled={isRowBusy}
                  onClick={() => void handleUnarchiveRow(task.id)}
                  aria-label={t('taskTree.unarchiveRowAria', { title: task.title })}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-700/70 bg-amber-950/40 px-2 py-1 text-xs text-amber-200 hover:bg-amber-900/50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  <ArchiveRestore className="h-3 w-3" aria-hidden="true" />
                  <span>{t('taskDetail.unarchiveBtn')}</span>
                </button>
              )}
            </div>
          </div>

          {!isArchived && addingSubtaskForId === task.id && (
            <InlineSubtaskForm
              key={task.id}
              task={task}
              onAddSubtask={onAddSubtask}
              onSubmitted={handleSubtaskSubmitted}
              onCancel={() => setAddingSubtaskForId(null)}
            />
          )}

          {rowError && (
            <div
              role="alert"
              className="mt-2 rounded-lg border border-rose-700/70 bg-rose-950/60 px-3 py-1.5 text-xs text-rose-200"
            >
              {rowError}
            </div>
          )}
        </div>

        {isExpanded && (
          <ul className="space-y-2">{children.map((child) => renderBranch(child, depth + 1))}</ul>
        )}
      </li>
    );
  };

  return (
    <section aria-label={t('taskTree.ariaLabel')} className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={expandableIds.length === 0}
          onClick={expandAll}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200 hover:border-amber-500/60 hover:text-amber-200 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('taskTree.expandAll')}</span>
        </button>
        <button
          type="button"
          disabled={expandableIds.length === 0}
          onClick={collapseAll}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-200 hover:border-amber-500/60 hover:text-amber-200 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('taskTree.collapseAll')}</span>
        </button>
      </div>

      {filteredNodes.length > 0 && (
        <ul className="space-y-2">{filteredNodes.map((root) => renderBranch(root, 0))}</ul>
      )}
    </section>
  );
}

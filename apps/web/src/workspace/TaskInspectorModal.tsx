import { createContext, use, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isArchivableTaskStatus,
  isTerminalTaskStatus,
  TASK_PRIORITIES,
  type RoutingMode,
  type TaskDetail,
  type TaskPriority,
} from '@kobo/shared';
import { Archive, ArrowRightLeft } from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { DeliverableCard } from '../components/DeliverableCard';
import { MarkdownDescription } from '../components/MarkdownDescription';
import { WideModalDialog } from '../components/ModalDialog';
import {
  TaskActivitySection,
  TaskOutcomeCallouts,
  TaskSubtasksSection,
} from './TaskInspectorSections';
import { ReviewDeliverablesTab } from './ReviewDeliverablesTab';
import { useWorkshop, type InspectorTab } from './WorkshopContext';

const TaskInspectorContext = createContext<TaskDetail | null>(null);

function useInspectedTask(): TaskDetail {
  const task = use(TaskInspectorContext);
  if (!task) throw new Error('TaskInspector subcomponent must be used within TaskInspectorModal');
  return task;
}

function TaskInspectorArchivedBanner() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const task = useInspectedTask();
  if (!task.archivedAt) return null;

  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg border border-amber-700/60 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-100"
    >
      <Archive className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      <div className="space-y-0.5">
        <p className="font-semibold text-amber-200">{t('taskDetail.archivedBannerTitle')}</p>
        <p className="text-amber-100/80">
          {t('taskDetail.archivedBannerAtPrefix')}{' '}
          <time dateTime={task.archivedAt}>{new Date(task.archivedAt).toLocaleString(locale)}</time>
          {t('taskDetail.archivedBannerAtSuffix')}
        </p>
      </div>
    </div>
  );
}

function HandoffList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">{title}</h4>
      <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-xs text-stone-200">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Upstream Handoffs banner above the Task description: structured
 * notes left by Artisans on blocker Tasks (or addressed to this Task).
 */
function TaskInspectorHandoffsPanel() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const task = useInspectedTask();
  const handoffs = task.incomingHandoffs ?? [];
  const total = task.incomingHandoffsTotal ?? handoffs.length;
  if (handoffs.length === 0) return null;

  return (
    <details open className="rounded-lg border border-violet-700/60 bg-violet-950/30 px-3.5 py-2.5">
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-violet-100">
        <ArrowRightLeft className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        {t('handoffs.upstreamTitle', { count: total })}
      </summary>
      {task.incomingHandoffsHasMore ? (
        <p className="mt-2 text-[11px] text-violet-200">
          {t('handoffs.truncated', { shown: handoffs.length, total })}
        </p>
      ) : null}
      <div className="mt-3 space-y-3">
        {handoffs.map((handoff) => (
          <article
            key={handoff.id}
            className="space-y-2 rounded-lg border border-violet-800/50 bg-stone-950/60 p-3"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
              <span className="font-semibold text-violet-200">
                {t('handoffs.fromArtisan', { handle: handoff.fromArtisan })}
              </span>
              <time dateTime={handoff.createdAt}>
                {new Date(handoff.createdAt).toLocaleString(locale)}
              </time>
            </div>
            <div>
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                {t('handoffs.summary')}
              </h4>
              <p className="mt-0.5 whitespace-pre-wrap text-xs text-stone-100">{handoff.summary}</p>
            </div>
            <HandoffList title={t('handoffs.decisions')} items={handoff.decisions ?? []} />
            <HandoffList title={t('handoffs.caveats')} items={handoff.caveats ?? []} />
            <HandoffList title={t('handoffs.nextSteps')} items={handoff.nextSteps ?? []} />
            {(handoff.artifacts?.length ?? 0) > 0 ? (
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  {t('handoffs.artifacts')}
                </h4>
                <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {handoff.artifacts.map((artifact) => (
                    <DeliverableCard key={artifact.id} artifact={artifact} />
                  ))}
                </div>
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </details>
  );
}

function TaskInspectorRoutingBanner() {
  const { t } = useTranslation();
  const task = useInspectedTask();
  const {
    actions: { updateTask },
  } = useWorkshop();
  const spent = task.usageTotals?.totalCostUsd ?? 0;
  const showUnroutable = task.status === 'ready' && Boolean(task.unroutableNotifiedAt);
  const showBudget = task.budgetUsd !== null && task.budgetUsd !== undefined;
  if (!showUnroutable && !showBudget) return null;
  return (
    <div className="space-y-2">
      {showUnroutable ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-700/60 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-100"
        >
          <span>{t('task.routing.unroutableAlert')}</span>
          <button
            type="button"
            onClick={() => void updateTask(task.id, { routingMode: 'prefer_match' })}
            className="rounded bg-amber-600 px-2.5 py-1 font-semibold text-stone-950 hover:bg-amber-500"
          >
            {t('task.routing.switchToPreferMatch')}
          </button>
        </div>
      ) : null}
      {showBudget ? (
        <div className="rounded-lg border border-stone-800 bg-stone-950/70 px-3.5 py-2.5 text-xs text-stone-300">
          <div className="flex justify-between">
            <span>{t('task.budget.usage')}</span>
            <span className="font-mono">
              ${spent.toFixed(2)} / ${task.budgetUsd!.toFixed(2)}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 rounded bg-stone-800">
            <div
              className={`h-full rounded ${spent >= task.budgetUsd! ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${Math.min(100, (spent / task.budgetUsd!) * 100)}%` }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TaskInspectorStatusBar() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const task = useInspectedTask();
  const {
    state: { artisans },
    actions: { assignTask, cancelTask, requeueTask, archiveTask, unarchiveTask },
    meta: { capabilities },
  } = useWorkshop();
  const [assignTarget, setAssignTarget] = useState('');
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isArchived = Boolean(task.archivedAt);
  const canArchive =
    !isArchived && isArchivableTaskStatus(task.status) && capabilities.canArchiveTask;
  const canUnarchive = isArchived && capabilities.canUnarchiveTask;

  useEffect(() => {
    setActionError(null);
  }, [task.id, task.archivedAt, task.status]);

  const handleArchive = async () => {
    setActionError(null);
    setArchiveBusy(true);
    try {
      await archiveTask(task.id);
    } catch (err) {
      setActionError(getWorkshopErrorMessage(err, t('errors.archiveTask')));
    } finally {
      setArchiveBusy(false);
    }
  };

  const handleUnarchive = async () => {
    setActionError(null);
    setArchiveBusy(true);
    try {
      await unarchiveTask(task.id);
    } catch (err) {
      setActionError(getWorkshopErrorMessage(err, t('errors.unarchiveTask')));
    } finally {
      setArchiveBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono uppercase text-amber-300">{t(`status.${task.status}`)}</span>
          <span className="text-stone-400">
            {t('taskDetail.assignee')}{' '}
            <strong className="text-stone-200">{task.assigneeId ?? t('common.unassigned')}</strong>
          </span>
          {task.createdBy ? (
            <span className="text-stone-400">
              {t('taskDetail.createdBy')}{' '}
              <strong className="text-stone-200">{task.createdBy}</strong>
            </span>
          ) : null}
          {task.leaseExpiresAt ? (
            <span className="text-stone-400">
              {t('taskDetail.leaseUntil')}{' '}
              <time dateTime={task.leaseExpiresAt}>
                {new Date(task.leaseExpiresAt).toLocaleTimeString(locale)}
              </time>
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {task.status === 'ready' && capabilities.canAssignTask ? (
            <div className="flex items-center gap-1">
              <label htmlFor="assign-artisan-select" className="visually-hidden">
                {t('taskDetail.assignLabel')}
              </label>
              <select
                id="assign-artisan-select"
                disabled={isArchived}
                value={assignTarget}
                onChange={(e) => setAssignTarget(e.target.value)}
                className="rounded border border-stone-700 bg-stone-900 px-2 py-1 text-xs text-stone-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <option value="">{t('taskDetail.assignPlaceholder')}</option>
                <option value="foreman">{t('taskDetail.foreman')}</option>
                {artisans.map((a) => (
                  <option key={a.id} value={a.handle}>
                    @{a.handle}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!assignTarget || isArchived}
                onClick={async () => {
                  if (!assignTarget || isArchived) return;
                  await assignTask(task.id, assignTarget);
                  setAssignTarget('');
                }}
                className="rounded bg-sky-700 px-2 py-1 text-xs text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t('taskDetail.assignBtn')}
              </button>
            </div>
          ) : null}

          {(task.status === 'failed' || task.status === 'cancelled') &&
          capabilities.canRequeueTask ? (
            <button
              type="button"
              disabled={isArchived}
              onClick={() => void requeueTask(task.id)}
              className="rounded bg-emerald-700 px-2.5 py-1 text-xs text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('taskDetail.requeueBtn')}
            </button>
          ) : null}

          {task.status !== 'completed' &&
          task.status !== 'cancelled' &&
          capabilities.canCancelTask ? (
            <button
              type="button"
              disabled={isArchived}
              onClick={() => void cancelTask(task.id)}
              className="rounded border border-rose-800 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-950/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('taskDetail.cancelBtn')}
            </button>
          ) : null}

          {canArchive ? (
            <button
              type="button"
              disabled={archiveBusy}
              onClick={() => void handleArchive()}
              className="rounded border border-amber-700/70 bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/50 disabled:opacity-40"
            >
              {archiveBusy ? t('taskDetail.archivingBtn') : t('taskDetail.archiveBtn')}
            </button>
          ) : null}

          {canUnarchive ? (
            <button
              type="button"
              disabled={archiveBusy}
              onClick={() => void handleUnarchive()}
              className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-stone-950 hover:bg-amber-500 disabled:opacity-40"
            >
              {archiveBusy ? t('taskDetail.unarchivingBtn') : t('taskDetail.unarchiveBtn')}
            </button>
          ) : null}
        </div>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="rounded-lg border border-rose-800/80 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          {actionError}
        </div>
      ) : null}
    </div>
  );
}

function TaskInspectorEditForm() {
  const { t } = useTranslation();
  const task = useInspectedTask();
  const {
    state: { descriptionRenderMode },
    actions: { updateTask, setDescriptionRenderMode },
  } = useWorkshop();

  const isReadOnly = isTerminalTaskStatus(task.status) || Boolean(task.archivedAt);
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDescription, setEditDescription] = useState(task.description);
  const [editPriority, setEditPriority] = useState<TaskPriority>(task.priority);
  const [editPreferred, setEditPreferred] = useState((task.preferredCapabilities ?? []).join(', '));
  const [editRoutingMode, setEditRoutingMode] = useState<RoutingMode>(task.routingMode ?? 'strict');
  const [editBudget, setEditBudget] = useState(
    task.budgetUsd != null ? String(task.budgetUsd) : '',
  );
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!isDirty) {
      setEditTitle(task.title);
      setEditDescription(task.description);
      setEditPriority(task.priority);
      setEditPreferred((task.preferredCapabilities ?? []).join(', '));
      setEditRoutingMode(task.routingMode ?? 'strict');
      setEditBudget(task.budgetUsd != null ? String(task.budgetUsd) : '');
    }
  }, [
    task.title,
    task.description,
    task.priority,
    task.preferredCapabilities,
    task.routingMode,
    task.budgetUsd,
    isDirty,
  ]);

  const showDescriptionEditor = isEditingDescription && !isReadOnly;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    await updateTask(task.id, {
      title: editTitle.trim(),
      description: editDescription.trim(),
      priority: editPriority,
      preferredCapabilities: editPreferred
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      routingMode: editRoutingMode,
      budgetUsd: editBudget.trim() === '' ? null : Number(editBudget),
    });
    setIsDirty(false);
    setIsEditingDescription(false);
  };

  return (
    <form onSubmit={handleSave} className="space-y-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="edit-title" className="text-xs font-medium text-stone-400">
          {t('taskDetail.editTitleLabel')}
        </label>
        <input
          id="edit-title"
          name="title"
          type="text"
          required
          disabled={isReadOnly}
          value={editTitle}
          onChange={(e) => {
            setEditTitle(e.target.value);
            setIsDirty(true);
          }}
          className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 disabled:cursor-not-allowed disabled:opacity-70"
        />
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={showDescriptionEditor ? 'edit-desc' : undefined}
            className="text-xs font-medium text-stone-400"
          >
            {t('taskDetail.editDescriptionLabel')}
          </label>
          <div
            role="group"
            aria-label={t('taskDetail.descriptionModeAria')}
            className="inline-flex rounded-lg border border-stone-700 bg-stone-950 p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={!showDescriptionEditor && descriptionRenderMode === 'markdown'}
              onClick={() => {
                setDescriptionRenderMode('markdown');
                setIsEditingDescription(false);
              }}
              className={`rounded-md px-2 py-1 font-medium transition ${
                !showDescriptionEditor && descriptionRenderMode === 'markdown'
                  ? 'bg-amber-600 text-stone-950'
                  : 'text-stone-300 hover:text-stone-100'
              }`}
            >
              {t('taskDetail.markdownMode')}
            </button>
            <button
              type="button"
              aria-pressed={!showDescriptionEditor && descriptionRenderMode === 'plain'}
              onClick={() => {
                setDescriptionRenderMode('plain');
                setIsEditingDescription(false);
              }}
              className={`rounded-md px-2 py-1 font-medium transition ${
                !showDescriptionEditor && descriptionRenderMode === 'plain'
                  ? 'bg-amber-600 text-stone-950'
                  : 'text-stone-300 hover:text-stone-100'
              }`}
            >
              {t('taskDetail.plainMode')}
            </button>
            {!isReadOnly ? (
              <button
                type="button"
                aria-pressed={showDescriptionEditor}
                onClick={() => setIsEditingDescription(true)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  showDescriptionEditor
                    ? 'bg-amber-600 text-stone-950'
                    : 'text-stone-300 hover:text-stone-100'
                }`}
              >
                {t('taskDetail.editDescriptionBtn')}
              </button>
            ) : null}
          </div>
        </div>
        {showDescriptionEditor ? (
          <textarea
            id="edit-desc"
            name="description"
            rows={5}
            value={editDescription}
            onChange={(e) => {
              setEditDescription(e.target.value);
              setIsDirty(true);
            }}
            className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
          />
        ) : (
          <MarkdownDescription
            content={editDescription}
            mode={descriptionRenderMode}
            emptyText={t('taskDetail.emptyDescription')}
          />
        )}
      </div>

      <details className="rounded-lg border border-stone-800 px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-stone-300">
          {t('task.routing.section')}
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="edit-preferred" className="text-xs font-medium text-stone-400">
              {t('task.routing.preferredCapabilities')}
            </label>
            <input
              id="edit-preferred"
              type="text"
              disabled={isReadOnly}
              value={editPreferred}
              onChange={(e) => {
                setEditPreferred(e.target.value);
                setIsDirty(true);
              }}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 disabled:opacity-70"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="edit-routing-mode" className="text-xs font-medium text-stone-400">
              {t('task.routing.mode')}
            </label>
            <select
              id="edit-routing-mode"
              disabled={isReadOnly}
              value={editRoutingMode}
              onChange={(e) => {
                setEditRoutingMode(e.target.value as RoutingMode);
                setIsDirty(true);
              }}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 disabled:opacity-70"
            >
              <option value="strict">{t('task.routing.strict')}</option>
              <option value="prefer_match">{t('task.routing.preferMatch')}</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="edit-budget" className="text-xs font-medium text-stone-400">
              {t('task.budget.limit')}
            </label>
            <input
              id="edit-budget"
              type="number"
              min="0"
              step="0.01"
              disabled={isReadOnly}
              value={editBudget}
              onChange={(e) => {
                setEditBudget(e.target.value);
                setIsDirty(true);
              }}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 disabled:opacity-70"
            />
          </div>
        </div>
      </details>

      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="edit-priority" className="text-xs font-medium text-stone-400">
            {t('taskDetail.editPriorityLabel')}
          </label>
          <select
            id="edit-priority"
            name="priority"
            disabled={isReadOnly}
            value={editPriority}
            onChange={(e) => {
              setEditPriority(Number(e.target.value) as TaskPriority);
              setIsDirty(true);
            }}
            className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`priority.${p}`)}
              </option>
            ))}
          </select>
        </div>

        {!isReadOnly ? (
          <button
            type="submit"
            className="rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500"
          >
            {t('taskDetail.saveChangesBtn')}
          </button>
        ) : null}
      </div>
    </form>
  );
}

export function TaskInspectorModal() {
  const { t } = useTranslation();
  const {
    state: { selectedTask, inspectorTab },
    actions: { closeTask, setInspectorTab },
  } = useWorkshop();
  const hasReviewTab = Boolean(
    selectedTask &&
    ((selectedTask.reviewRounds?.length ?? 0) > 0 ||
      (selectedTask.reviewChecklist?.length ?? 0) > 0 ||
      selectedTask.status === 'awaiting_review'),
  );
  const activeTab: InspectorTab = hasReviewTab ? inspectorTab : 'details';

  return (
    <WideModalDialog
      open={selectedTask !== null}
      title={
        selectedTask
          ? t('taskDetail.modalTitle', { title: selectedTask.title })
          : t('taskDetail.fallbackTitle')
      }
      onClose={closeTask}
    >
      {selectedTask ? (
        <TaskInspectorContext value={selectedTask}>
          <div key={selectedTask.id} className="space-y-5">
            <TaskInspectorArchivedBanner />
            <TaskInspectorRoutingBanner />
            <TaskInspectorStatusBar />
            {hasReviewTab ? (
              <div
                role="tablist"
                aria-label={t('review.tabsAria')}
                className="inline-flex rounded-lg border border-stone-700 bg-stone-950 p-0.5 text-xs"
              >
                {(
                  [
                    { id: 'details', label: t('review.detailsTab') },
                    { id: 'review', label: t('review.tab') },
                  ] as { id: InspectorTab; label: string }[]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setInspectorTab(tab.id)}
                    className={`rounded-md px-3 py-1.5 font-medium transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                      activeTab === tab.id
                        ? 'bg-amber-600 font-semibold text-stone-950'
                        : 'text-stone-300 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : null}
            {activeTab === 'review' ? (
              <ReviewDeliverablesTab task={selectedTask} />
            ) : (
              <>
                <TaskInspectorHandoffsPanel />
                <TaskOutcomeCallouts task={selectedTask} />
                <TaskInspectorEditForm />
                <TaskSubtasksSection task={selectedTask} />
                <TaskActivitySection task={selectedTask} />
              </>
            )}
          </div>
        </TaskInspectorContext>
      ) : null}
    </WideModalDialog>
  );
}

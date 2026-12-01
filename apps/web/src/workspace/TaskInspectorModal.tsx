import { createContext, use, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isTerminalTaskStatus,
  TASK_PRIORITIES,
  type TaskDetail,
  type TaskPriority,
} from '@kobo/shared';
import { CheckCircle2 } from 'lucide-react';
import { MarkdownDescription } from '../components/MarkdownDescription';
import { WideModalDialog } from '../components/ModalDialog';
import {
  TaskActivitySection,
  TaskOutcomeCallouts,
  TaskSubtasksSection,
} from './TaskInspectorSections';
import { useWorkshop } from './WorkshopContext';

const TaskInspectorContext = createContext<TaskDetail | null>(null);

function useInspectedTask(): TaskDetail {
  const task = use(TaskInspectorContext);
  if (!task) throw new Error('TaskInspector subcomponent must be used within TaskInspectorModal');
  return task;
}

function TaskInspectorStatusBar() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const task = useInspectedTask();
  const {
    state: { artisans },
    actions: { assignTask, cancelTask, requeueTask },
    meta: { capabilities },
  } = useWorkshop();
  const [assignTarget, setAssignTarget] = useState('');

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-950/70 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono uppercase text-amber-300">{t(`status.${task.status}`)}</span>
        <span className="text-stone-400">
          {t('taskDetail.assignee')}{' '}
          <strong className="text-stone-200">{task.assigneeId ?? t('common.unassigned')}</strong>
        </span>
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
              value={assignTarget}
              onChange={(e) => setAssignTarget(e.target.value)}
              className="rounded border border-stone-700 bg-stone-900 px-2 py-1 text-xs text-stone-200"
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
              disabled={!assignTarget}
              onClick={async () => {
                if (!assignTarget) return;
                await assignTask(task.id, assignTarget);
                setAssignTarget('');
              }}
              className="rounded bg-sky-700 px-2 py-1 text-xs text-white hover:bg-sky-600 disabled:opacity-40"
            >
              {t('taskDetail.assignBtn')}
            </button>
          </div>
        ) : null}

        {(task.status === 'failed' || task.status === 'cancelled') &&
        capabilities.canRequeueTask ? (
          <button
            type="button"
            onClick={() => void requeueTask(task.id)}
            className="rounded bg-emerald-700 px-2.5 py-1 text-xs text-white hover:bg-emerald-600"
          >
            {t('taskDetail.requeueBtn')}
          </button>
        ) : null}

        {task.status !== 'completed' &&
        task.status !== 'cancelled' &&
        capabilities.canCancelTask ? (
          <button
            type="button"
            onClick={() => void cancelTask(task.id)}
            className="rounded border border-rose-800 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-950/50"
          >
            {t('taskDetail.cancelBtn')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function TaskInspectorReviewGate() {
  const { t } = useTranslation();
  const task = useInspectedTask();
  const {
    actions: { resolveReview },
    meta: { capabilities },
  } = useWorkshop();
  const [reviewMessage, setReviewMessage] = useState('');

  if (task.status !== 'awaiting_review' || !capabilities.canResolveReview) {
    return null;
  }

  const handleDecision = async (decision: 'approve' | 'request_changes') => {
    const fallbackKey =
      decision === 'approve'
        ? 'taskDetail.defaultApproveMsg'
        : 'taskDetail.defaultRequestChangesMsg';
    await resolveReview(task.id, {
      decision,
      message: reviewMessage.trim() || t(fallbackKey),
      foremanId: 'foreman',
    });
    setReviewMessage('');
  };

  return (
    <section
      aria-label={t('taskDetail.reviewSectionAria')}
      className="space-y-3 rounded-lg border border-amber-500/70 bg-amber-950/35 p-4"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
        <CheckCircle2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
        {t('taskDetail.awaitingReviewTitle')}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="foreman-review-note" className="text-xs text-amber-100/80">
          {t('taskDetail.reviewFeedbackLabel')}
        </label>
        <textarea
          id="foreman-review-note"
          rows={2}
          value={reviewMessage}
          onChange={(e) => setReviewMessage(e.target.value)}
          placeholder={t('taskDetail.reviewFeedbackPlaceholder')}
          className="rounded-lg border border-amber-700/60 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => void handleDecision('request_changes')}
          className="rounded-lg border border-amber-600/70 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/40"
        >
          {t('taskDetail.requestChangesBtn')}
        </button>
        <button
          type="button"
          onClick={() => void handleDecision('approve')}
          className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-emerald-500"
        >
          {t('taskDetail.approveBtn')}
        </button>
      </div>
    </section>
  );
}

function TaskInspectorEditForm() {
  const { t } = useTranslation();
  const task = useInspectedTask();
  const {
    state: { descriptionRenderMode },
    actions: { updateTask, setDescriptionRenderMode },
  } = useWorkshop();

  const isTerminal = isTerminalTaskStatus(task.status);
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDescription, setEditDescription] = useState(task.description);
  const [editPriority, setEditPriority] = useState<TaskPriority>(task.priority);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!isDirty) {
      setEditTitle(task.title);
      setEditDescription(task.description);
      setEditPriority(task.priority);
    }
  }, [task.title, task.description, task.priority, isDirty]);

  const showDescriptionEditor = isEditingDescription && !isTerminal;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (isTerminal) return;
    await updateTask(task.id, {
      title: editTitle.trim(),
      description: editDescription.trim(),
      priority: editPriority,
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
          disabled={isTerminal}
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
            {!isTerminal ? (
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

      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="edit-priority" className="text-xs font-medium text-stone-400">
            {t('taskDetail.editPriorityLabel')}
          </label>
          <select
            id="edit-priority"
            name="priority"
            disabled={isTerminal}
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

        {!isTerminal ? (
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
    state: { selectedTask },
    actions: { closeTask },
  } = useWorkshop();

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
            <TaskInspectorStatusBar />
            <TaskInspectorReviewGate />
            <TaskOutcomeCallouts task={selectedTask} />
            <TaskInspectorEditForm />
            <TaskSubtasksSection task={selectedTask} />
            <TaskActivitySection task={selectedTask} />
          </div>
        </TaskInspectorContext>
      ) : null}
    </WideModalDialog>
  );
}

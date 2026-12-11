import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TASK_PRIORITIES, type RoutingMode, type TaskPriority } from '@kobo/shared';
import { MarkdownDescription } from '../components/MarkdownDescription';
import { ModalDialog } from '../components/ModalDialog';
import { useWorkshop } from './WorkshopContext';

function parseCsvList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function CreateTaskForm() {
  const { t } = useTranslation();
  const {
    state: { tasks },
    actions: { createTask, closeModal },
  } = useWorkshop();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [descTab, setDescTab] = useState<'write' | 'preview'>('write');
  const [priority, setPriority] = useState<TaskPriority>(1);
  const [tags, setTags] = useState('');
  const [capabilities, setCapabilities] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [blockedBy, setBlockedBy] = useState<string[]>([]);
  const [requireReview, setRequireReview] = useState(false);
  const [preferredCapabilities, setPreferredCapabilities] = useState('');
  const [routingMode, setRoutingMode] = useState<RoutingMode>('strict');
  const [budgetUsd, setBudgetUsd] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await createTask({
        title: title.trim(),
        description: description.trim(),
        priority,
        tags: parseCsvList(tags),
        requiredCapabilities: parseCsvList(capabilities),
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        blockedBy,
        requireReview,
        preferredCapabilities: parseCsvList(preferredCapabilities),
        routingMode,
        budgetUsd: budgetUsd.trim() ? Number(budgetUsd) : null,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-col gap-1">
        <label htmlFor="create-title" className="text-sm font-medium text-stone-300">
          {t('createTaskModal.taskTitle')} <span aria-hidden="true">*</span>
        </label>
        <input
          id="create-title"
          name="title"
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
        />
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={descTab === 'write' ? 'create-desc' : undefined}
            className="text-sm font-medium text-stone-300"
          >
            {t('createTaskModal.description')}
          </label>
          <div
            role="group"
            aria-label={t('createTaskModal.descriptionModeAria')}
            className="inline-flex rounded-lg border border-stone-700 bg-stone-950 p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={descTab === 'write'}
              onClick={() => setDescTab('write')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                descTab === 'write'
                  ? 'bg-amber-600 text-stone-950'
                  : 'text-stone-300 hover:text-stone-100'
              }`}
            >
              {t('createTaskModal.writeTab')}
            </button>
            <button
              type="button"
              aria-pressed={descTab === 'preview'}
              onClick={() => setDescTab('preview')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                descTab === 'preview'
                  ? 'bg-amber-600 text-stone-950'
                  : 'text-stone-300 hover:text-stone-100'
              }`}
            >
              {t('createTaskModal.previewTab')}
            </button>
          </div>
        </div>
        {descTab === 'write' ? (
          <textarea
            id="create-desc"
            name="description"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
          />
        ) : (
          <MarkdownDescription
            content={description}
            mode="markdown"
            emptyText={t('createTaskModal.emptyPreview')}
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="create-priority" className="text-sm font-medium text-stone-300">
            {t('createTaskModal.priority')}
          </label>
          <select
            id="create-priority"
            name="priority"
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value) as TaskPriority)}
            className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
          >
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t(`priority.${p}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="create-capabilities" className="text-sm font-medium text-stone-300">
            {t('createTaskModal.requiredCapabilities')}
          </label>
          <input
            id="create-capabilities"
            name="capabilities"
            type="text"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('createTaskModal.capabilitiesPlaceholder')}
            value={capabilities}
            onChange={(e) => setCapabilities(e.target.value)}
            className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="create-tags" className="text-sm font-medium text-stone-300">
          {t('createTaskModal.tags')}
        </label>
        <input
          id="create-tags"
          name="tags"
          type="text"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('createTaskModal.tagsPlaceholder')}
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="create-scheduled-at" className="text-sm font-medium text-stone-300">
            {t('createTaskModal.scheduledAt')}
          </label>
          <input
            id="create-scheduled-at"
            name="scheduledAt"
            type="datetime-local"
            value={scheduledAt}
            onChange={(e) => setScheduledAt(e.target.value)}
            className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
          />
        </div>

        <div className="flex items-center gap-2 pt-6">
          <input
            id="create-require-review"
            name="requireReview"
            type="checkbox"
            checked={requireReview}
            onChange={(e) => setRequireReview(e.target.checked)}
            className="h-4 w-4 accent-amber-500"
          />
          <label htmlFor="create-require-review" className="text-sm text-stone-300">
            {t('createTaskModal.requireReview')}
          </label>
        </div>
      </div>

      <details className="rounded-lg border border-stone-800 px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium text-stone-300">
          {t('task.routing.section')}
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="create-preferred-capabilities" className="text-sm text-stone-300">
              {t('task.routing.preferredCapabilities')}
            </label>
            <input
              id="create-preferred-capabilities"
              type="text"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={preferredCapabilities}
              onChange={(e) => setPreferredCapabilities(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="create-routing-mode" className="text-sm text-stone-300">
              {t('task.routing.mode')}
            </label>
            <select
              id="create-routing-mode"
              value={routingMode}
              onChange={(e) => setRoutingMode(e.target.value as RoutingMode)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            >
              <option value="strict">{t('task.routing.strict')}</option>
              <option value="prefer_match">{t('task.routing.preferMatch')}</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="create-budget-usd" className="text-sm text-stone-300">
              {t('task.budget.limit')}
            </label>
            <input
              id="create-budget-usd"
              type="number"
              min="0"
              step="0.01"
              value={budgetUsd}
              onChange={(e) => setBudgetUsd(e.target.value)}
              className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100"
            />
          </div>
        </div>
      </details>

      {tasks.length > 0 ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="create-blocked-by" className="text-sm font-medium text-stone-300">
            {t('createTaskModal.blockedBy')}
          </label>
          <select
            id="create-blocked-by"
            name="blockedBy"
            multiple
            value={blockedBy}
            onChange={(e) => setBlockedBy(Array.from(e.target.selectedOptions, (opt) => opt.value))}
            className="min-h-20 rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
          >
            {tasks.map((taskItem) => (
              <option key={taskItem.id} value={taskItem.id}>
                {taskItem.title} ({t(`status.${taskItem.status}`)})
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={closeModal}
          className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300 hover:bg-stone-800"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:opacity-50"
        >
          {isSubmitting ? t('createTaskModal.creating') : t('createTaskModal.submit')}
        </button>
      </div>
    </form>
  );
}

export function CreateTaskModal() {
  const { t } = useTranslation();
  const {
    state: { activeModal },
    actions: { closeModal },
  } = useWorkshop();

  return (
    <ModalDialog
      open={activeModal === 'createTask'}
      title={t('createTaskModal.title')}
      onClose={closeModal}
    >
      <CreateTaskForm />
    </ModalDialog>
  );
}

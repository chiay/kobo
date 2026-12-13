import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createDefaultReviewPolicy,
  type ProjectReviewPolicy,
  type TaskPriority,
} from '@kobo/shared';
import { getWorkshopErrorMessage } from '../api/transport';
import { WideModalDialog } from '../components/ModalDialog';
import { PlaybooksManager } from './PlaybooksManager';
import { useWorkshop } from './WorkshopContext';

function parseTags(value: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value.split(',')) {
    const tag = raw.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
  }
  return tags;
}

function ProjectSettingsForm() {
  const { t } = useTranslation();
  const {
    state: { activeProject },
    actions: { updateProject, closeModal },
  } = useWorkshop();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [policy, setPolicy] = useState<ProjectReviewPolicy>(createDefaultReviewPolicy());
  const [autoApproveTags, setAutoApproveTags] = useState('');
  const [requireReviewTags, setRequireReviewTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const projectId = activeProject?.id;
  useEffect(() => {
    if (!activeProject) return;
    const loaded = { ...createDefaultReviewPolicy(), ...(activeProject.reviewPolicy ?? {}) };
    setName(activeProject.name);
    setDescription(activeProject.description ?? '');
    setPolicy(loaded);
    setAutoApproveTags((loaded.autoApproveTags ?? []).join(', '));
    setRequireReviewTags((loaded.requireReviewTags ?? []).join(', '));
    setError(null);
    // Reload only when switching projects, not on every project object refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (!activeProject) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await updateProject(activeProject.id, {
        name: name.trim(),
        description: description.trim(),
        reviewPolicy: {
          ...policy,
          autoApproveTags: parseTags(autoApproveTags),
          requireReviewTags: parseTags(requireReviewTags),
        },
      });
      closeModal();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('errors.updateProject')));
    } finally {
      setBusy(false);
    }
  };

  const toggleClass = 'h-4 w-4 shrink-0 accent-amber-500';
  const inputClass =
    'rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-col gap-1">
        <label htmlFor="settings-name" className="text-sm font-medium text-stone-300">
          {t('projectModal.name')}
        </label>
        <input
          id="settings-name"
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="settings-desc" className="text-sm font-medium text-stone-300">
          {t('projectModal.description')}
        </label>
        <textarea
          id="settings-desc"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={inputClass}
        />
      </div>

      <fieldset className="space-y-3 rounded-lg border border-amber-800/50 bg-amber-950/20 p-3.5">
        <legend className="px-1 text-sm font-semibold text-amber-100">
          {t('project.reviewPolicy.title')}
        </legend>

        <label className="flex items-center gap-2.5 text-sm text-stone-200">
          <input
            type="checkbox"
            checked={policy.defaultRequireReview}
            onChange={(e) =>
              setPolicy((prev) => ({ ...prev, defaultRequireReview: e.target.checked }))
            }
            className={toggleClass}
          />
          {t('project.reviewPolicy.defaultRequire')}
        </label>

        <div className="flex flex-col gap-1">
          <label htmlFor="settings-auto-priority" className="text-sm font-medium text-stone-300">
            {t('project.reviewPolicy.autoApprovePriority')}
          </label>
          <select
            id="settings-auto-priority"
            value={
              policy.autoApproveMaxPriority === null ? '' : String(policy.autoApproveMaxPriority)
            }
            onChange={(e) =>
              setPolicy((prev) => ({
                ...prev,
                autoApproveMaxPriority:
                  e.target.value === '' ? null : (Number(e.target.value) as TaskPriority),
              }))
            }
            className={inputClass}
          >
            <option value="">{t('project.reviewPolicy.autoApproveDisabled')}</option>
            <option value="0">{t('project.reviewPolicy.autoApproveLow')}</option>
            <option value="1">{t('project.reviewPolicy.autoApproveMedium')}</option>
            {policy.autoApproveMaxPriority !== null && policy.autoApproveMaxPriority > 1 ? (
              <option value={String(policy.autoApproveMaxPriority)}>
                {t(`priority.${policy.autoApproveMaxPriority}`)} ({policy.autoApproveMaxPriority})
              </option>
            ) : null}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="settings-auto-tags" className="text-sm font-medium text-stone-300">
            {t('project.reviewPolicy.autoApproveTags')}
          </label>
          <input
            id="settings-auto-tags"
            type="text"
            value={autoApproveTags}
            onChange={(e) => setAutoApproveTags(e.target.value)}
            placeholder={t('project.reviewPolicy.tagsPlaceholder')}
            className={inputClass}
          />
          <span className="text-xs text-stone-500">{t('project.reviewPolicy.tagsHint')}</span>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="settings-require-tags" className="text-sm font-medium text-stone-300">
            {t('project.reviewPolicy.requireReviewTags')}
          </label>
          <input
            id="settings-require-tags"
            type="text"
            value={requireReviewTags}
            onChange={(e) => setRequireReviewTags(e.target.value)}
            placeholder={t('project.reviewPolicy.tagsPlaceholder')}
            className={inputClass}
          />
          <span className="text-xs text-stone-500">{t('project.reviewPolicy.tagsHint')}</span>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-stone-200">
          <input
            type="checkbox"
            checked={policy.requireAllChecklistItems}
            onChange={(e) =>
              setPolicy((prev) => ({ ...prev, requireAllChecklistItems: e.target.checked }))
            }
            className={toggleClass}
          />
          {t('project.reviewPolicy.requireAllChecklist')}
        </label>
      </fieldset>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-rose-800/80 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      ) : null}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={closeModal}
          className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t('project.reviewPolicy.save')}
        </button>
      </div>
    </form>
  );
}

export function ProjectSettingsModal() {
  const { t } = useTranslation();
  const {
    state: { activeModal, activeProject },
    actions: { closeModal, openModal },
  } = useWorkshop();

  return (
    <WideModalDialog
      open={activeModal === 'projectSettings'}
      title={
        activeProject
          ? t('project.settingsTitle', { name: activeProject.name })
          : t('header.projectSettings')
      }
      onClose={closeModal}
    >
      <div className="space-y-4">
        <ProjectSettingsForm />
        {activeProject ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openModal('blueprints')}
              className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-200 hover:bg-amber-900/50"
            >
              {t('blueprints.manage')}
            </button>
            <button
              type="button"
              onClick={() => openModal('schedules')}
              className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-200 hover:bg-amber-900/50"
            >
              {t('schedules.title')}
            </button>
          </div>
        ) : null}
        {activeProject ? <PlaybooksManager projectId={activeProject.id} /> : null}
      </div>
    </WideModalDialog>
  );
}

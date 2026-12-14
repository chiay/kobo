import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  RecurringTaskSchedule,
  ScheduleTargetKind,
  TaskBlueprint,
  TaskPriority,
} from '@kobo/shared';
import { CalendarClock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { useWorkshop } from '../workspace/WorkshopContext';
import { BlueprintVariableInputs, missingRequiredVariables } from './BlueprintsModal';
import { WideModalDialog } from './ModalDialog';

const PRESETS = {
  hourly: '0 * * * *',
  daily: '0 2 * * *',
  weekly: '0 9 * * 1',
} as const;
type PresetId = keyof typeof PRESETS | 'custom';

function presetForCron(cron: string): PresetId {
  const entry = Object.entries(PRESETS).find(([, value]) => value === cron.trim());
  return (entry?.[0] as PresetId | undefined) ?? 'custom';
}

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function isValidTimezone(timezone: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

function timezoneOptions(): string[] {
  try {
    const supported = (
      Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.('timeZone');
    if (supported && supported.length > 0) return supported;
  } catch {
    // Fall through to a short common list; free text still validates.
  }
  return ['UTC', 'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Taipei', 'Europe/London', 'America/New_York'];
}

const TIMEZONE_OPTION_ELEMENTS = timezoneOptions().map((zone) => (
  <option key={zone} value={zone} />
));

interface ScheduleDraft {
  id: string | null;
  name: string;
  cronExpression: string;
  timezone: string;
  enabled: boolean;
  targetKind: ScheduleTargetKind;
  taskTitle: string;
  taskDescription: string;
  taskPriority: TaskPriority;
  taskTags: string;
  taskRequireReview: boolean;
  /** Stored template when editing, so untouched fields survive a PATCH. */
  existingTemplate: RecurringTaskSchedule['taskTemplate'];
  blueprintId: string;
  blueprintVariables: Record<string, string>;
  skipIfPreviousActive: boolean;
}

function emptyDraft(): ScheduleDraft {
  return {
    id: null,
    name: '',
    cronExpression: PRESETS.daily,
    timezone: browserTimezone(),
    enabled: true,
    targetKind: 'task',
    taskTitle: '',
    taskDescription: '',
    taskPriority: 1,
    taskTags: '',
    taskRequireReview: false,
    existingTemplate: null,
    blueprintId: '',
    blueprintVariables: {},
    skipIfPreviousActive: true,
  };
}

/**
 * Recurring Schedules modal (Foreman-only API): list with next/last
 * run, enable toggle, Run Now (skipped results surfaced, not treated
 * as errors), and a create/edit form with cron presets, IANA
 * timezone validation, and task-vs-blueprint target selection.
 */
export function SchedulesModal() {
  const { t, i18n } = useTranslation();
  const {
    state: { activeModal, activeProject, credentialKind },
    actions,
  } = useWorkshop();
  // Actions change identity on task updates (e.g. Run Now reloads the
  // Project); a ref keeps reload/effects from wiping notices/drafts.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const { closeModal } = actions;
  const open = activeModal === 'schedules';
  const readOnly = credentialKind === 'viewer';
  const projectId = activeProject?.id ?? '';

  const [schedules, setSchedules] = useState<RecurringTaskSchedule[] | null>(null);
  const [blueprints, setBlueprints] = useState<TaskBlueprint[]>([]);
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [projectSwitchNotice, setProjectSwitchNotice] = useState(false);
  // `t` changes identity on language switch; route it through a ref so
  // reload/effects never wipe drafts or notices on a language change.
  const tRef = useRef(t);
  tRef.current = t;
  const reloadSeqRef = useRef(0);

  const reload = useCallback(async () => {
    if (!projectId) return;
    const seq = ++reloadSeqRef.current;
    try {
      const [loadedSchedules, loadedBlueprints] = await Promise.all([
        actionsRef.current.fetchSchedules(projectId),
        actionsRef.current.fetchBlueprints(projectId).catch(() => []),
      ]);
      if (seq !== reloadSeqRef.current) return;
      setSchedules(loadedSchedules ?? []);
      setBlueprints(loadedBlueprints ?? []);
    } catch (err) {
      if (seq !== reloadSeqRef.current) return;
      setSchedules([]);
      setError(getWorkshopErrorMessage(err, tRef.current('schedules.loadError')));
    }
  }, [projectId]);

  // Reset only on the closed -> open transition. A Project switch
  // while open reloads the list but keeps the draft (with a warning,
  // since creating a schedule now targets the current Project; an
  // edit still saves by schedule id); a language switch changes
  // nothing.
  const wasOpenRef = useRef(false);
  const prevProjectIdRef = useRef(projectId);
  const hasDraftRef = useRef(false);
  hasDraftRef.current = Boolean(draft);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    const prevProjectId = prevProjectIdRef.current;
    wasOpenRef.current = open;
    prevProjectIdRef.current = projectId;
    if (!open) return;
    if (!wasOpen) {
      setError(null);
      setNotice(null);
      setDraft(null);
      setConfirmDeleteId(null);
      setProjectSwitchNotice(false);
      setSchedules(null);
      void reload();
    } else if (prevProjectId !== projectId) {
      if (hasDraftRef.current) setProjectSwitchNotice(true);
      void reload();
    }
  }, [open, projectId, reload]);

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    [i18n.resolvedLanguage],
  );

  const formatDate = useCallback(
    (iso: string | null) => {
      if (!iso) return t('schedules.never');
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return iso;
      return dateFormatter.format(date);
    },
    [dateFormatter, t],
  );

  const blueprintNameById = useMemo(
    () => new Map(blueprints.map((bp) => [bp.id, bp.name])),
    [blueprints],
  );
  const blueprintName = useCallback(
    (id: string | null) => (id ? (blueprintNameById.get(id) ?? id) : ''),
    [blueprintNameById],
  );

  const handleToggleEnabled = async (schedule: RecurringTaskSchedule) => {
    setBusy(true);
    setError(null);
    try {
      await actionsRef.current.updateSchedule(schedule.id, { enabled: !schedule.enabled });
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('schedules.saveError')));
    } finally {
      setBusy(false);
    }
  };

  const handleRunNow = async (schedule: RecurringTaskSchedule) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await actionsRef.current.triggerSchedule(schedule.id);
      setNotice(
        result.skipped
          ? t('schedules.skipped')
          : t('schedules.triggered', { count: result.createdTaskIds.length }),
      );
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('schedules.triggerError')));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (schedule: RecurringTaskSchedule) => {
    setBusy(true);
    setError(null);
    try {
      await actionsRef.current.deleteSchedule(schedule.id);
      setConfirmDeleteId(null);
      if (draft?.id === schedule.id) setDraft(null);
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('schedules.deleteError')));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (schedule: RecurringTaskSchedule) => {
    setError(null);
    setDraft({
      id: schedule.id,
      name: schedule.name,
      cronExpression: schedule.cronExpression,
      timezone: schedule.timezone,
      enabled: schedule.enabled,
      targetKind: schedule.targetKind,
      taskTitle: schedule.taskTemplate?.title ?? '',
      taskDescription: schedule.taskTemplate?.description ?? '',
      taskPriority: schedule.taskTemplate?.priority ?? 1,
      taskTags: (schedule.taskTemplate?.tags ?? []).join(', '),
      taskRequireReview: schedule.taskTemplate?.requireReview ?? false,
      existingTemplate: schedule.taskTemplate,
      blueprintId: schedule.blueprintId ?? '',
      blueprintVariables: { ...schedule.blueprintVariables },
      skipIfPreviousActive: schedule.skipIfPreviousActive,
    });
  };

  const selectedBlueprint = useMemo(
    () => blueprints.find((bp) => bp.id === draft?.blueprintId) ?? null,
    [blueprints, draft?.blueprintId],
  );
  const missingBlueprintVars =
    draft?.targetKind === 'blueprint' && selectedBlueprint
      ? missingRequiredVariables(selectedBlueprint.variables, draft.blueprintVariables)
      : [];
  const trimmedTimezone = draft ? draft.timezone.trim() : null;
  const timezoneValid = useMemo(
    () => (trimmedTimezone === null ? true : isValidTimezone(trimmedTimezone)),
    [trimmedTimezone],
  );
  const draftInvalid =
    !draft ||
    !timezoneValid ||
    missingBlueprintVars.length > 0 ||
    (draft.targetKind === 'blueprint' && !draft.blueprintId) ||
    (draft.targetKind === 'task' && !draft.taskTitle.trim());

  const handleSaveDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || draftInvalid) return;
    setBusy(true);
    setError(null);
    const target =
      draft.targetKind === 'task'
        ? {
            taskTemplate: {
              // Preserve stored routing/capability fields the form
              // does not edit; the API re-sanitizes the template.
              ...(draft.existingTemplate ?? {}),
              title: draft.taskTitle.trim(),
              description: draft.taskDescription,
              priority: draft.taskPriority,
              tags: draft.taskTags
                .split(',')
                .map((tag) => tag.trim())
                .filter(Boolean),
              requireReview: draft.taskRequireReview,
            },
          }
        : {
            blueprintId: draft.blueprintId,
            blueprintVariables: Object.fromEntries(
              Object.entries(draft.blueprintVariables).filter(([, value]) => value.trim()),
            ),
          };
    const input = {
      name: draft.name.trim(),
      cronExpression: draft.cronExpression.trim(),
      timezone: draft.timezone.trim(),
      enabled: draft.enabled,
      targetKind: draft.targetKind,
      skipIfPreviousActive: draft.skipIfPreviousActive,
      ...target,
    };
    try {
      if (draft.id) {
        await actionsRef.current.updateSchedule(draft.id, input);
      } else {
        await actionsRef.current.createSchedule(projectId, input);
      }
      setDraft(null);
      setProjectSwitchNotice(false);
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('schedules.saveError')));
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100';
  const labelClass = 'text-xs font-medium text-stone-300';
  const preset = draft ? presetForCron(draft.cronExpression) : 'custom';

  return (
    <WideModalDialog open={open} title={t('schedules.title')} onClose={closeModal}>
      <div className="space-y-4">
        <p className="text-xs text-stone-400">{t('schedules.description')}</p>
        {readOnly ? (
          <p
            role="status"
            className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
          >
            {t('schedules.readOnly')}
          </p>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-rose-800/80 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
          >
            {error}
          </div>
        ) : null}
        {notice ? (
          <div
            role="status"
            className="rounded-lg border border-emerald-800/70 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200"
          >
            {notice}
          </div>
        ) : null}
        {projectSwitchNotice ? (
          <div
            role="status"
            className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
          >
            {t('schedules.projectChanged')}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-amber-100">
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
            {t('schedules.title')}
          </h2>
          {!readOnly ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setDraft(emptyDraft());
              }}
              className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-stone-950 hover:bg-amber-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {t('schedules.create')}
            </button>
          ) : null}
        </div>

        {schedules === null ? (
          <p className="text-xs text-stone-400">{t('schedules.loading')}</p>
        ) : schedules.length === 0 ? (
          <p className="rounded-lg border border-stone-800 bg-stone-950/40 p-3 text-xs text-stone-500">
            {t('schedules.empty')}
          </p>
        ) : (
          <ul className="space-y-2">
            {schedules.map((schedule) => (
              <li
                key={schedule.id}
                className="rounded-lg border border-stone-800 bg-stone-950/60 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-stone-100">{schedule.name}</span>{' '}
                    <code className="font-mono text-amber-300">{schedule.cronExpression}</code>{' '}
                    <span className="text-stone-400">{schedule.timezone}</span>
                    <div className="mt-0.5 text-stone-400">
                      {schedule.targetKind === 'task'
                        ? t('schedules.targetSummaryTask', {
                            title: schedule.taskTemplate?.title ?? '',
                          })
                        : t('schedules.targetSummaryBlueprint', {
                            name: blueprintName(schedule.blueprintId),
                          })}
                      {' · '}
                      {t('schedules.runCount', { count: schedule.runCount })}
                      {schedule.skipIfPreviousActive ? ` · ${t('schedules.skipIfActive')}` : ''}
                    </div>
                    <div className="mt-0.5 text-stone-400">
                      {t('schedules.nextRun')}: {formatDate(schedule.nextRunAt)} ·{' '}
                      {t('schedules.lastRun')}: {formatDate(schedule.lastRunAt)}
                      {schedule.lastSkippedAt
                        ? ` · ${t('schedules.lastSkipped')}: ${formatDate(schedule.lastSkippedAt)}`
                        : ''}
                    </div>
                    {schedule.lastError ? (
                      <div role="alert" className="mt-0.5 text-rose-300">
                        {t('schedules.lastError')}: {schedule.lastError}
                      </div>
                    ) : null}
                  </div>
                  {!readOnly ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <label className="flex items-center gap-1.5 text-stone-200">
                        <input
                          type="checkbox"
                          checked={schedule.enabled}
                          disabled={busy}
                          onChange={() => void handleToggleEnabled(schedule)}
                          className="h-4 w-4 accent-amber-500"
                        />
                        {t('schedules.enabled')}
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRunNow(schedule)}
                        className="inline-flex items-center gap-1 rounded border border-emerald-700/70 px-2 py-1 text-emerald-200 hover:bg-emerald-950/50 disabled:opacity-40"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        {t('schedules.runNow')}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(schedule)}
                        className="inline-flex items-center gap-1 rounded border border-stone-700 px-2 py-1 text-stone-200 hover:bg-stone-800"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        {t('schedules.edit')}
                      </button>
                      {confirmDeleteId === schedule.id ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(schedule)}
                          className="inline-flex items-center gap-1 rounded border border-rose-700 bg-rose-950/60 px-2 py-1 text-rose-200 hover:bg-rose-900/60 disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          {t('schedules.confirmDelete')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(schedule.id)}
                          className="inline-flex items-center gap-1 rounded border border-rose-800/70 px-2 py-1 text-rose-300 hover:bg-rose-950/50"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          {t('schedules.delete')}
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}

        {draft && !readOnly ? (
          <form
            onSubmit={handleSaveDraft}
            className="space-y-3 rounded-lg border border-amber-800/50 bg-amber-950/20 p-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="schedule-name" className={labelClass}>
                  {t('schedules.name')} *
                </label>
                <input
                  id="schedule-name"
                  required
                  maxLength={160}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="schedule-preset" className={labelClass}>
                  {t('schedules.preset')}
                </label>
                <select
                  id="schedule-preset"
                  value={preset}
                  onChange={(e) => {
                    const value = e.target.value as PresetId;
                    if (value !== 'custom') {
                      setDraft({ ...draft, cronExpression: PRESETS[value] });
                    }
                  }}
                  className={inputClass}
                >
                  <option value="hourly">{t('schedules.presets.hourly')}</option>
                  <option value="daily">{t('schedules.presets.daily')}</option>
                  <option value="weekly">{t('schedules.presets.weekly')}</option>
                  <option value="custom">{t('schedules.presets.custom')}</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="schedule-cron" className={labelClass}>
                  {t('schedules.cronExpression')} *
                </label>
                <input
                  id="schedule-cron"
                  required
                  pattern="(\S+\s+){4}\S+"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={draft.cronExpression}
                  onChange={(e) => setDraft({ ...draft, cronExpression: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
                <span className="text-[11px] text-stone-500">{t('schedules.cronHint')}</span>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="schedule-timezone" className={labelClass}>
                  {t('schedules.timezone')} *
                </label>
                <input
                  id="schedule-timezone"
                  required
                  list="schedule-timezone-options"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={draft.timezone}
                  onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
                  className={inputClass}
                />
                <datalist id="schedule-timezone-options">{TIMEZONE_OPTION_ELEMENTS}</datalist>
                <span className="text-[11px] text-stone-500">{t('schedules.timezoneHint')}</span>
                {!timezoneValid ? (
                  <span role="alert" className="text-[11px] text-rose-300">
                    {t('schedules.timezoneInvalid', { timezone: draft.timezone })}
                  </span>
                ) : null}
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                {t('schedules.target')}
              </legend>
              <div className="flex flex-wrap gap-4">
                {(['task', 'blueprint'] as const).map((kind) => (
                  <label key={kind} className="flex items-center gap-1.5 text-sm text-stone-200">
                    <input
                      type="radio"
                      name="schedule-target-kind"
                      checked={draft.targetKind === kind}
                      onChange={() => setDraft({ ...draft, targetKind: kind })}
                      className="h-4 w-4 accent-amber-500"
                    />
                    {kind === 'task' ? t('schedules.targetTask') : t('schedules.targetBlueprint')}
                  </label>
                ))}
              </div>

              {draft.targetKind === 'task' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="schedule-task-title" className={labelClass}>
                      {t('schedules.taskTitle')} *
                    </label>
                    <input
                      id="schedule-task-title"
                      required
                      maxLength={200}
                      value={draft.taskTitle}
                      onChange={(e) => setDraft({ ...draft, taskTitle: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="schedule-task-priority" className={labelClass}>
                      {t('schedules.priority')}
                    </label>
                    <select
                      id="schedule-task-priority"
                      value={draft.taskPriority}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          taskPriority: Number(e.target.value) as TaskPriority,
                        })
                      }
                      className={inputClass}
                    >
                      {[0, 1, 2, 3].map((priority) => (
                        <option key={priority} value={priority}>
                          {t(`priority.${priority}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label htmlFor="schedule-task-description" className={labelClass}>
                      {t('schedules.taskDescription')}
                    </label>
                    <textarea
                      id="schedule-task-description"
                      rows={2}
                      value={draft.taskDescription}
                      onChange={(e) => setDraft({ ...draft, taskDescription: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="schedule-task-tags" className={labelClass}>
                      {t('schedules.tags')}
                    </label>
                    <input
                      id="schedule-task-tags"
                      value={draft.taskTags}
                      onChange={(e) => setDraft({ ...draft, taskTags: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <label className="flex items-center gap-2.5 self-end pb-2 text-sm text-stone-200">
                    <input
                      type="checkbox"
                      checked={draft.taskRequireReview}
                      onChange={(e) => setDraft({ ...draft, taskRequireReview: e.target.checked })}
                      className="h-4 w-4 accent-amber-500"
                    />
                    {t('schedules.requireReview')}
                  </label>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="schedule-blueprint" className={labelClass}>
                      {t('schedules.blueprint')} *
                    </label>
                    <select
                      id="schedule-blueprint"
                      required
                      value={draft.blueprintId}
                      onChange={(e) =>
                        setDraft({ ...draft, blueprintId: e.target.value, blueprintVariables: {} })
                      }
                      className={inputClass}
                    >
                      <option value="">{t('schedules.selectBlueprint')}</option>
                      {blueprints.map((blueprint) => (
                        <option key={blueprint.id} value={blueprint.id}>
                          {blueprint.name} ({blueprint.slug})
                        </option>
                      ))}
                    </select>
                    {blueprints.length === 0 ? (
                      <span className="text-[11px] text-amber-300">
                        {t('schedules.noBlueprints')}
                      </span>
                    ) : null}
                  </div>
                  {selectedBlueprint ? (
                    <div className="space-y-1.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                        {t('schedules.blueprintVariables')}
                      </h4>
                      <BlueprintVariableInputs
                        idPrefix="schedule-blueprint-var"
                        variables={selectedBlueprint.variables}
                        values={draft.blueprintVariables}
                        onChange={(blueprintVariables) =>
                          setDraft({ ...draft, blueprintVariables })
                        }
                      />
                      {missingBlueprintVars.length > 0 ? (
                        <p role="alert" className="text-[11px] text-rose-300">
                          {missingBlueprintVars
                            .map((name) => t('schedules.variableRequired', { name }))
                            .join('; ')}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            </fieldset>

            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2.5 text-sm text-stone-200">
                <input
                  type="checkbox"
                  checked={draft.skipIfPreviousActive}
                  onChange={(e) => setDraft({ ...draft, skipIfPreviousActive: e.target.checked })}
                  className="h-4 w-4 accent-amber-500"
                />
                {t('schedules.skipIfActive')}
              </label>
              <label className="flex items-center gap-2.5 text-sm text-stone-200">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                  className="h-4 w-4 accent-amber-500"
                />
                {t('schedules.enabled')}
              </label>
            </div>

            <div className="sticky bottom-0 z-10 flex justify-end gap-2 border-t border-stone-800 bg-stone-900 py-2">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300"
              >
                {t('schedules.cancelEdit')}
              </button>
              <button
                type="submit"
                disabled={busy || draftInvalid}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t('schedules.save')}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </WideModalDialog>
  );
}

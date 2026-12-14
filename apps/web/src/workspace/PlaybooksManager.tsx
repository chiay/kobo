import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { RESERVED_SLUGS, type PlaybookVariable, type ProjectPlaybook } from '@kobo/shared';
import { BookOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { useWorkshop } from './WorkshopContext';

interface PlaybookDraft {
  id: string | null;
  scope: 'project' | 'global';
  /** Scope when editing started; a change is a move (expose/hide). */
  originalScope: 'project' | 'global' | null;
  slug: string;
  title: string;
  description: string;
  template: string;
  tags: string;
  variables: PlaybookVariable[];
}

const EMPTY_DRAFT: PlaybookDraft = {
  id: null,
  scope: 'project',
  originalScope: null,
  slug: '',
  title: '',
  description: '',
  template: '',
  tags: '',
  variables: [],
};

function templateVariableNames(template: string): string[] {
  const names: string[] = [];
  for (const match of template.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

/**
 * Project Settings Playbooks Manager: list/create/edit/delete the
 * active Project's Playbooks plus globals. The live preview replaces
 * `{{variable}}` placeholders with sample/default values and is
 * rendered as plain text (React escaping) — never raw HTML.
 */
export function PlaybooksManager({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const {
    actions: { fetchPlaybooks, createPlaybook, updatePlaybook, deletePlaybook },
  } = useWorkshop();
  const [playbooks, setPlaybooks] = useState<ProjectPlaybook[] | null>(null);
  const [draft, setDraft] = useState<PlaybookDraft | null>(null);
  const [sampleValues, setSampleValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fetchPlaybooksRef = useRef(fetchPlaybooks);
  fetchPlaybooksRef.current = fetchPlaybooks;
  const tRef = useRef(t);
  tRef.current = t;
  const loadSeqRef = useRef(0);

  const reload = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const loaded = await fetchPlaybooksRef.current(projectId);
      if (loadSeqRef.current !== seq) return;
      setPlaybooks(loaded ?? []);
    } catch (err) {
      if (loadSeqRef.current !== seq) return;
      setPlaybooks([]);
      setError(getWorkshopErrorMessage(err, tRef.current('playbooks.loadError')));
    }
  }, [projectId]);

  useEffect(() => {
    setDraft(null);
    setConfirmDeleteId(null);
    void reload();
  }, [reload]);

  const startEdit = (playbook: ProjectPlaybook) => {
    setError(null);
    setSampleValues({});
    setDraft({
      id: playbook.id,
      scope: playbook.projectId === null ? 'global' : 'project',
      originalScope: playbook.projectId === null ? 'global' : 'project',
      slug: playbook.slug,
      title: playbook.title,
      description: playbook.description,
      template: playbook.template,
      tags: playbook.tags.join(', '),
      variables: playbook.variables.map((variable) => ({ ...variable })),
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || draftInvalid) return;
    setBusy(true);
    setError(null);
    const input = {
      projectId: draft.scope === 'global' ? null : projectId,
      slug: draft.slug.trim().toLowerCase(),
      title: draft.title.trim(),
      description: draft.description.trim(),
      template: draft.template,
      tags: draft.tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
      variables: draft.variables
        .filter((variable) => variable.name.trim())
        .map((variable) => ({
          name: variable.name.trim(),
          description: variable.description,
          required: variable.required,
          ...(variable.defaultValue ? { defaultValue: variable.defaultValue } : {}),
        })),
    };
    try {
      if (draft.id) {
        await updatePlaybook(draft.id, input);
      } else {
        await createPlaybook(input);
      }
      setDraft(null);
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('playbooks.saveError')));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (playbook: ProjectPlaybook) => {
    setBusy(true);
    setError(null);
    try {
      await deletePlaybook(playbook.id);
      setConfirmDeleteId(null);
      if (draft?.id === playbook.id) setDraft(null);
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('playbooks.deleteError')));
    } finally {
      setBusy(false);
    }
  };

  const preview = useMemo(() => {
    if (!draft) return '';
    const defaults = new Map(
      draft.variables.map((variable) => [variable.name, variable.defaultValue ?? '']),
    );
    return draft.template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (whole, name: string) => {
      const sample = sampleValues[name];
      if (sample) return sample;
      const fallback = defaults.get(name);
      return fallback ? fallback : whole;
    });
  }, [draft, sampleValues]);

  const templateVars = useMemo(
    () => (draft ? templateVariableNames(draft.template) : []),
    [draft?.template],
  );

  const previewVariableNames = useMemo(() => {
    if (!draft) return [];
    const seen = new Set<string>();
    const names: string[] = [];
    for (const variable of draft.variables) {
      const name = variable.name.trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    for (const name of templateVars) {
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }, [draft?.variables, templateVars]);

  const undeclared = useMemo(() => {
    if (!draft) return [];
    const declared = new Set(draft.variables.map((v) => v.name.trim()).filter(Boolean));
    return templateVars.filter((name) => !declared.has(name));
  }, [draft?.variables, templateVars]);

  const duplicateVariables = useMemo(() => {
    if (!draft) return [];
    const seen = new Set<string>();
    const dupes = new Set<string>();
    for (const variable of draft.variables) {
      const name = variable.name.trim();
      if (!name) continue;
      if (seen.has(name)) dupes.add(name);
      else seen.add(name);
    }
    return [...dupes];
  }, [draft?.variables]);

  const projectPlaybookSlugs = useMemo(() => {
    const slugs = new Set<string>();
    for (const playbook of playbooks ?? []) {
      if (playbook.projectId !== null) slugs.add(playbook.slug);
    }
    return slugs;
  }, [playbooks]);

  const slugReserved = draft
    ? (RESERVED_SLUGS as readonly string[]).includes(draft.slug.trim().toLowerCase())
    : false;
  // Mirror the API SlugSchema: a 24-hex slug would shadow/be shadowed
  // by an ObjectId in id-or-slug resolution.
  const slugHex = draft ? /^[0-9a-f]{24}$/.test(draft.slug.trim().toLowerCase()) : false;
  // A global Playbook with the same slug as a project one shadows it
  // for slug lookup/prompt selection (and is all a restricted Artisan
  // who cannot see the project ever gets).
  const shadowsProjectPlaybook = draft
    ? draft.scope === 'global' &&
      (playbooks ?? []).some(
        (playbook) =>
          playbook.id !== draft.id &&
          playbook.projectId !== null &&
          playbook.slug === draft.slug.trim().toLowerCase(),
      )
    : false;
  const scopeMoved = draft
    ? draft.originalScope !== null && draft.originalScope !== draft.scope
    : false;
  const draftInvalid =
    slugReserved || slugHex || undeclared.length > 0 || duplicateVariables.length > 0;

  const inputClass =
    'w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100';
  const labelClass = 'text-xs font-medium text-stone-300';

  return (
    <section className="space-y-3 rounded-lg border border-sky-800/50 bg-sky-950/20 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-sky-100">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            {t('playbooks.title')}
          </h2>
          <p className="mt-0.5 text-xs text-stone-400">{t('playbooks.description')}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setSampleValues({});
            setDraft({ ...EMPTY_DRAFT, variables: [] });
          }}
          className="inline-flex items-center gap-1 rounded bg-sky-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-600"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {t('playbooks.create')}
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-rose-800/80 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      ) : null}

      {playbooks === null ? (
        <p className="text-xs text-stone-400">{t('playbooks.loading')}</p>
      ) : playbooks.length === 0 ? (
        <p className="rounded-lg border border-stone-800 bg-stone-950/40 p-3 text-xs text-stone-500">
          {t('playbooks.empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {playbooks.map((playbook) => (
            <li
              key={playbook.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-950/60 p-3 text-xs"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-stone-100">{playbook.title}</span>
                  <code className="font-mono text-sky-300">{playbook.slug}</code>
                  <span className="rounded-full border border-stone-700 px-1.5 py-0.5 text-[10px] text-stone-300">
                    {playbook.projectId === null
                      ? t('playbooks.global')
                      : t('playbooks.projectScope')}
                  </span>
                  {playbook.projectId === null && projectPlaybookSlugs.has(playbook.slug) ? (
                    <span
                      title={t('playbooks.shadowWarning')}
                      className="rounded-full border border-amber-700/70 px-1.5 py-0.5 text-[10px] text-amber-300"
                    >
                      {t('playbooks.shadowsProject')}
                    </span>
                  ) : null}
                  {playbook.tags.map((tag) => (
                    <span key={tag} className="rounded bg-stone-800 px-1.5 py-0.5 text-stone-300">
                      {tag}
                    </span>
                  ))}
                </div>
                {playbook.description ? (
                  <p className="mt-0.5 text-stone-400">{playbook.description}</p>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => startEdit(playbook)}
                  className="inline-flex items-center gap-1 rounded border border-stone-700 px-2 py-1 text-stone-200 hover:bg-stone-800"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  {t('playbooks.edit')}
                </button>
                {confirmDeleteId === playbook.id ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(playbook)}
                    className="inline-flex items-center gap-1 rounded border border-rose-700 bg-rose-950/60 px-2 py-1 text-rose-200 hover:bg-rose-900/60 disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    {t('playbooks.confirmDelete')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(playbook.id)}
                    className="inline-flex items-center gap-1 rounded border border-rose-800/70 px-2 py-1 text-rose-300 hover:bg-rose-950/50"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    {t('playbooks.delete')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft ? (
        <form
          onSubmit={handleSubmit}
          className="space-y-3 rounded-lg border border-stone-800 bg-stone-950/60 p-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="playbook-slug" className={labelClass}>
                {t('playbooks.slug')} <span aria-hidden="true">*</span>
              </label>
              <input
                id="playbook-slug"
                required
                pattern="[a-z0-9_-]+"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={draft.slug}
                onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })}
                className={inputClass}
              />
              <span className="text-[11px] text-stone-500">{t('playbooks.slugHint')}</span>
              {slugReserved ? (
                <span role="alert" className="text-[11px] text-rose-300">
                  {t('playbooks.slugReserved')}
                </span>
              ) : null}
              {slugHex ? (
                <span role="alert" className="text-[11px] text-rose-300">
                  {t('playbooks.slugHex')}
                </span>
              ) : null}
              {shadowsProjectPlaybook ? (
                <span role="alert" className="text-[11px] text-amber-300">
                  {t('playbooks.shadowWarning')}
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="playbook-title" className={labelClass}>
                {t('playbooks.playbookTitle')} <span aria-hidden="true">*</span>
              </label>
              <input
                id="playbook-title"
                required
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="playbook-scope" className={labelClass}>
                {t('playbooks.scope')}
              </label>
              <select
                id="playbook-scope"
                value={draft.scope}
                onChange={(e) =>
                  setDraft({ ...draft, scope: e.target.value as PlaybookDraft['scope'] })
                }
                className={inputClass}
              >
                <option value="project">{t('playbooks.projectScope')}</option>
                <option value="global">{t('playbooks.global')}</option>
              </select>
              {scopeMoved ? (
                <span role="alert" className="text-[11px] text-amber-300">
                  {t('playbooks.moveWarning')}
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="playbook-tags" className={labelClass}>
                {t('playbooks.tags')}
              </label>
              <input
                id="playbook-tags"
                value={draft.tags}
                onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
                className={inputClass}
              />
              <span className="text-[11px] text-stone-500">{t('playbooks.tagsHint')}</span>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="playbook-description" className={labelClass}>
              {t('playbooks.descriptionLabel')}
            </label>
            <input
              id="playbook-description"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="playbook-template" className={labelClass}>
              {t('playbooks.template')} <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="playbook-template"
              required
              rows={5}
              spellCheck={false}
              value={draft.template}
              onChange={(e) => setDraft({ ...draft, template: e.target.value })}
              className={`${inputClass} font-mono text-xs`}
            />
            <span className="text-[11px] text-stone-500">{t('playbooks.templateHint')}</span>
            {undeclared.length > 0 ? (
              <span role="alert" className="text-[11px] text-rose-300">
                {t('playbooks.undeclaredVariables', { names: undeclared.join(', ') })}
              </span>
            ) : null}
            {duplicateVariables.length > 0 ? (
              <span role="alert" className="text-[11px] text-rose-300">
                {t('playbooks.duplicateVariables', { names: duplicateVariables.join(', ') })}
              </span>
            ) : null}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wider text-stone-400">
              {t('playbooks.variables')}
            </legend>
            {draft.variables.map((variable, index) => (
              <div
                key={index}
                className="grid grid-cols-1 items-end gap-2 rounded border border-stone-800 p-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]"
              >
                <div className="flex flex-col gap-1">
                  <label htmlFor={`playbook-var-name-${index}`} className={labelClass}>
                    {t('playbooks.variableName')}
                  </label>
                  <input
                    id={`playbook-var-name-${index}`}
                    pattern="[a-zA-Z0-9_]+"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={variable.name}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        variables: draft.variables.map((v, i) =>
                          i === index ? { ...v, name: e.target.value } : v,
                        ),
                      })
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`playbook-var-desc-${index}`} className={labelClass}>
                    {t('playbooks.variableDescription')}
                  </label>
                  <input
                    id={`playbook-var-desc-${index}`}
                    value={variable.description}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        variables: draft.variables.map((v, i) =>
                          i === index ? { ...v, description: e.target.value } : v,
                        ),
                      })
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`playbook-var-default-${index}`} className={labelClass}>
                    {t('playbooks.defaultValue')}
                  </label>
                  <input
                    id={`playbook-var-default-${index}`}
                    value={variable.defaultValue ?? ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        variables: draft.variables.map((v, i) =>
                          i === index ? { ...v, defaultValue: e.target.value } : v,
                        ),
                      })
                    }
                    className={inputClass}
                  />
                </div>
                <label className="flex items-center gap-1.5 pb-2 text-xs text-stone-200">
                  <input
                    type="checkbox"
                    checked={variable.required}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        variables: draft.variables.map((v, i) =>
                          i === index ? { ...v, required: e.target.checked } : v,
                        ),
                      })
                    }
                    className="h-4 w-4 accent-amber-500"
                  />
                  {t('playbooks.required')}
                </label>
                <button
                  type="button"
                  aria-label={`${t('playbooks.removeVariable')} ${variable.name || index + 1}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      variables: draft.variables.filter((_, i) => i !== index),
                    })
                  }
                  className="mb-1 rounded border border-rose-800/70 px-2 py-1.5 text-xs text-rose-300 hover:bg-rose-950/50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  variables: [
                    ...draft.variables,
                    { name: '', description: '', required: false, defaultValue: '' },
                  ],
                })
              }
              className="inline-flex items-center gap-1 rounded border border-stone-700 px-2.5 py-1.5 text-xs text-stone-200 hover:bg-stone-800"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {t('playbooks.addVariable')}
            </button>
          </fieldset>

          <div className="space-y-2 rounded-lg border border-sky-800/50 bg-sky-950/30 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-200">
              {t('playbooks.preview')}
            </h3>
            <p className="text-[11px] text-stone-400">{t('playbooks.previewHint')}</p>
            {previewVariableNames.length > 0 ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {previewVariableNames.map((name) => (
                  <div key={name} className="flex flex-col gap-1">
                    <label htmlFor={`playbook-sample-${name}`} className={labelClass}>
                      {t('playbooks.sampleValue', { name })}
                    </label>
                    <input
                      id={`playbook-sample-${name}`}
                      value={sampleValues[name] ?? ''}
                      onChange={(e) =>
                        setSampleValues((prev) => ({ ...prev, [name]: e.target.value }))
                      }
                      className={inputClass}
                    />
                  </div>
                ))}
              </div>
            ) : null}
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-stone-950 p-3 font-mono text-xs text-stone-100">
              {preview}
            </pre>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300"
            >
              {t('playbooks.cancelEdit')}
            </button>
            <button
              type="submit"
              disabled={busy || draftInvalid}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('playbooks.save')}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

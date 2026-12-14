import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RESERVED_SLUGS,
  validateBlueprintDefinition,
  type BlueprintTaskNode,
  type PlaybookVariable,
  type TaskBlueprint,
} from '@kobo/shared';
import { Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { useWorkshop } from '../workspace/WorkshopContext';
import { WideModalDialog } from './ModalDialog';

/** Plain-text `{{variable}}` interpolation for previews (never raw HTML). */
export function interpolateTemplate(
  template: string,
  values: Record<string, string>,
  variables: PlaybookVariable[],
): string {
  const defaults = new Map(variables.map((v) => [v.name, v.defaultValue ?? '']));
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (whole, name: string) => {
    const value = values[name]?.trim() ? values[name] : defaults.get(name);
    return value ? value : whole;
  });
}

/** Dependency-first node order (Kahn, stable); cycles keep stored order. */
export function topoSortNodes(nodes: BlueprintTaskNode[]): BlueprintTaskNode[] {
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, BlueprintTaskNode[]>();
  for (const node of nodes) {
    indegree.set(node.key, 0);
  }
  for (const node of nodes) {
    for (const dep of node.dependsOnKeys) {
      if (!byKey.has(dep)) continue;
      indegree.set(node.key, (indegree.get(node.key) ?? 0) + 1);
      const list = dependents.get(dep);
      if (list) list.push(node);
      else dependents.set(dep, [node]);
    }
  }
  const queue = nodes.filter((node) => indegree.get(node.key) === 0);
  const sorted: BlueprintTaskNode[] = [];
  let head = 0;
  while (head < queue.length) {
    const node = queue[head++];
    sorted.push(node);
    const children = dependents.get(node.key);
    if (!children) continue;
    for (const candidate of children) {
      const next = (indegree.get(candidate.key) ?? 0) - 1;
      indegree.set(candidate.key, next);
      if (next === 0) queue.push(candidate);
    }
  }
  return sorted.length === nodes.length ? sorted : nodes;
}

export function missingRequiredVariables(
  variables: PlaybookVariable[],
  values: Record<string, string>,
): string[] {
  return variables
    .filter((v) => v.required && !values[v.name]?.trim() && !v.defaultValue?.trim())
    .map((v) => v.name);
}

export function BlueprintVariableInputs({
  idPrefix,
  variables,
  values,
  onChange,
  disabled,
}: {
  idPrefix: string;
  variables: PlaybookVariable[];
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (variables.length === 0) {
    return <p className="text-xs text-stone-500">{t('blueprints.noVariables')}</p>;
  }
  const inputClass =
    'w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 disabled:opacity-50';
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {variables.map((variable) => (
        <div key={variable.name} className="flex flex-col gap-1">
          <label
            htmlFor={`${idPrefix}-${variable.name}`}
            className="text-xs font-medium text-stone-300"
          >
            {variable.name}
            {variable.required ? (
              <span className="text-amber-300"> ({t('blueprints.required')})</span>
            ) : null}
          </label>
          <input
            id={`${idPrefix}-${variable.name}`}
            value={values[variable.name] ?? ''}
            placeholder={variable.defaultValue ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ ...values, [variable.name]: e.target.value })}
            className={inputClass}
          />
          {variable.description ? (
            <span className="text-[11px] text-stone-500">{variable.description}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

interface BlueprintDraft {
  id: string | null;
  scope: 'project' | 'global';
  slug: string;
  name: string;
  description: string;
  createParentWrapper: boolean;
  variables: PlaybookVariable[];
  nodesJson: string;
}

const EXAMPLE_NODES: BlueprintTaskNode[] = [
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
  {
    key: 'implement',
    title: 'Implement {{feature}}',
    description: '',
    priority: 1,
    tags: [],
    requiredCapabilities: [],
    preferredCapabilities: [],
    routingMode: 'strict',
    requireReview: false,
    budgetUsd: null,
    dependsOnKeys: ['design'],
    reviewChecklist: [],
  },
];

/**
 * Blueprints modal: instantiate a Blueprint into the active Project
 * (variable inputs, plain-text interpolated chain preview) plus
 * Foreman management (create/edit/delete; nodes edited as JSON with
 * shared structural validation before submit). Viewer credentials
 * are read-only here.
 */
export function BlueprintsModal() {
  const { t } = useTranslation();
  const {
    state: { activeModal, activeProject, credentialKind },
    actions,
  } = useWorkshop();
  // Actions change identity on task updates (e.g. instantiate upserts
  // Tasks); a ref keeps reload/effects from wiping notices and drafts.
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const { closeModal } = actions;
  const open = activeModal === 'blueprints';
  const readOnly = credentialKind === 'viewer';
  const projectId = activeProject?.id ?? '';

  const [blueprints, setBlueprints] = useState<TaskBlueprint[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [titlePrefix, setTitlePrefix] = useState('');
  const [draft, setDraft] = useState<BlueprintDraft | null>(null);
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
      const loaded = await actionsRef.current.fetchBlueprints(projectId);
      if (seq !== reloadSeqRef.current) return;
      setBlueprints(loaded ?? []);
    } catch (err) {
      if (seq !== reloadSeqRef.current) return;
      setBlueprints([]);
      setError(getWorkshopErrorMessage(err, tRef.current('blueprints.loadError')));
    }
  }, [projectId]);

  // Reset only on the closed -> open transition. A Project switch
  // while open reloads the list but keeps the draft/selection/values
  // (with a warning, since instantiate and project-scoped saves now
  // target the current Project); a language switch changes nothing.
  const wasOpenRef = useRef(false);
  const prevProjectIdRef = useRef(projectId);
  const hasDraftOrSelectionRef = useRef(false);
  hasDraftOrSelectionRef.current = Boolean(draft || selectedId);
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
      setSelectedId(null);
      setValues({});
      setTitlePrefix('');
      setConfirmDeleteId(null);
      setProjectSwitchNotice(false);
      setBlueprints(null);
      void reload();
    } else if (prevProjectId !== projectId) {
      if (hasDraftOrSelectionRef.current) setProjectSwitchNotice(true);
      void reload();
    }
  }, [open, projectId, reload]);

  const selected = useMemo(
    () => (blueprints ?? []).find((bp) => bp.id === selectedId) ?? null,
    [blueprints, selectedId],
  );
  const blueprintChainById = useMemo(
    () =>
      new Map(
        (blueprints ?? []).map((bp) => [
          bp.id,
          topoSortNodes(bp.nodes)
            .map((node) => node.key)
            .join(' → '),
        ]),
      ),
    [blueprints],
  );
  const selectedSortedNodes = useMemo(
    () => (selected ? topoSortNodes(selected.nodes) : []),
    [selected],
  );

  const selectBlueprint = (blueprint: TaskBlueprint) => {
    setSelectedId(blueprint.id);
    setValues({});
    setTitlePrefix('');
    setNotice(null);
    setError(null);
  };

  const missing = selected ? missingRequiredVariables(selected.variables, values) : [];

  const handleInstantiate = async () => {
    if (!selected || missing.length > 0 || readOnly) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await actionsRef.current.instantiateBlueprint(selected.id, {
        projectId,
        variables: Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim())),
        ...(titlePrefix.trim() ? { titlePrefix: titlePrefix.trim() } : {}),
      });
      setProjectSwitchNotice(false);
      setNotice(
        result.parentTask
          ? t('blueprints.successParent', { count: result.tasks.length })
          : t('blueprints.success', { count: result.tasks.length }),
      );
    } catch (err) {
      // e.g. an Artisan key without tasks:create: surface the API text.
      setError(getWorkshopErrorMessage(err, t('blueprints.instantiateError')));
    } finally {
      setBusy(false);
    }
  };

  const startCreate = () => {
    setError(null);
    setDraft({
      id: null,
      scope: 'project',
      slug: '',
      name: '',
      description: '',
      createParentWrapper: false,
      variables: [{ name: 'feature', description: '', required: true }],
      nodesJson: JSON.stringify(EXAMPLE_NODES, null, 2),
    });
  };

  const startEdit = (blueprint: TaskBlueprint) => {
    setError(null);
    setDraft({
      id: blueprint.id,
      scope: blueprint.projectId === null ? 'global' : 'project',
      slug: blueprint.slug,
      name: blueprint.name,
      description: blueprint.description,
      createParentWrapper: blueprint.createParentWrapper,
      variables: blueprint.variables.map((v) => ({ ...v })),
      nodesJson: JSON.stringify(blueprint.nodes, null, 2),
    });
  };

  const draftNodesJson = draft?.nodesJson ?? null;
  const draftVariables = draft?.variables ?? null;
  const draftNodes = useMemo((): {
    nodes: BlueprintTaskNode[] | null;
    /** i18n key suffix under `blueprints.` for local validation, or a
     * raw message (JSON.parse / shared definition validation). */
    problem: string | null;
    problemIsKey?: boolean;
  } => {
    if (draftNodesJson === null || draftVariables === null) return { nodes: null, problem: null };
    let parsed: unknown;
    try {
      parsed = JSON.parse(draftNodesJson);
    } catch (err) {
      return { nodes: null, problem: err instanceof Error ? err.message : String(err) };
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { nodes: null, problem: 'nodesJsonNotArray', problemIsKey: true };
    }
    const nodes = parsed as BlueprintTaskNode[];
    const shapeOk = nodes.every(
      (node) =>
        node &&
        typeof node.key === 'string' &&
        typeof node.title === 'string' &&
        Array.isArray(node.dependsOnKeys ?? []),
    );
    if (!shapeOk) return { nodes: null, problem: 'nodesJsonNodeShape', problemIsKey: true };
    const normalized = nodes.map((node) => ({
      ...node,
      description: node.description ?? '',
      dependsOnKeys: node.dependsOnKeys ?? [],
    }));
    const problem = validateBlueprintDefinition(
      normalized,
      draftVariables.filter((v) => v.name.trim()),
    );
    return { nodes: normalized, problem };
  }, [draftNodesJson, draftVariables]);

  const draftSortedNodes = useMemo(
    () => (draftNodes.nodes && !draftNodes.problem ? topoSortNodes(draftNodes.nodes) : []),
    [draftNodes],
  );

  const slugReserved = draft
    ? (RESERVED_SLUGS as readonly string[]).includes(draft.slug.trim().toLowerCase())
    : false;
  // Mirror the API SlugSchema: a 24-hex slug would shadow/be shadowed
  // by an ObjectId in id-or-slug resolution.
  const slugHex = draft ? /^[0-9a-f]{24}$/.test(draft.slug.trim().toLowerCase()) : false;
  const draftInvalid =
    !draft || slugReserved || slugHex || draftNodes.problem !== null || !draftNodes.nodes;

  const handleSaveDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft || draftInvalid || !draftNodes.nodes) return;
    setBusy(true);
    setError(null);
    const input = {
      projectId: draft.scope === 'global' ? null : projectId,
      slug: draft.slug.trim().toLowerCase(),
      name: draft.name.trim(),
      description: draft.description.trim(),
      variables: draft.variables
        .filter((v) => v.name.trim())
        .map((v) => ({
          name: v.name.trim(),
          description: v.description,
          required: v.required,
          ...(v.defaultValue ? { defaultValue: v.defaultValue } : {}),
        })),
      nodes: draftNodes.nodes,
      createParentWrapper: draft.createParentWrapper,
    };
    try {
      if (draft.id) {
        await actionsRef.current.updateBlueprint(draft.id, input);
      } else {
        await actionsRef.current.createBlueprint(input);
      }
      setDraft(null);
      setProjectSwitchNotice(false);
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('blueprints.saveError')));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (blueprint: TaskBlueprint) => {
    setBusy(true);
    setError(null);
    try {
      await actionsRef.current.deleteBlueprint(blueprint.id);
      setConfirmDeleteId(null);
      if (selectedId === blueprint.id) setSelectedId(null);
      if (draft?.id === blueprint.id) setDraft(null);
      await reload();
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('blueprints.deleteError')));
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100';
  const labelClass = 'text-xs font-medium text-stone-300';

  return (
    <WideModalDialog open={open} title={t('blueprints.title')} onClose={closeModal}>
      <div className="space-y-4">
        <p className="text-xs text-stone-400">{t('blueprints.description')}</p>
        {readOnly ? (
          <p
            role="status"
            className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
          >
            {t('blueprints.readOnly')}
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
            {t('blueprints.projectChanged')}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-amber-100">
            <Layers className="h-4 w-4" aria-hidden="true" />
            {t('blueprints.newFromBlueprint')}
          </h2>
          {!readOnly ? (
            <button
              type="button"
              onClick={startCreate}
              className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-stone-950 hover:bg-amber-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {t('blueprints.create')}
            </button>
          ) : null}
        </div>

        {blueprints === null ? (
          <p className="text-xs text-stone-400">{t('blueprints.loading')}</p>
        ) : blueprints.length === 0 ? (
          <p className="rounded-lg border border-stone-800 bg-stone-950/40 p-3 text-xs text-stone-500">
            {t('blueprints.empty')}
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {blueprints.map((blueprint) => (
              <li
                key={blueprint.id}
                className={`rounded-lg border p-3 text-xs ${
                  selectedId === blueprint.id
                    ? 'border-amber-500 bg-amber-950/30'
                    : 'border-stone-800 bg-stone-950/60'
                }`}
              >
                <button
                  type="button"
                  aria-pressed={selectedId === blueprint.id}
                  onClick={() => selectBlueprint(blueprint)}
                  className="block w-full text-left focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-stone-100">{blueprint.name}</span>
                    <code className="font-mono text-amber-300">{blueprint.slug}</code>
                    <span className="rounded-full border border-stone-700 px-1.5 py-0.5 text-[10px] text-stone-300">
                      {blueprint.projectId === null
                        ? t('blueprints.global')
                        : t('blueprints.projectScope')}
                    </span>
                    <span className="text-stone-400">
                      {t('blueprints.nodeCount', { count: blueprint.nodes.length })}
                    </span>
                  </span>
                  {blueprint.description ? (
                    <span className="mt-1 block text-stone-400">{blueprint.description}</span>
                  ) : null}
                  <span className="mt-1 block font-mono text-[11px] text-stone-500">
                    {blueprintChainById.get(blueprint.id) ?? ''}
                  </span>
                </button>
                {!readOnly ? (
                  <span className="mt-2 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(blueprint)}
                      className="inline-flex items-center gap-1 rounded border border-stone-700 px-2 py-1 text-stone-200 hover:bg-stone-800"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      {t('blueprints.edit')}
                    </button>
                    {confirmDeleteId === blueprint.id ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(blueprint)}
                        className="inline-flex items-center gap-1 rounded border border-rose-700 bg-rose-950/60 px-2 py-1 text-rose-200 hover:bg-rose-900/60 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        {t('blueprints.confirmDelete')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(blueprint.id)}
                        className="inline-flex items-center gap-1 rounded border border-rose-800/70 px-2 py-1 text-rose-300 hover:bg-rose-950/50"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        {t('blueprints.delete')}
                      </button>
                    )}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {selected ? (
          <section className="space-y-3 rounded-lg border border-stone-800 bg-stone-950/60 p-3">
            <h3 className="text-sm font-semibold text-stone-100">{selected.name}</h3>
            {selected.createParentWrapper ? (
              <p className="text-xs text-stone-400">{t('blueprints.wrapperNote')}</p>
            ) : null}
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                {t('blueprints.variables')}
              </h4>
              <BlueprintVariableInputs
                idPrefix="blueprint-var"
                variables={selected.variables}
                values={values}
                onChange={setValues}
                disabled={readOnly}
              />
              {missing.length > 0 ? (
                <p role="alert" className="text-[11px] text-rose-300">
                  {missing.map((name) => t('blueprints.variableRequired', { name })).join('; ')}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="blueprint-title-prefix" className={labelClass}>
                {t('blueprints.titlePrefix')}
              </label>
              <input
                id="blueprint-title-prefix"
                value={titlePrefix}
                maxLength={80}
                disabled={readOnly}
                onChange={(e) => setTitlePrefix(e.target.value)}
                className={inputClass}
              />
              <span className="text-[11px] text-stone-500">{t('blueprints.titlePrefixHint')}</span>
            </div>
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                {t('blueprints.chainPreview')}
              </h4>
              <ol className="space-y-1">
                {selectedSortedNodes.map((node, index) => (
                  <li key={node.key} className="flex flex-wrap items-baseline gap-2 text-xs">
                    <span className="font-mono text-stone-500">{index + 1}.</span>
                    <code className="font-mono text-amber-300">{node.key}</code>
                    <span className="text-stone-100">
                      {titlePrefix.trim() ? `${titlePrefix.trim()} ` : ''}
                      {interpolateTemplate(node.title, values, selected.variables)}
                    </span>
                    {node.dependsOnKeys.length > 0 ? (
                      <span className="text-stone-500">
                        {t('blueprints.dependsOn', { keys: node.dependsOnKeys.join(', ') })}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
            <div className="sticky bottom-0 z-10 flex justify-end gap-2 border-t border-stone-800 bg-stone-900 py-2">
              <button
                type="button"
                disabled={busy || readOnly || missing.length > 0}
                onClick={() => void handleInstantiate()}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t('blueprints.instantiate')}
              </button>
            </div>
          </section>
        ) : blueprints && blueprints.length > 0 ? (
          <p className="text-xs text-stone-500">{t('blueprints.selectPrompt')}</p>
        ) : null}

        {draft && !readOnly ? (
          <form
            onSubmit={handleSaveDraft}
            className="space-y-3 rounded-lg border border-amber-800/50 bg-amber-950/20 p-3"
          >
            <h3 className="text-sm font-semibold text-amber-100">{t('blueprints.manage')}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="blueprint-name" className={labelClass}>
                  {t('blueprints.name')} *
                </label>
                <input
                  id="blueprint-name"
                  required
                  maxLength={160}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="blueprint-slug" className={labelClass}>
                  {t('blueprints.slug')} *
                </label>
                <input
                  id="blueprint-slug"
                  required
                  pattern="[a-z0-9_-]+"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={draft.slug}
                  onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })}
                  className={inputClass}
                />
                <span className="text-[11px] text-stone-500">{t('blueprints.slugHint')}</span>
                {slugReserved ? (
                  <span role="alert" className="text-[11px] text-rose-300">
                    {t('blueprints.slugReserved')}
                  </span>
                ) : null}
                {slugHex ? (
                  <span role="alert" className="text-[11px] text-rose-300">
                    {t('blueprints.slugHex')}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="blueprint-scope" className={labelClass}>
                  {t('blueprints.scope')}
                </label>
                <select
                  id="blueprint-scope"
                  value={draft.scope}
                  onChange={(e) =>
                    setDraft({ ...draft, scope: e.target.value as BlueprintDraft['scope'] })
                  }
                  className={inputClass}
                >
                  <option value="project">{t('blueprints.projectScope')}</option>
                  <option value="global">{t('blueprints.global')}</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="blueprint-description" className={labelClass}>
                  {t('blueprints.descriptionLabel')}
                </label>
                <input
                  id="blueprint-description"
                  maxLength={1000}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>
            <label className="flex items-center gap-2.5 text-sm text-stone-200">
              <input
                type="checkbox"
                checked={draft.createParentWrapper}
                onChange={(e) => setDraft({ ...draft, createParentWrapper: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-amber-500"
              />
              {t('blueprints.createParentWrapper')}
            </label>

            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                {t('blueprints.variables')}
              </legend>
              {draft.variables.map((variable, index) => (
                <div
                  key={index}
                  className="grid grid-cols-1 items-end gap-2 rounded border border-stone-800 p-2 sm:grid-cols-[1fr_1fr_1fr_auto_auto]"
                >
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`blueprint-draft-var-name-${index}`} className={labelClass}>
                      {t('blueprints.variableName')}
                    </label>
                    <input
                      id={`blueprint-draft-var-name-${index}`}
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
                    <label htmlFor={`blueprint-draft-var-desc-${index}`} className={labelClass}>
                      {t('blueprints.variableDescription')}
                    </label>
                    <input
                      id={`blueprint-draft-var-desc-${index}`}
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
                    <label htmlFor={`blueprint-draft-var-default-${index}`} className={labelClass}>
                      {t('blueprints.defaultValue')}
                    </label>
                    <input
                      id={`blueprint-draft-var-default-${index}`}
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
                    {t('blueprints.required')}
                  </label>
                  <button
                    type="button"
                    aria-label={`${t('blueprints.removeVariable')} ${variable.name || index + 1}`}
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
                {t('blueprints.addVariable')}
              </button>
            </fieldset>

            <div className="flex flex-col gap-1">
              <label htmlFor="blueprint-nodes-json" className={labelClass}>
                {t('blueprints.nodesJson')} *
              </label>
              <textarea
                id="blueprint-nodes-json"
                required
                rows={12}
                spellCheck={false}
                value={draft.nodesJson}
                onChange={(e) => setDraft({ ...draft, nodesJson: e.target.value })}
                className={`${inputClass} font-mono text-xs`}
              />
              <span className="text-[11px] text-stone-500">{t('blueprints.nodesJsonHint')}</span>
              {draftNodes.problem ? (
                <span role="alert" className="text-[11px] text-rose-300">
                  {t('blueprints.nodesJsonInvalid', {
                    message: draftNodes.problemIsKey
                      ? t(`blueprints.${draftNodes.problem}`)
                      : draftNodes.problem,
                  })}
                </span>
              ) : null}
            </div>

            {draftNodes.nodes && !draftNodes.problem ? (
              <div className="space-y-1.5 rounded-lg border border-stone-800 bg-stone-950/60 p-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  {t('blueprints.preview')}
                </h4>
                <ol className="space-y-1">
                  {draftSortedNodes.map((node, index) => (
                    <li key={node.key} className="flex flex-wrap items-baseline gap-2 text-xs">
                      <span className="font-mono text-stone-500">{index + 1}.</span>
                      <code className="font-mono text-amber-300">{node.key}</code>
                      <span className="text-stone-100">
                        {interpolateTemplate(node.title, {}, draft.variables)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            <div className="sticky bottom-0 z-10 flex justify-end gap-2 border-t border-stone-800 bg-stone-900 py-2">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-lg border border-stone-700 px-3.5 py-2 text-sm text-stone-300"
              >
                {t('blueprints.cancelEdit')}
              </button>
              <button
                type="submit"
                disabled={busy || draftInvalid}
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t('blueprints.save')}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </WideModalDialog>
  );
}

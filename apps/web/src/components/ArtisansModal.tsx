import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ARTISAN_ACCESSORIES,
  ARTISAN_SCOPES,
  DEFAULT_ARTISAN_SCOPES,
  HAIR_STYLES,
  RESERVED_ARTISAN_HANDLES,
  SKIN_TONES,
  SPRITE_ARCHETYPES,
  type Artisan,
  type ArtisanScope,
  type Project,
  type ArtisanAccessory,
  type HairStyle,
  type SkinTone,
  type SpriteArchetype,
  type SpriteConfig,
  type UpdateArtisanInput,
} from '@kobo/shared';
import { KeyRound, Shield, ShieldOff, Users } from 'lucide-react';
import { getWorkshopErrorMessage } from '../api/transport';
import { ArtisanPortrait } from './ArtisanPortrait';
import { ArtisanSlotBar } from './ArtisanSlotBar';
import { WideModalDialog } from './ModalDialog';

interface ArtisansModalProps {
  open: boolean;
  artisans: Artisan[];
  projects?: Project[];
  onClose: () => void;
  onCreateArtisan: (input: {
    handle: string;
    name: string;
    capabilities: string[];
    spriteConfig: SpriteConfig;
  }) => Promise<void>;
  onRotateKey: (id: string) => Promise<string | null>;
  onRevokeKey: (id: string) => Promise<void>;
  onUpdateArtisan?: (id: string, input: UpdateArtisanInput) => Promise<void>;
  onSelectTask?: (taskId: string) => void;
}

const PRESENCE_STYLES = {
  idle: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60',
  working: 'bg-sky-950/70 text-sky-300 border-sky-700/60',
  offline: 'bg-stone-800 text-stone-400 border-stone-700',
};

const SCOPE_DESCRIPTION_KEYS: Record<ArtisanScope, string> = {
  'tasks:read': 'artisan.rbac.scopeDescriptions.tasksRead',
  'tasks:claim': 'artisan.rbac.scopeDescriptions.tasksClaim',
  'tasks:write': 'artisan.rbac.scopeDescriptions.tasksWrite',
  'tasks:create': 'artisan.rbac.scopeDescriptions.tasksCreate',
  'handoffs:write': 'artisan.rbac.scopeDescriptions.handoffsWrite',
  'prompts:read': 'artisan.rbac.scopeDescriptions.promptsRead',
  'telemetry:read': 'artisan.rbac.scopeDescriptions.telemetryRead',
};

const SCOPE_PRESETS: { id: string; labelKey: string; scopes: ArtisanScope[] }[] = [
  { id: 'worker', labelKey: 'artisan.rbac.presets.worker', scopes: [...DEFAULT_ARTISAN_SCOPES] },
  {
    id: 'planner',
    labelKey: 'artisan.rbac.presets.planner',
    scopes: [...DEFAULT_ARTISAN_SCOPES, 'tasks:create', 'telemetry:read'],
  },
  {
    id: 'readOnly',
    labelKey: 'artisan.rbac.presets.readOnly',
    scopes: ['tasks:read', 'prompts:read', 'telemetry:read'],
  },
];

/**
 * Access & Scopes editor for one Artisan. `scopes: []` means no scopes
 * and `allowedProjectIds: null` (all Projects) is kept distinct from
 * `[]` (no Projects) throughout the draft state and the PATCH payload.
 */
function ArtisanAccessSection({
  artisan,
  projects,
  onUpdateArtisan,
}: {
  artisan: Artisan;
  projects: Project[];
  onUpdateArtisan?: (id: string, input: UpdateArtisanInput) => Promise<void>;
}) {
  const { t } = useTranslation();
  // Slim DTO (non-Foreman view of another Artisan): grants are omitted,
  // not empty. Editing from omitted fields would wipe the real grant,
  // so render a read-only note instead of the editor.
  const isSlim = artisan.scopes === undefined || artisan.allowedProjectIds === undefined;
  const [scopes, setScopes] = useState<ArtisanScope[]>([...(artisan.scopes ?? [])]);
  const [allProjects, setAllProjects] = useState(artisan.allowedProjectIds === null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>(
    artisan.allowedProjectIds ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const toggleScope = (scope: ArtisanScope, checked: boolean) => {
    setSaved(false);
    setScopes((prev) =>
      checked
        ? ARTISAN_SCOPES.filter((s) => s === scope || prev.includes(s))
        : prev.filter((s) => s !== scope),
    );
  };
  const toggleProject = (projectId: string, checked: boolean) => {
    setSaved(false);
    setSelectedProjectIds((prev) =>
      checked ? [...prev, projectId] : prev.filter((id) => id !== projectId),
    );
  };

  const scopesChanged =
    scopes.length !== (artisan.scopes ?? []).length ||
    scopes.some((scope) => !(artisan.scopes ?? []).includes(scope));
  const initialAllowed = artisan.allowedProjectIds ?? null;
  const draftAllowed = allProjects ? null : selectedProjectIds;
  const allowedChanged =
    (initialAllowed === null) !== (draftAllowed === null) ||
    (initialAllowed !== null &&
      draftAllowed !== null &&
      (initialAllowed.length !== draftAllowed.length ||
        draftAllowed.some((id) => !initialAllowed.includes(id))));
  const hasChanges = scopesChanged || allowedChanged;

  const handleSave = async () => {
    if (!onUpdateArtisan || isSlim || !hasChanges) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      // Send only changed fields: the DTO carries *effective* scopes,
      // so always sending them would freeze legacy defaults into an
      // explicit grant when the Foreman only meant to edit projects.
      await onUpdateArtisan(artisan.id, {
        ...(scopesChanged ? { scopes } : {}),
        ...(allowedChanged ? { allowedProjectIds: draftAllowed } : {}),
      });
      setSaved(true);
    } catch (err) {
      setError(getWorkshopErrorMessage(err, t('artisan.rbac.saveError')));
    } finally {
      setBusy(false);
    }
  };

  if (isSlim) {
    return (
      <div className="w-full rounded-lg border border-stone-800 bg-stone-950/40 p-3 text-xs text-stone-400">
        <p className="font-semibold text-stone-200">
          {t('artisan.rbac.title')} — @{artisan.handle}: {t('artisan.rbac.restricted')}
        </p>
        <p className="mt-0.5">{t('artisan.rbac.restrictedHint')}</p>
      </div>
    );
  }

  const checkboxClass = 'h-4 w-4 shrink-0 accent-amber-500';
  return (
    <div className="w-full space-y-3 rounded-lg border border-amber-800/50 bg-amber-950/20 p-3">
      <div>
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-amber-100">
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          {t('artisan.rbac.title')} — @{artisan.handle}
        </h3>
        <p className="mt-0.5 text-[11px] text-stone-400">{t('artisan.rbac.description')}</p>
      </div>

      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={t('artisan.rbac.scopes')}
      >
        {SCOPE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => {
              setSaved(false);
              setScopes([...preset.scopes]);
            }}
            className="rounded-full border border-amber-700/70 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/50"
          >
            {t(preset.labelKey)}
          </button>
        ))}
      </div>

      <fieldset>
        <legend className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          {t('artisan.rbac.scopes')}
        </legend>
        <div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {ARTISAN_SCOPES.map((scope) => (
            <label key={scope} className="flex items-center gap-2 text-xs text-stone-200">
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={(e) => toggleScope(scope, e.target.checked)}
                className={checkboxClass}
              />
              <code className="font-mono text-amber-300">{scope}</code>
              <span className="text-stone-400">{t(SCOPE_DESCRIPTION_KEYS[scope])}</span>
            </label>
          ))}
        </div>
        {scopes.length === 0 ? (
          <p role="alert" className="mt-1.5 text-[11px] text-rose-300">
            {t('artisan.rbac.noScopes')}
          </p>
        ) : null}
      </fieldset>

      <fieldset>
        <legend className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          {t('artisan.rbac.allowedProjects')}
        </legend>
        <div className="mt-1.5 space-y-1.5">
          <label className="flex items-center gap-2 text-xs text-stone-200">
            <input
              type="radio"
              name={`allowed-projects-${artisan.id}`}
              checked={allProjects}
              onChange={() => {
                setSaved(false);
                setAllProjects(true);
              }}
              className={checkboxClass}
            />
            {t('artisan.rbac.allProjects')}
          </label>
          <label className="flex items-center gap-2 text-xs text-stone-200">
            <input
              type="radio"
              name={`allowed-projects-${artisan.id}`}
              checked={!allProjects}
              onChange={() => {
                setSaved(false);
                setAllProjects(false);
              }}
              className={checkboxClass}
            />
            {t('artisan.rbac.specificProjects')}
          </label>
          {!allProjects ? (
            <div className="ml-6 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {projects.map((project) => (
                <label key={project.id} className="flex items-center gap-2 text-xs text-stone-200">
                  <input
                    type="checkbox"
                    checked={selectedProjectIds.includes(project.id)}
                    onChange={(e) => toggleProject(project.id, e.target.checked)}
                    className={checkboxClass}
                  />
                  <span>{project.name}</span>
                  <code className="font-mono text-stone-500">{project.slug}</code>
                </label>
              ))}
              {selectedProjectIds.length === 0 ? (
                <p role="alert" className="text-[11px] text-rose-300 sm:col-span-2">
                  {t('artisan.rbac.noProjects')}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </fieldset>

      {error ? (
        <div
          role="alert"
          className="rounded border border-rose-800/80 bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          {error}
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {saved ? (
          <span role="status" className="text-[11px] text-emerald-300">
            {t('artisan.rbac.saved')}
          </span>
        ) : null}
        {!hasChanges && !saved ? (
          <span className="text-[11px] text-stone-500">{t('artisan.rbac.noChanges')}</span>
        ) : null}
        <button
          type="button"
          disabled={busy || !onUpdateArtisan || !hasChanges}
          onClick={() => void handleSave()}
          className="rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t('artisan.rbac.save')}
        </button>
      </div>
    </div>
  );
}

export function ArtisansModal({
  open,
  artisans,
  projects = [],
  onClose,
  onCreateArtisan,
  onRotateKey,
  onRevokeKey,
  onUpdateArtisan,
  onSelectTask,
}: ArtisansModalProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const [handle, setHandle] = useState('');
  const [name, setName] = useState('');
  const [capabilities, setCapabilities] = useState('');
  const [archetype, setArchetype] = useState<SpriteArchetype>('blacksmith');
  const [primaryColor, setPrimaryColor] = useState('#c2410c');
  const [accentColor, setAccentColor] = useState('#fbbf24');
  const [skinTone, setSkinTone] = useState<SkinTone | ''>('');
  const [hairStyle, setHairStyle] = useState<HairStyle | ''>('');
  const [hairColor, setHairColor] = useState('');
  const [accessory, setAccessory] = useState<ArtisanAccessory | ''>('');
  const [revealedKey, setRevealedKey] = useState<{ handle: string; key: string } | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [accessArtisanId, setAccessArtisanId] = useState<string | null>(null);

  const previewSpriteConfig: SpriteConfig = {
    archetype,
    primaryColor,
    accentColor,
    ...(skinTone ? { skinTone } : {}),
    ...(hairStyle ? { hairStyle } : {}),
    ...(hairColor ? { hairColor } : {}),
    ...(accessory ? { accessory } : {}),
  };

  const normalizedHandle = handle.trim().toLowerCase();
  const handleInvalid =
    normalizedHandle.length > 0 &&
    ((RESERVED_ARTISAN_HANDLES as readonly string[]).includes(normalizedHandle) ||
      /^[0-9a-f]{24}$/.test(normalizedHandle) ||
      !/^[a-z0-9_-]+$/.test(normalizedHandle));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!normalizedHandle || !name.trim() || handleInvalid) return;
    setCreateError(null);
    try {
      await onCreateArtisan({
        handle: normalizedHandle,
        name: name.trim(),
        capabilities: capabilities
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
        spriteConfig: previewSpriteConfig,
      });
    } catch (err) {
      setCreateError(getWorkshopErrorMessage(err, t('artisansModal.createError')));
      return;
    }
    setHandle('');
    setName('');
    setCapabilities('');
    setSkinTone('');
    setHairStyle('');
    setHairColor('');
    setAccessory('');
  };

  return (
    <WideModalDialog open={open} title={t('artisansModal.title')} onClose={onClose}>
      <div className="space-y-5">
        {revealedKey && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/70 bg-amber-950/50 p-3 text-xs text-amber-100"
          >
            <p className="font-semibold">
              {t('artisansModal.keyBannerPrefix')}{' '}
              <span className="font-mono">{revealedKey.handle}</span>{' '}
              {t('artisansModal.keyBannerSuffix')}
            </p>
            <code className="mt-1 block break-all rounded bg-stone-950 px-2 py-1 font-mono text-amber-300">
              {revealedKey.key}
            </code>
          </div>
        )}

        <section>
          <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            {t('artisansModal.registeredHeading', { count: artisans.length })}
          </h2>
          {artisans.length === 0 ? (
            <p className="rounded-lg border border-stone-800 bg-stone-950/40 p-4 text-xs text-stone-500">
              {t('artisansModal.empty')}
            </p>
          ) : (
            <ul className="space-y-2">
              {artisans.map((art) => (
                <li
                  key={art.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-800 bg-stone-950/60 p-3 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <ArtisanPortrait config={art.spriteConfig} handle={art.handle} size={40} />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-stone-100">{art.name}</span>
                        <span className="font-mono text-stone-400">@{art.handle}</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] ${PRESENCE_STYLES[art.presenceStatus]}`}
                        >
                          {t(`presence.${art.presenceStatus}`)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1 text-stone-400">
                        <span className="capitalize">
                          {t(`archetype.${art.spriteConfig.archetype}`)}
                        </span>
                        {(art.activeTaskIds?.length
                          ? art.activeTaskIds
                          : art.currentTaskId
                            ? [art.currentTaskId]
                            : []
                        ).map((taskId) => (
                          <button
                            key={taskId}
                            type="button"
                            onClick={() => onSelectTask?.(taskId)}
                            className="rounded bg-sky-950/70 px-1.5 py-0.5 font-mono text-sky-300"
                          >
                            {t('artisansModal.taskPrefix', { shortId: taskId.slice(-6) })}
                          </button>
                        ))}
                        <span>
                          {t('artisansModal.lastSeen')}{' '}
                          <time dateTime={art.lastSeenAt}>
                            {new Date(art.lastSeenAt).toLocaleTimeString(locale)}
                          </time>
                        </span>
                        {art.usageTotals ? (
                          <span className="font-mono text-stone-300">
                            ${art.usageTotals.totalCostUsd.toFixed(2)}
                          </span>
                        ) : null}
                        {art.capabilities.map((c) => (
                          <span
                            key={c}
                            className="rounded bg-stone-800 px-1.5 py-0.5 font-mono text-amber-300"
                          >
                            {c}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                  <ArtisanSlotBar
                    artisan={art}
                    onChangeMax={
                      onUpdateArtisan
                        ? (a, max) => void onUpdateArtisan(a.id, { maxConcurrentTasks: max })
                        : undefined
                    }
                  />
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-stone-400">
                      {art.scopes === undefined || art.allowedProjectIds === undefined
                        ? t('artisan.rbac.restricted')
                        : t('artisan.rbac.summary', {
                            scopeCount: art.scopes.length,
                            projectSummary:
                              art.allowedProjectIds === null
                                ? t('artisan.rbac.allProjects')
                                : `${art.allowedProjectIds.length} ${t('artisan.rbac.allowedProjects')}`,
                          })}
                    </span>
                    <button
                      type="button"
                      aria-expanded={accessArtisanId === art.id}
                      onClick={() =>
                        setAccessArtisanId((prev) => (prev === art.id ? null : art.id))
                      }
                      className="inline-flex items-center gap-1 rounded border border-amber-800/70 px-2.5 py-1 text-amber-200 hover:bg-amber-950/50"
                    >
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('artisan.rbac.title')}
                    </button>
                    {art.hasApiKey !== undefined ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const key = await onRotateKey(art.id);
                          if (key) setRevealedKey({ handle: art.handle, key });
                        }}
                        className="inline-flex items-center gap-1 rounded border border-stone-700 px-2.5 py-1 text-stone-200 hover:bg-stone-800"
                      >
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        {art.hasApiKey ? t('artisansModal.rotateKey') : t('artisansModal.issueKey')}
                      </button>
                    ) : null}
                    {art.hasApiKey && (
                      <button
                        type="button"
                        onClick={() => void onRevokeKey(art.id)}
                        className="inline-flex items-center gap-1 rounded border border-rose-800/70 px-2.5 py-1 text-rose-300 hover:bg-rose-950/50"
                      >
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('artisansModal.revoke')}
                      </button>
                    )}
                  </div>
                  {accessArtisanId === art.id ? (
                    <ArtisanAccessSection
                      key={art.id}
                      artisan={art}
                      projects={projects}
                      onUpdateArtisan={onUpdateArtisan}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <form onSubmit={handleSubmit} className="space-y-3 border-t border-stone-800 pt-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            {t('artisansModal.formHeading')}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="artisan-handle" className="text-xs font-medium text-stone-300">
                {t('artisansModal.handle')} <span aria-hidden="true">*</span>
              </label>
              <input
                id="artisan-handle"
                type="text"
                required
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t('artisansModal.handlePlaceholder')}
                value={handle}
                onChange={(e) => setHandle(e.target.value.toLowerCase())}
                aria-invalid={handleInvalid || undefined}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
              />
              <span className="text-[11px] text-stone-500">{t('artisansModal.handleHint')}</span>
              {handleInvalid ? (
                <span role="alert" className="text-[11px] text-rose-300">
                  {t('artisansModal.handleInvalid')}
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="artisan-name" className="text-xs font-medium text-stone-300">
                {t('artisansModal.displayName')} <span aria-hidden="true">*</span>
              </label>
              <input
                id="artisan-name"
                type="text"
                required
                placeholder={t('artisansModal.displayNamePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="artisan-caps" className="text-xs font-medium text-stone-300">
                {t('artisansModal.capabilitiesCsv')}
              </label>
              <input
                id="artisan-caps"
                type="text"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t('artisansModal.capabilitiesPlaceholder')}
                value={capabilities}
                onChange={(e) => setCapabilities(e.target.value)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="artisan-archetype" className="text-xs font-medium text-stone-300">
                {t('artisansModal.archetype')}
              </label>
              <select
                id="artisan-archetype"
                value={archetype}
                onChange={(e) => setArchetype(e.target.value as SpriteArchetype)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
              >
                {SPRITE_ARCHETYPES.map((a) => (
                  <option key={a} value={a}>
                    {t(`archetype.${a}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="artisan-primary" className="text-xs font-medium text-stone-300">
                  {t('artisansModal.primary')}
                </label>
                <input
                  id="artisan-primary"
                  type="color"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-stone-700 bg-stone-950"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="artisan-accent" className="text-xs font-medium text-stone-300">
                  {t('artisansModal.accent')}
                </label>
                <input
                  id="artisan-accent"
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-stone-700 bg-stone-950"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-lg border border-stone-800 bg-stone-950/70 p-3">
            <ArtisanPortrait
              config={previewSpriteConfig}
              handle={handle.trim() || 'kobo-preview'}
              size={72}
              animated
              label={t('artisansModal.portraitPreviewAria')}
            />
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="flex flex-col gap-1">
                <label htmlFor="artisan-skin-tone" className="text-xs font-medium text-stone-300">
                  {t('artisansModal.skinTone')}
                </label>
                <select
                  id="artisan-skin-tone"
                  value={skinTone}
                  onChange={(e) => setSkinTone(e.target.value as SkinTone | '')}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
                >
                  <option value="">{t('artisansModal.autoSeeded')}</option>
                  {SKIN_TONES.map((tone) => (
                    <option key={tone} value={tone}>
                      {t(`skinTone.${tone}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="artisan-hair-style" className="text-xs font-medium text-stone-300">
                  {t('artisansModal.hairStyle')}
                </label>
                <select
                  id="artisan-hair-style"
                  value={hairStyle}
                  onChange={(e) => setHairStyle(e.target.value as HairStyle | '')}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
                >
                  <option value="">{t('artisansModal.autoSeeded')}</option>
                  {HAIR_STYLES.map((style) => (
                    <option key={style} value={style}>
                      {t(`hairStyle.${style}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="artisan-accessory" className="text-xs font-medium text-stone-300">
                  {t('artisansModal.accessory')}
                </label>
                <select
                  id="artisan-accessory"
                  value={accessory}
                  onChange={(e) => setAccessory(e.target.value as ArtisanAccessory | '')}
                  className="rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100"
                >
                  <option value="">{t('artisansModal.autoSeeded')}</option>
                  {ARTISAN_ACCESSORIES.map((acc) => (
                    <option key={acc} value={acc}>
                      {t(`accessory.${acc}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="artisan-hair-color" className="text-xs font-medium text-stone-300">
                  {t('artisansModal.hairColor')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="artisan-hair-color"
                    type="color"
                    value={hairColor || '#573625'}
                    onChange={(e) => setHairColor(e.target.value)}
                    className="h-9 w-11 cursor-pointer rounded border border-stone-700 bg-stone-950"
                  />
                  {hairColor && (
                    <button
                      type="button"
                      onClick={() => setHairColor('')}
                      className="rounded border border-stone-700 px-2 py-1 text-[11px] text-stone-300 hover:bg-stone-800"
                    >
                      {t('artisansModal.resetAuto')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {createError ? (
            <div
              role="alert"
              className="rounded border border-rose-800/80 bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-200"
            >
              {createError}
            </div>
          ) : null}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={handleInvalid}
              className="rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('artisansModal.submit')}
            </button>
          </div>
        </form>
      </div>
    </WideModalDialog>
  );
}

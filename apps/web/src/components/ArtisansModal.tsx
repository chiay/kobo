import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ARTISAN_ACCESSORIES,
  HAIR_STYLES,
  SKIN_TONES,
  SPRITE_ARCHETYPES,
  type Artisan,
  type ArtisanAccessory,
  type HairStyle,
  type SkinTone,
  type SpriteArchetype,
  type SpriteConfig,
  type UpdateArtisanInput,
} from '@kobo/shared';
import { KeyRound, ShieldOff, Users } from 'lucide-react';
import { ArtisanPortrait } from './ArtisanPortrait';
import { ArtisanSlotBar } from './ArtisanSlotBar';
import { WideModalDialog } from './ModalDialog';

interface ArtisansModalProps {
  open: boolean;
  artisans: Artisan[];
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

export function ArtisansModal({
  open,
  artisans,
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

  const previewSpriteConfig: SpriteConfig = {
    archetype,
    primaryColor,
    accentColor,
    ...(skinTone ? { skinTone } : {}),
    ...(hairStyle ? { hairStyle } : {}),
    ...(hairColor ? { hairColor } : {}),
    ...(accessory ? { accessory } : {}),
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!handle.trim() || !name.trim()) return;
    await onCreateArtisan({
      handle: handle.trim(),
      name: name.trim(),
      capabilities: capabilities
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      spriteConfig: previewSpriteConfig,
    });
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
                        <span className="font-mono text-stone-300">
                          ${(art.usageTotals?.totalCostUsd ?? 0).toFixed(2)}
                        </span>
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
                onChange={(e) => setHandle(e.target.value)}
                className="rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
              />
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

          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-medium text-stone-950 hover:bg-amber-500"
            >
              {t('artisansModal.submit')}
            </button>
          </div>
        </form>
      </div>
    </WideModalDialog>
  );
}

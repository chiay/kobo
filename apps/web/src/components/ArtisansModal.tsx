import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SPRITE_ARCHETYPES, type Artisan, type SpriteArchetype } from '@kobo/shared';
import { KeyRound, ShieldOff, Users } from 'lucide-react';
import { ModalDialog } from './ModalDialog';

interface ArtisansModalProps {
  open: boolean;
  artisans: Artisan[];
  onClose: () => void;
  onCreateArtisan: (input: {
    handle: string;
    name: string;
    capabilities: string[];
    spriteConfig: { archetype: SpriteArchetype; primaryColor: string; accentColor: string };
  }) => Promise<void>;
  onRotateKey: (id: string) => Promise<string | null>;
  onRevokeKey: (id: string) => Promise<void>;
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
}: ArtisansModalProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const [handle, setHandle] = useState('');
  const [name, setName] = useState('');
  const [capabilities, setCapabilities] = useState('');
  const [archetype, setArchetype] = useState<SpriteArchetype>('blacksmith');
  const [primaryColor, setPrimaryColor] = useState('#c2410c');
  const [accentColor, setAccentColor] = useState('#fbbf24');
  const [revealedKey, setRevealedKey] = useState<{ handle: string; key: string } | null>(null);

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
      spriteConfig: { archetype, primaryColor, accentColor },
    });
    setHandle('');
    setName('');
    setCapabilities('');
  };

  return (
    <ModalDialog open={open} title={t('artisansModal.title')} onClose={onClose} wide>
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
                    <span
                      aria-hidden="true"
                      className="inline-block h-7 w-7 rounded border-2"
                      style={{
                        backgroundColor: art.spriteConfig.primaryColor,
                        borderColor: art.spriteConfig.accentColor,
                      }}
                    />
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
                        {art.currentTaskId && (
                          <span className="rounded bg-sky-950/70 px-1.5 py-0.5 font-mono text-sky-300">
                            {t('artisansModal.taskPrefix', {
                              shortId: art.currentTaskId.slice(-6),
                            })}
                          </span>
                        )}
                        <span>
                          {t('artisansModal.lastSeen')}{' '}
                          <time dateTime={art.lastSeenAt}>
                            {new Date(art.lastSeenAt).toLocaleTimeString(locale)}
                          </time>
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
    </ModalDialog>
  );
}

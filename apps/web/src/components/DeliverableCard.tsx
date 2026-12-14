import { memo, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeliverableArtifact, ReviewComment } from '@kobo/shared';
import {
  Check,
  Copy,
  ExternalLink,
  FileDiff,
  FileText,
  GitPullRequest,
  Image as ImageIcon,
  Link2,
  MessageSquarePlus,
  ScrollText,
  X,
  type LucideIcon,
} from 'lucide-react';
import { MarkdownDescription } from './MarkdownDescription';
import { useFocusTrap } from './useFocusTrap';

/** Comment drafts survive tab switches / inspector remounts in-session. */
const commentDrafts = new Map<string, string>();
const EMPTY_COMMENTS: ReviewComment[] = [];

const KIND_ICONS: Record<DeliverableArtifact['kind'], LucideIcon> = {
  pr: GitPullRequest,
  diff: FileDiff,
  file: FileText,
  log: ScrollText,
  screenshot: ImageIcon,
  markdown: FileText,
  url: Link2,
};

/** Only http/https URIs may become links or image sources. */
export function safeHttpUrl(uri: string | undefined): string | null {
  const trimmed = uri?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

const DiffContent = memo(function DiffContent({ content }: { content: string }) {
  return (
    <pre className="max-h-80 overflow-auto rounded-lg border border-stone-800 bg-stone-950 p-3 font-mono text-xs leading-relaxed">
      {content.split('\n').map((line, i) => {
        const isHeader = line.startsWith('+++') || line.startsWith('---');
        const cls = isHeader
          ? 'text-stone-400'
          : line.startsWith('+')
            ? 'bg-emerald-950/50 text-emerald-300'
            : line.startsWith('-')
              ? 'bg-rose-950/50 text-rose-300'
              : line.startsWith('@@')
                ? 'text-sky-300'
                : 'text-stone-300';
        return (
          <div key={i} className={`whitespace-pre-wrap break-all px-1 ${cls}`}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
});

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void (async () => {
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            // Clipboard unavailable (permissions/insecure context); leave label unchanged.
          }
        })();
      }}
      className="inline-flex items-center gap-1 rounded border border-stone-700 px-2 py-1 text-xs text-stone-300 hover:bg-stone-800"
    >
      {copied ? (
        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3" aria-hidden="true" />
      )}
      {copied ? t('review.deliverables.copied') : t('review.deliverables.copy')}
    </button>
  );
}

export interface DeliverableCardProps {
  artifact: DeliverableArtifact;
  /** Saved comments referencing this artifact (round history). */
  comments?: ReviewComment[];
  /** When provided, shows the + Comment draft composer. */
  onAddComment?: (artifact: DeliverableArtifact, body: string) => void;
}

interface ArtifactCommentComposerProps {
  artifact: DeliverableArtifact;
  onAddComment: (artifact: DeliverableArtifact, body: string) => void;
  onClose: () => void;
}

function ArtifactCommentComposer({
  artifact,
  onAddComment,
  onClose,
}: ArtifactCommentComposerProps) {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState(() => commentDrafts.get(artifact.id) ?? '');
  const setDraft = (value: string) => {
    setDraftState(value);
    if (value) commentDrafts.set(artifact.id, value);
    else commentDrafts.delete(artifact.id);
  };

  return (
    <div className="space-y-2">
      <label className="visually-hidden" htmlFor={`comment-${artifact.id}`}>
        {t('review.deliverables.addComment')}: {artifact.label}
      </label>
      <textarea
        id={`comment-${artifact.id}`}
        rows={2}
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={t('review.deliverables.commentPlaceholder')}
        className="w-full rounded-lg border border-amber-700/60 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            onClose();
            setDraft('');
          }}
          className="rounded-lg border border-stone-700 px-3 py-1.5 text-xs text-stone-300 hover:bg-stone-800"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          disabled={!draft.trim()}
          onClick={() => {
            onAddComment(artifact, draft.trim());
            setDraft('');
            onClose();
          }}
          className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t('review.deliverables.addDraftComment')}
        </button>
      </div>
    </div>
  );
}

export const DeliverableCard = memo(function DeliverableCard({
  artifact,
  comments = EMPTY_COMMENTS,
  onAddComment,
}: DeliverableCardProps) {
  const { t } = useTranslation();
  const [commentOpen, setCommentOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  // Screenshot URIs are Artisan-supplied: never auto-load them in the
  // Foreman's browser (tracking pixels / internal GETs). Load only on
  // explicit click, with no referrer.
  const [screenshotLoaded, setScreenshotLoaded] = useState(false);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const closeLightbox = useCallback(() => setLightboxOpen(false), []);
  useFocusTrap(lightboxRef, lightboxOpen, closeLightbox);
  const Icon = KIND_ICONS[artifact.kind];
  const safeUri = safeHttpUrl(artifact.uri);

  return (
    <article className="space-y-2 rounded-lg border border-stone-800 bg-stone-900/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <span className="truncate text-sm font-medium text-stone-100">{artifact.label}</span>
          <span className="shrink-0 rounded-full border border-stone-700 bg-stone-950 px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-stone-400">
            {t(`review.deliverables.kinds.${artifact.kind}`)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {(artifact.kind === 'log' || artifact.kind === 'file') && artifact.content ? (
            <CopyButton text={artifact.content} />
          ) : null}
          {onAddComment ? (
            <button
              type="button"
              aria-expanded={commentOpen}
              onClick={() => setCommentOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-amber-700/60 px-2 py-1 text-xs font-medium text-amber-200 hover:bg-amber-950/50"
            >
              <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
              {t('review.deliverables.addComment')}
            </button>
          ) : null}
        </div>
      </div>

      {(artifact.kind === 'pr' || artifact.kind === 'url') &&
        (safeUri ? (
          <a
            href={safeUri}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="flex items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-950 px-3 py-2 text-sm text-amber-300 hover:border-amber-600/60 hover:text-amber-200"
          >
            <span className="min-w-0 truncate font-mono text-xs">{safeUri}</span>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium">
              {t('review.deliverables.openLink')}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>
        ) : (
          <p className="text-xs italic text-stone-500">{t('review.deliverables.noSafeLink')}</p>
        ))}

      {artifact.kind === 'diff' && artifact.content ? (
        <DiffContent content={artifact.content} />
      ) : null}

      {artifact.kind === 'markdown' && artifact.content ? (
        <MarkdownDescription
          content={artifact.content}
          mode="markdown"
          emptyText={t('review.deliverables.empty')}
        />
      ) : null}

      {artifact.kind === 'screenshot' &&
        (safeUri ? (
          screenshotLoaded ? (
            <>
              <button
                type="button"
                aria-label={t('review.deliverables.expandScreenshot', { label: artifact.label })}
                onClick={() => setLightboxOpen(true)}
                className="block w-full overflow-hidden rounded-lg border border-stone-800 focus-visible:outline-2 focus-visible:outline-amber-400"
              >
                <img
                  src={safeUri}
                  alt={artifact.label}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="max-h-64 w-full object-cover object-top"
                />
              </button>
              {lightboxOpen ? (
                <div
                  ref={lightboxRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label={artifact.label}
                  className="fixed inset-0 z-[70] flex items-center justify-center bg-stone-950/90 p-4"
                  onClick={() => setLightboxOpen(false)}
                >
                  <button
                    type="button"
                    aria-label={t('review.deliverables.closeLightbox')}
                    onClick={() => setLightboxOpen(false)}
                    className="absolute right-4 top-4 rounded-md border border-stone-700 bg-stone-900 p-2 text-stone-200 hover:bg-stone-800"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <img
                    src={safeUri}
                    alt={artifact.label}
                    referrerPolicy="no-referrer"
                    className="max-h-[90dvh] max-w-full rounded-lg border border-stone-700 object-contain"
                    onClick={(e) => e.stopPropagation()}
                  />
                </div>
              ) : null}
            </>
          ) : (
            <button
              type="button"
              onClick={() => setScreenshotLoaded(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-stone-700 bg-stone-950 px-3 py-8 text-sm text-stone-300 hover:border-amber-600/60 hover:text-amber-200"
            >
              <ImageIcon className="h-4 w-4 text-amber-400" aria-hidden="true" />
              {t('review.deliverables.loadScreenshot', { host: new URL(safeUri).host })}
            </button>
          )
        ) : (
          <p className="text-xs italic text-stone-500">{t('review.deliverables.noSafeLink')}</p>
        ))}

      {(artifact.kind === 'log' || artifact.kind === 'file') && artifact.content ? (
        <details className="rounded-lg border border-stone-800 bg-stone-950" open>
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-stone-300">
            {artifact.label}
          </summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-stone-800 px-3 py-2 font-mono text-xs text-stone-200">
            {artifact.content}
          </pre>
        </details>
      ) : null}

      {artifact.content &&
      artifact.kind !== 'diff' &&
      artifact.kind !== 'markdown' &&
      artifact.kind !== 'log' &&
      artifact.kind !== 'file' ? (
        <p className="whitespace-pre-wrap break-words text-xs text-stone-400">{artifact.content}</p>
      ) : null}

      {comments.length > 0 ? (
        <ul className="space-y-1.5">
          {comments.map((comment) => (
            <li
              key={comment.id}
              className="rounded-lg border-l-2 border-amber-500/70 bg-amber-950/25 px-3 py-2 text-sm text-amber-100"
            >
              {comment.body}
            </li>
          ))}
        </ul>
      ) : null}

      {onAddComment && commentOpen ? (
        <ArtifactCommentComposer
          artifact={artifact}
          onAddComment={onAddComment}
          onClose={() => setCommentOpen(false)}
        />
      ) : null}
    </article>
  );
});

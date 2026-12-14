import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createDefaultReviewPolicy,
  type DeliverableArtifact,
  type ProjectReviewPolicy,
  type ReviewComment,
  type ReviewRound,
  type TaskDetail,
} from '@kobo/shared';
import { CheckCircle2, X } from 'lucide-react';
import { getWorkshopErrorDetails, getWorkshopErrorMessage } from '../api/transport';
import { DeliverableCard } from '../components/DeliverableCard';
import { useWorkshop } from './WorkshopContext';

interface DraftComment {
  localId: string;
  artifactId: string;
  artifactLabel: string;
  body: string;
}

let draftSeq = 0;

interface ReviewDraft {
  checkedOverrides: Record<string, boolean>;
  draftComments: DraftComment[];
  message: string;
  preferSame: boolean;
}

/** In-session draft preservation across tab switches / inspector remounts. */
const reviewDrafts = new Map<string, ReviewDraft>();

function roundStatusKey(status: ReviewRound['status']): string {
  return status === 'pending'
    ? 'review.rounds.pending'
    : status === 'approved'
      ? 'review.rounds.approved'
      : 'review.rounds.changesRequested';
}

function RoundHistoryEntry({ round, defaultOpen }: { round: ReviewRound; defaultOpen: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const { commentsByArtifact, orphanComments } = useMemo(() => {
    const artifactIds = new Set(round.deliverables.map((d) => d.id));
    const grouped = new Map<string, ReviewComment[]>();
    const orphans: ReviewComment[] = [];
    for (const comment of round.comments) {
      if (comment.artifactId && artifactIds.has(comment.artifactId)) {
        const list = grouped.get(comment.artifactId);
        if (list) list.push(comment);
        else grouped.set(comment.artifactId, [comment]);
      } else {
        orphans.push(comment);
      }
    }
    return { commentsByArtifact: grouped, orphanComments: orphans };
  }, [round.comments, round.deliverables]);
  return (
    <details
      open={defaultOpen}
      className="rounded-lg border border-stone-800 bg-stone-950/60 px-3.5 py-2.5"
    >
      <summary className="cursor-pointer text-sm font-medium text-stone-200">
        {t('review.rounds.round', { round: round.round })} — {t(roundStatusKey(round.status))}
        <span className="ml-2 text-xs font-normal text-stone-400">
          {t('review.rounds.submittedBy', { handle: round.submittedBy })} ·{' '}
          <time dateTime={round.submittedAt}>
            {new Date(round.submittedAt).toLocaleString(locale)}
          </time>
        </span>
      </summary>
      <div className="mt-3 space-y-3">
        {round.summary ? <p className="text-sm text-stone-300">{round.summary}</p> : null}
        {round.deliverables.map((artifact) => (
          <DeliverableCard
            key={artifact.id}
            artifact={artifact}
            comments={commentsByArtifact.get(artifact.id)}
          />
        ))}
        {orphanComments.length > 0 ? (
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-400">
              {t('review.rounds.comments')}
            </h4>
            <ul className="space-y-1.5">
              {orphanComments.map((comment) => (
                <li
                  key={comment.id}
                  className="rounded-lg border-l-2 border-amber-500/70 bg-amber-950/25 px-3 py-2 text-sm text-amber-100"
                >
                  {comment.body}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {round.decisionMessage ? (
          <p className="text-sm text-stone-300">
            <span className="font-medium text-stone-400">
              {t('review.rounds.decisionMessage')}:{' '}
            </span>
            {round.decisionMessage}
            {round.reviewerId ? (
              <span className="text-stone-500">
                {' '}
                ({t('review.rounds.reviewedBy', { handle: round.reviewerId })})
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
    </details>
  );
}

export function ReviewDeliverablesTab({ task }: { task: TaskDetail }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const {
    state: { activeProject, projects },
    actions: { resolveReview },
    meta: { capabilities },
  } = useWorkshop();

  const policy = useMemo(() => {
    const project = projects.find((p) => p.id === task.projectId) ?? activeProject;
    return { ...createDefaultReviewPolicy(), ...(project?.reviewPolicy ?? {}) };
  }, [projects, activeProject, task.projectId]);

  const rounds = task.reviewRounds ?? [];
  const latestRound = rounds.length ? rounds[rounds.length - 1] : null;
  let pendingRound: ReviewRound | null = null;
  for (let i = rounds.length - 1; i >= 0; i--) {
    if (rounds[i].status === 'pending') {
      pendingRound = rounds[i];
      break;
    }
  }
  const isAwaiting = task.status === 'awaiting_review';
  const currentRound = isAwaiting ? (pendingRound ?? latestRound) : null;
  const resetKey = `${task.id}:${task.status}:${latestRound?.round ?? 0}:${latestRound?.status ?? ''}`;

  return (
    <ReviewDeliverablesBody
      key={resetKey}
      draftKey={resetKey}
      task={task}
      policy={policy}
      rounds={rounds}
      currentRound={currentRound}
      isAwaiting={isAwaiting}
      canResolveReview={capabilities.canResolveReview}
      resolveReview={resolveReview}
    />
  );
}

interface ReviewDeliverablesBodyProps {
  draftKey: string;
  task: TaskDetail;
  policy: ProjectReviewPolicy;
  rounds: ReviewRound[];
  currentRound: ReviewRound | null;
  isAwaiting: boolean;
  canResolveReview: boolean;
  resolveReview: ReturnType<typeof useWorkshop>['actions']['resolveReview'];
}

function ReviewDeliverablesBody({
  draftKey,
  task,
  policy,
  rounds,
  currentRound,
  isAwaiting,
  canResolveReview,
  resolveReview,
}: ReviewDeliverablesBodyProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || 'en';
  const currentDeliverables =
    currentRound?.deliverables ?? (isAwaiting ? (task.result?.deliverables ?? []) : []);
  const submitter = currentRound?.submittedBy ?? task.assigneeId;
  const historyRounds = currentRound ? rounds.filter((r) => r !== currentRound) : rounds;

  const [checkedOverrides, setCheckedOverrides] = useState<Record<string, boolean>>(
    () => reviewDrafts.get(draftKey)?.checkedOverrides ?? {},
  );
  const [draftComments, setDraftComments] = useState<DraftComment[]>(
    () => reviewDrafts.get(draftKey)?.draftComments ?? [],
  );
  const [message, setMessage] = useState(() => reviewDrafts.get(draftKey)?.message ?? '');
  const [preferSame, setPreferSame] = useState(
    () => reviewDrafts.get(draftKey)?.preferSame ?? true,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftStateRef = useRef<ReviewDraft>({
    checkedOverrides,
    draftComments,
    message,
    preferSame,
  });
  draftStateRef.current = { checkedOverrides, draftComments, message, preferSame };

  const persistDraft = (patch: Partial<ReviewDraft>) => {
    const next = { ...draftStateRef.current, ...patch };
    draftStateRef.current = next;
    reviewDrafts.set(draftKey, next);
  };

  const checklist = task.reviewChecklist ?? [];
  const effectiveChecked = (item: (typeof checklist)[number]) =>
    checkedOverrides[item.id] ?? item.checked;
  const uncheckedRequired = checklist.filter((item) => item.required && !effectiveChecked(item));
  const approveBlocked = policy.requireAllChecklistItems && uncheckedRequired.length > 0;
  const canDecide = isAwaiting && canResolveReview && !task.archivedAt;

  const handleAddComment = (artifact: DeliverableArtifact, body: string) => {
    draftSeq += 1;
    const nextComments = [
      ...draftStateRef.current.draftComments,
      {
        localId: `draft-${draftSeq}`,
        artifactId: artifact.id,
        artifactLabel: artifact.label,
        body,
      },
    ];
    setDraftComments(nextComments);
    persistDraft({ draftComments: nextComments });
  };

  const handleDecision = async (decision: 'approve' | 'request_changes') => {
    setBusy(true);
    setError(null);
    try {
      await resolveReview(task.id, {
        decision,
        message:
          message.trim() ||
          t(
            decision === 'approve'
              ? 'taskDetail.defaultApproveMsg'
              : 'taskDetail.defaultRequestChangesMsg',
          ),
        foremanId: 'foreman',
        comments: draftComments.map((c) => ({ artifactId: c.artifactId, body: c.body })),
        checklistUpdates: Object.entries(checkedOverrides).map(([id, checked]) => ({
          id,
          checked,
        })),
        reassignToSameArtisan: preferSame,
      });
      reviewDrafts.delete(draftKey);
      draftStateRef.current = {
        checkedOverrides: {},
        draftComments: [],
        message: '',
        preferSame: true,
      };
      setDraftComments([]);
      setMessage('');
      setCheckedOverrides({});
    } catch (err) {
      const details = getWorkshopErrorDetails(err);
      if (details.code === 'CHECKLIST_INCOMPLETE') {
        const missingLabels = (details.missingItemIds ?? [])
          .map((id) => checklist.find((item) => item.id === id)?.label ?? id)
          .join(', ');
        setError(
          t('review.actions.checklistIncomplete', {
            items: missingLabels || uncheckedRequired.map((i) => i.label).join(', '),
          }),
        );
      } else {
        setError(getWorkshopErrorMessage(err, t('errors.resolveReview')));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={t('review.tab')} className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-400">
        {isAwaiting ? (
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
            <CheckCircle2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
            {t('review.rounds.awaitingTitle')}
          </span>
        ) : null}
        {(task.revisionCount ?? 0) > 0 ? (
          <span>{t('review.rounds.revisionCount', { count: task.revisionCount })}</span>
        ) : null}
        {task.preferredAssigneeId ? (
          <span>{t('review.rounds.preferredAssignee', { handle: task.preferredAssigneeId })}</span>
        ) : null}
      </div>

      {currentRound || isAwaiting ? (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-amber-100">
            {t('review.rounds.latestSubmission')}
            {currentRound ? (
              <span className="ml-2 text-xs font-normal text-stone-400">
                {t('review.rounds.round', { round: currentRound.round })} ·{' '}
                {t('review.rounds.submittedBy', { handle: currentRound.submittedBy })} ·{' '}
                <time dateTime={currentRound.submittedAt}>
                  {new Date(currentRound.submittedAt).toLocaleString(locale)}
                </time>
              </span>
            ) : null}
          </h3>
          {currentRound?.summary ? (
            <p className="text-sm text-stone-300">{currentRound.summary}</p>
          ) : null}
          <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-400">
            {t('review.deliverables.title')}
          </h4>
          {currentDeliverables.length === 0 ? (
            <p className="text-sm italic text-stone-500">{t('review.deliverables.empty')}</p>
          ) : (
            currentDeliverables.map((artifact) => (
              <DeliverableCard
                key={artifact.id}
                artifact={artifact}
                onAddComment={canDecide ? handleAddComment : undefined}
              />
            ))
          )}
        </div>
      ) : null}

      {checklist.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-amber-100">{t('review.checklist.title')}</h3>
          <ul className="space-y-1.5">
            {checklist.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-2.5 rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2"
              >
                <input
                  id={`checklist-${item.id}`}
                  type="checkbox"
                  disabled={!canDecide}
                  checked={effectiveChecked(item)}
                  onChange={(e) => {
                    const next = { ...checkedOverrides, [item.id]: e.target.checked };
                    setCheckedOverrides(next);
                    persistDraft({ checkedOverrides: next });
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                />
                <label htmlFor={`checklist-${item.id}`} className="min-w-0 flex-1 text-sm">
                  <span
                    className={
                      effectiveChecked(item) ? 'text-stone-400 line-through' : 'text-stone-200'
                    }
                  >
                    {item.label}
                  </span>
                  {item.required ? (
                    <span className="ml-2 rounded-full border border-rose-700/70 bg-rose-950/50 px-1.5 py-0.5 text-[11px] font-medium text-rose-200">
                      {t('review.checklist.required')}
                    </span>
                  ) : null}
                  {item.checkedBy && !(item.id in checkedOverrides) ? (
                    <span className="ml-2 text-xs text-stone-500">
                      {t('review.checklist.checkedBy', { handle: item.checkedBy })}
                    </span>
                  ) : null}
                  {item.note ? (
                    <span className="block text-xs text-stone-500">{item.note}</span>
                  ) : null}
                </label>
              </li>
            ))}
          </ul>
          {canDecide && approveBlocked ? (
            <p role="note" className="text-xs text-amber-300">
              {t('review.checklist.incompleteHint')}
            </p>
          ) : null}
        </div>
      ) : null}

      {canDecide ? (
        <div className="space-y-3 rounded-lg border border-amber-500/70 bg-amber-950/35 p-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="foreman-review-note" className="text-xs text-amber-100/80">
              {t('review.actions.feedbackLabel')}
            </label>
            <textarea
              id="foreman-review-note"
              rows={2}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                persistDraft({ message: e.target.value });
              }}
              placeholder={t('review.actions.summaryPlaceholder')}
              className="rounded-lg border border-amber-700/60 bg-stone-950 px-3 py-1.5 text-sm text-stone-100"
            />
          </div>

          {draftComments.length > 0 ? (
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-amber-100/90">
                {t('review.actions.draftComments', { count: draftComments.length })}
              </h4>
              <ul className="space-y-1.5">
                {draftComments.map((comment) => (
                  <li
                    key={comment.localId}
                    className="flex items-start justify-between gap-2 rounded-lg border-l-2 border-amber-500/70 bg-stone-950/70 px-3 py-2 text-sm text-amber-100"
                  >
                    <span className="min-w-0">
                      <span className="block text-xs text-stone-400">
                        {t('review.actions.commentOn', { label: comment.artifactLabel })}
                      </span>
                      {comment.body}
                    </span>
                    <button
                      type="button"
                      aria-label={t('review.actions.removeComment', {
                        label: comment.artifactLabel,
                      })}
                      onClick={() => {
                        const next = draftComments.filter((c) => c.localId !== comment.localId);
                        setDraftComments(next);
                        persistDraft({ draftComments: next });
                      }}
                      className="shrink-0 rounded-md p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <label className="flex items-center gap-2 text-sm text-amber-100/90">
            <input
              type="checkbox"
              checked={preferSame}
              onChange={(e) => {
                setPreferSame(e.target.checked);
                persistDraft({ preferSame: e.target.checked });
              }}
              className="h-4 w-4 accent-amber-500"
            />
            {submitter
              ? t('review.actions.preferSameArtisan', { handle: submitter })
              : t('review.actions.preferSameArtisanGeneric')}
          </label>

          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-800/80 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDecision('request_changes')}
              className="rounded-lg border border-amber-600/70 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/40 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? t('review.actions.submitting') : t('review.actions.requestChanges')}
            </button>
            <button
              type="button"
              disabled={busy || approveBlocked}
              title={approveBlocked ? t('review.checklist.incompleteHint') : undefined}
              onClick={() => void handleDecision('approve')}
              className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? t('review.actions.submitting') : t('review.actions.approve')}
            </button>
          </div>
        </div>
      ) : null}

      {historyRounds.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-amber-100">{t('review.rounds.heading')}</h3>
          {[...historyRounds].reverse().map((round, idx) => (
            <RoundHistoryEntry
              key={round.round}
              round={round}
              defaultOpen={!isAwaiting && idx === 0}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

# ADR 0019: Structured Review Loop & Deliverables

## Status

Accepted — implemented on `feat/structured-review-loop` from
`docs/plans/structured-review-loop.md`.

## Context

Review was a single `requireReview` flag plus a free-text resolve message:
Artisans could not attach typed evidence (PRs, diffs, screenshots, logs,
reports), Foremen had no acceptance checklist to gate approval on, requested
changes left no versioned round history or inline artifact feedback, and
every project shared one implicit review behaviour. The revision also had
no affinity, so a different Artisan could pick up rework cold.

## Decision

- **Typed deliverables:** `DeliverableArtifact` (`pr`, `diff`, `file`,
  `log`, `screenshot`, `markdown`, `url`) is accepted on `complete_task` /
  `request_review` (top-level and/or `result.deliverables`, merged, capped
  at 20 per round) while legacy `result.artifacts: string[]` stays valid.
  `uri` must be `http(s)://` in the shared schema and is re-checked in the
  dashboard before becoming an anchor or image source.
- **Versioned rounds:** each submission appends a `ReviewRound`
  (`pending` → `approved` / `changes_requested`) with summary, deliverables,
  reviewer, decision message, and artifact-level `ReviewComment`s. Tasks
  carry `reviewChecklist`, `reviewRounds`, `revisionCount`, and
  `preferredAssigneeId`; summaries expose `revisionCount`.
- **Checklist gating:** per-task `reviewChecklist` items (required flag,
  `checkedBy`) can be self-checked on submission
  (`checkedChecklistIds`) and updated by the Foreman on resolve
  (`checklistUpdates`). When project policy `requireAllChecklistItems` is
  on, approving with unchecked required items fails with
  `400 CHECKLIST_INCOMPLETE` + `missingItemIds` before any write.
- **Project review policy:** `Project.reviewPolicy`
  (`defaultRequireReview`, `autoApproveMaxPriority`, `autoApproveTags`,
  `requireReviewTags`, `requireAllChecklistItems`) is evaluated on
  `complete_task`: `requireReviewTags` and `task.requireReview` always
  require review, then auto-approve tags/priority bypass, then the project
  default applies. `task.auto_approved` fires only for a genuine bypass of
  a default-review project. Explicit `request_review` always awaits review.
- **Atomicity & H1 reconciliation:** resolve computes checklist/rounds in
  memory and persists them with the status in one conditioned atomic
  transition. `request_changes` re-reserves the submitter's concurrency
  slot and returns to `in_progress` (affinity cleared) when possible; at
  cap it returns to `ready` with `preferredAssigneeId` affinity (unless
  `reassignToSameArtisan` is false). Affinity is a +80 `claim_next_task`
  scoring bonus only — it never bypasses strict routing, caps, budget, or
  registration — and is cleared on claim, submission, and approval.
- **Surfaces:** `GET /api/projects/:id/reviews/pending` and
  `GET /api/tasks/:id/review-feedback`; events `task.changes_requested`
  (`{task, round}`) and `task.auto_approved`; MCP grows to 19 tools
  (`get_review_feedback`) and 9 resources
  (`kobo://projects/{projectId}/reviews/pending`). The dashboard gains a
  Review Queue drawer (Review Counter lantern / header pill), a Task
  Inspector Review & Deliverables tab (typed cards, interactive checklist,
  inline draft comments, decision bar, round history), and Review Policy
  controls in a new Project Settings modal, across all four locales.

## Consequences

- Existing REST/MCP clients keep working: all new fields are
  optional/defaulted and legacy Tasks/Projects read back with empty
  checklist/rounds and the default policy.
- Cross-collection writes (activity log) remain non-transactional on
  standalone MongoDB, as with earlier lifecycle transitions; the Task
  document itself transitions atomically.
- Deliverable content is capped (50k chars) and stored inline on the Task;
  large binary evidence should be linked by `uri` instead.

## Addendum (2026-12-11): adversarial-review hardening

An independent adversarial review of the initial implementation found
2 high / 12 medium issues; fixes landed on the same branch:

- **Task edits cannot loosen review controls (H1):** an Artisan
  `PATCH /tasks/:id` may tighten (raise priority, set `requireReview`,
  add required capabilities, lower budget, add checklist items) but not
  loosen (lower priority, clear `requireReview`, raise/clear budget,
  strict→prefer_match, drop required capabilities, add an auto-approve
  tag, drop a require-review tag, delete/demote/check checklist items) —
  loosening is Foreman-only (`403 FOREMAN_ONLY_FIELD`). Artisans also
  cannot create Tasks carrying an auto-approve tag. Checklist structure
  is frozen for everyone while `in_progress`/`awaiting_review`
  (`409 CHECKLIST_FROZEN`); changes flow through submission self-checks
  and Foreman `checklistUpdates`. New checklist items always start
  unchecked; `checkedBy` is server-set only.
- **Submitter identity (H2):** complete/request-review/fail/release and
  usage-bearing status posts require the actor to be the assignee (a
  registered Artisan; no ghost submitters) or a Foreman override
  attributed to the assignee. Body `actorId`/`actorType` never override
  an Artisan identity; `actorType` is derived server-side. In open local
  mode (`KOBO_REQUIRE_AUTH=false`) the handle header is claimed, not
  proven — consistency is enforced, but omitting it yields Foreman, so
  open mode remains a local trust boundary.
- **Versioned transitions (M1/M3):** Tasks carry an internal
  `stateVersion` incremented on lifecycle-significant writes; atomic
  transitions condition on the snapshot version, so stale callers (e.g.
  a round-1 resolve after round 2) conflict instead of overwriting.
  Slot rollback after a lost race is skipped when the winner now holds
  the Task `in_progress`, so double `request_changes`/parallel claims
  cannot leave the winner slotless.
- **`request_changes` resume eligibility (M2):** resume to
  `in_progress` requires `reassignToSameArtisan`, a re-reserved slot,
  within-budget, and strict-routing eligibility; otherwise `ready`,
  with affinity only when the flag is on and the submitter is
  registered. (Supersedes the earlier "flag controls affinity only".)
- **Reviewer identity (M6):** `reviewerId` comes from the
  authenticated/claimed actor, not body `foremanId` (open-mode Foreman
  may still name itself). A proven Artisan API key never satisfies
  `@ForemanOnly()`, even with `KOBO_REQUIRE_AUTH=false`.
- **Policy PATCH merge (M8):** partial `reviewPolicy` patches merge over
  stored values instead of resetting omitted fields to defaults.
- **Checklist gate vs auto-approve:** with `requireAllChecklistItems`
  on and required items unchecked after self-checks, `complete_task`
  routes to `awaiting_review` instead of auto-approving. Self-checks
  remain submitter attestation (`checkedBy` = submitter); the Foreman
  can uncheck on resolve.
- **Scoped usage idempotency:** keys are stored per operation
  (`status:`/`complete:`/`fail:`/`request-review:`); reuse across
  operations is a distinct submission. Legacy unscoped keys still match.
- **Bounds:** pending-reviews endpoint paginates (`limit` default 100,
  max 500, `offset`); deliverable content is capped at 1M chars per
  round in aggregate; JSON body limits raised to 4 MB (API + MCP) so
  schema-valid deliverable payloads fit.
- **Dashboard:** screenshot deliverables load only on explicit click
  (host shown, `referrerPolicy="no-referrer"`; links likewise), Review
  Queue drawer and lightbox trap focus and close on Escape, the queue
  refetches on composition change/focus/interval, and review drafts
  (message, comments, checklist overrides, comment composers) survive
  tab switches/remounts in-session.
- **Partial writes:** post-transition secondary writes (slot release,
  activity, Artisan usage rollup) are best-effort with error logging —
  the winning transition is never failed retroactively. Residual risk
  on standalone MongoDB: a secondary record can be missing after a
  crash/failure between writes; slot pruning and activity-derived
  telemetry bound the impact.

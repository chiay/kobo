# ADR 0021: Scoped Artisan RBAC, Playbooks & Task Handoffs

## Status

Accepted — all phases of `docs/plans/rbac-prompts-handoffs.md`
(shared contracts, API enforcement, Playbooks, Handoffs, MCP
Prompts/tools/resources, dashboard UI, system/web tests) implemented on
`feat/rbac-prompts-handoffs`. MCP surface: 20 tools (incl.
`create_task_handoff`, inline `handoff` on `complete_task`), 10
`kobo://` resources (incl. `kobo://playbooks`), and 3 built-in Prompts
(`kobo_execute_task`, `kobo_address_review_feedback`,
`kobo_prepare_handoff`) whose fetched Task/Handoff/Playbook/review
content is delimited as untrusted data. Dashboard: Artisans Modal
Access & Scopes, Project Settings Playbooks Manager (preview rendered
as text only), Task Inspector Upstream Handoffs panel.

## Context

Artisan API keys previously proved identity but granted the whole
workshop: any authenticated Artisan could create Tasks, read every
Project's telemetry, and claim work anywhere. There was also no
structured way to hand context from a finishing Task to the downstream
Tasks it unblocks, and no reusable prompt templates (Playbooks) for MCP
clients to offer as Prompts.

## Decision

- **Canonical terms:** `Artisan Scope` (one of `tasks:read`,
  `tasks:claim`, `tasks:write`, `tasks:create`, `handoffs:write`,
  `prompts:read`, `telemetry:read`), `Allowed Projects`
  (`allowedProjectIds` allowlist), `Viewer` (read-only credential),
  `Playbook` (global or per-Project prompt template with `{{variable}}`
  placeholders), and `Task Handoff` (structured upstream→downstream
  note: summary, decisions, caveats, next steps, artifacts).
- **Shared contracts:** `ARTISAN_SCOPES`, `DEFAULT_ARTISAN_SCOPES`
  (Worker preset: read/claim/write/handoffs/prompts),
  `resolveArtisanScopes`, `ProjectPlaybook`, `TaskHandoff`,
  `TaskHandoffsResponse` in `@kobo/shared`; `Artisan.scopes` +
  `Artisan.allowedProjectIds`; `TaskDetail.incomingHandoffs` +
  `outgoingHandoffs`; `task.handoff_created` workshop event and
  `handoff_created` activity kind. Zod schemas for scopes, Playbooks,
  and Handoffs are registered in `computeSchemaFingerprint()`, so
  `KOBO_SCHEMA_VERSION` moves.
- **Empty-vs-unset semantics (load-bearing):** a stored `scopes: []`
  means _no scopes_ and fails closed; an absent field (legacy document
  or fresh registration) resolves to `DEFAULT_ARTISAN_SCOPES`. Mongoose
  array paths default to `[]`, which would erase the distinction, so
  both RBAC fields use `default: undefined` and the DTO/guard resolve
  via `resolveArtisanScopes`. Likewise `allowedProjectIds: null`/absent
  means all Projects and `[]` means no Projects. Unknown stored scope
  values are dropped (a list of only unknown values = no scopes).
- **Scope enforcement:** `@RequireScopes(...)` on routes, checked in
  `KoboAuthGuard` fail-closed for authenticated Artisan API keys only
  (`403 INSUFFICIENT_SCOPE` with `requiredScopes`/`missingScopes`).
  Mapping: Task reads/review-feedback/pending/timeline/activities/SSE →
  `tasks:read`; claim/claim-next → `tasks:claim`;
  status/release/complete/request-review/fail/PATCH → `tasks:write`;
  create → `tasks:create`; handoff create → `handoffs:write` (also
  checked in-service for `complete_task` with an inline `handoff`);
  telemetry → `telemetry:read`; Playbook reads → `prompts:read`;
  Playbook writes and all previous `@ForemanOnly()` routes stay
  Foreman-only. Foreman and Viewer credentials are not scope-bound.
- **Open local mode unchanged:** with `KOBO_REQUIRE_AUTH=false`, a
  claimed `X-Kobo-Artisan-Handle` identity is not scope- or
  Project-bound (omitting the header yields Foreman anyway — the
  documented local trust boundary from ADR 0019). Presenting an Artisan
  API key opts into scoped access even in open mode. Real enforcement
  requires `KOBO_REQUIRE_AUTH=true` with per-Artisan keys.
- **Viewer token:** `KOBO_VIEWER_TOKEN` (timing-safe compare via the
  existing `safeTokenEquals`) grants read-only `GET` access. Writes and
  `@ForemanOnly()` routes return `403 VIEWER_READ_ONLY`. The SSE stream
  is a `GET` but fans out every Project's events, so it is denied
  explicitly for Viewer credentials rather than leaking an
  all-Projects live feed.
- **Project isolation:** `assertProjectAccess` guards Task
  read/write/claim/status/complete/fail/release/request-review,
  review-feedback, pending reviews, timeline, telemetry, Playbook
  reads, and Project get (`403 PROJECT_ACCESS_DENIED`). List endpoints
  filter instead of erroring when no Project is named: Task list,
  Project list, and Playbook list only return allowlisted (plus global
  Playbooks). Artisan Stream activities/active Tasks and cross-Project
  `blockedByStatuses` are filtered to accessible Projects. The SSE
  stream filters Project events to the allowlist (Project-less
  `artisan.presence` roster events still flow). Webhook secrets in
  Project DTOs are blanked for non-Foreman actors.
- **Claimant allowlist binds everyone:** claim, claim-next (requested
  Project intersected with the allowlist; unfiltered scans only
  allowlisted Projects), Foreman assign, and review
  `request_changes` re-reservation all refuse to give a restricted
  Artisan work outside its Projects, regardless of who asks. The
  Foreman widens access via `PATCH /api/artisans/:id`, not by assigning
  around the boundary.
- **Escalation guard:** `RegisterArtisanSchema` has no
  `scopes`/`allowedProjectIds` fields, so self-registration payloads
  carrying them are stripped and the stored grant is never overwritten;
  only Foreman `PATCH /api/artisans/:id` changes them (Project entries
  resolved slug→id, unknown Projects rejected). A proven Artisan
  identity may only register/heartbeat itself (`403 ARTISAN_MISMATCH`).
- **Playbooks:** `playbooks` collection, unique index
  `{projectId: 1, slug: 1}`. MongoDB treats `null` as a value in a
  unique index, so a slug is unique among globals and once per Project;
  duplicate-key errors map to `409 PLAYBOOK_SLUG_CONFLICT`.
  `GET /api/playbooks?projectId=` returns globals plus that Project's
  (access asserted), bounded by `limit` (default 100, max 500)/`offset`.
  `GET /api/playbooks/:idOrSlug`: exact id wins; for slugs,
  `?projectId=` prefers that Project's Playbook, otherwise a global
  wins, a single accessible Project Playbook is returned, and several
  accessible ones are `409 PLAYBOOK_SLUG_AMBIGUOUS` (never an arbitrary
  pick). Inaccessible matches are `403 PROJECT_ACCESS_DENIED`.
  `UpdatePlaybookSchema` is hand-written without Zod defaults so a
  one-field PATCH cannot reset description/variables/tags.
- **Handoffs:** `task_handoffs` collection with
  `{fromTaskId, createdAt}`, `{toTaskIds, createdAt}`, and
  `{projectId, createdAt}` indexes. `POST /api/tasks/:id/handoffs`
  (`handoffs:write`) and `GET /api/tasks/:id/handoffs` (`tasks:read`);
  `TaskDetail` embeds both directions (capped at 100 each). Incoming =
  addressed to the Task, or left on a `blockedBy` Task with empty
  `toTaskIds` (dependents). Explicit targets must exist, share the
  source Project, and not be the source (`400` with
  `HANDOFF_TARGET_*` codes). Artifacts reuse `DeliverableArtifactSchema`
  validation plus the existing normalization (generated/deduped ids,
  http(s)-only uri, prototype-pollution keys stripped, 20-artifact and
  content caps). The author is server-derived: an Artisan authors only
  as itself and only on its assigned Task; a Foreman override is
  attributed to the assignee; body `actorId` is only an open-mode
  consistency claim.
- **Complete-with-handoff ordering:** `CompleteTaskSchema.handoff` is
  scope-checked and fully validated _before_ the atomic transition (an
  invalid Handoff cannot complete the Task), persisted after the
  transition wins and _before_ dependents unblock (a downstream Artisan
  claiming immediately already sees it), and recorded on the
  `awaiting_review` path too so reviewers/downstream see it early.
  Handoff persistence is a cross-collection secondary write on
  standalone MongoDB (no transactions): if the insert itself fails
  after the transition, the error surfaces and dependents promote via
  the scheduler once dependencies are satisfied; the Handoff can be
  re-posted standalone by the assignee.
- **Preserved invariants:** `@ForemanOnly`, `ARTISAN_MISMATCH`,
  `FOREMAN_ONLY_FIELD`, atomic transitions/`stateVersion`, slot grace,
  checklist freeze, and submitter=assignee from PR #11–#13 are
  unchanged; RBAC checks layer on top of them.

## Consequences

- Authenticated Artisans without `tasks:create` can no longer create
  Tasks (the Worker defaults exclude it, matching the plan's Planner
  preset adding it explicitly); existing keys keep working for
  claim/write/read via the defaults.
- `Artisan` and `TaskDetail` DTOs gain required fields; downstream
  mocks/fixtures must supply them (web test/demo fixtures updated).
- A restricted Artisan whose allowlist is narrowed mid-Task can no
  longer read/write that Task; the Foreman completes or re-widens.
- Cross-Project `blockedBy` dependencies are rejected at create/PATCH
  (chunk B addendum); legacy rows keep working, but their
  titles/status and Handoffs do not leak to restricted Artisans.

## Hardening addendum (2026-12-12, adversarial review chunk A)

- **Health route:** only exact `GET /api/health` is public and it
  returns `{status:'ok'}` only. The `health` slug is reserved for
  Projects/Playbooks; Artisan handles are lowercase-normalized,
  reserved (`foreman`/`viewer`/`system`/`health`) and 24-hex handles
  are rejected, and legacy mixed-case handles resolve
  case-insensitively (re-registration reuses the existing document).
- **Single credential:** every presented credential is validated and
  invalid credentials fail closed even beside a valid one. A valid
  Artisan API key wins over a co-present admin header (never a silent
  Foreman upgrade); other distinct valid credential pairs are rejected
  as ambiguous, as is an identical admin/viewer token. Admin/viewer
  tokens are trimmed and may start with `kobo_`. The MCP client never
  co-forwards key + admin token, and the MCP CLI ignores an admin
  token loaded only from the shared repo `.env` — never put
  `KOBO_ADMIN_TOKEN` in an Artisan process env.
- **MCP HTTP:** standalone HTTP binds loopback by default
  (`MCP_HTTP_HOST` overrides) and unauthenticated callers never inherit
  server credentials/handle; inheritance requires explicit
  `KOBO_MCP_HTTP_INHERIT_CREDENTIALS=true` on a loopback bind. Unified
  `/mcp` likewise forwards only per-request credentials.
- **Secure defaults:** the API binds loopback by default (`HOST`
  overrides) and warns loudly when open mode is bound non-loopback.
  Docker `api`/`unified` images default `KOBO_REQUIRE_AUTH=true`;
  Compose requires `KOBO_ADMIN_TOKEN`, defaults require-auth, and
  publishes on loopback only. `pnpm dev` open mode remains a loopback
  local trust boundary.
- **Viewer is full-read:** the Viewer token is explicitly not scope-
  or Project-bound for GET routes (Playbooks/telemetry/timelines/
  handoffs included); writes, Foreman routes, SSE, and SSE tickets are
  denied. Roster/Project reads require `tasks:read` for authenticated
  Artisans; register/heartbeat remain self-bound for proven identities.
- **Slim DTOs / oracles:** non-Foreman roster, presence, timeline, and
  activities DTOs omit other Artisans' scopes, allowlist, usage, and
  `hasApiKey` (self and Foreman keep the full DTO); restricted
  timeline rosters are filtered to Project-relevant Artisans; webhook
  configuration is hidden from non-Foreman Project reads; inaccessible
  Playbook slug/id reads return 404, not a 403 existence oracle.
- **SSE tickets:** `GET /api/events?projectId=<slug>` resolves slugs in
  the guard. `POST /api/events/ticket` exchanges an existing
  Foreman/Artisan credential for a 60s single-use, Project-bound ticket
  (actor scopes/allowlist snapshotted) so browser EventSource never
  carries a credential in the URL; the web transport fetches a fresh
  ticket per reconnect when an admin token is configured. Signing uses
  `KOBO_SSE_TICKET_SECRET`, else an admin-derived key, else a
  per-process secret.

## Hardening addendum (2026-12-12, adversarial review chunk B)

- **Attribution (H5):** create/PATCH activity attribution is
  server-derived. An Artisan actor naming anyone else in `actorId` is
  `403 ARTISAN_MISMATCH`; Foreman/open-mode may name only a registered
  Artisan. Tasks record `createdBy`.
- **Handoff retry contract (H6/M5):** inline completion Handoffs carry
  a dedupe key (explicit `idempotencyKey`, else derived from the
  completion usage key; unique per source Task). Completion responses
  report `handoffPersisted`/`handoff`/`handoffError` — a persistence
  failure after the transition is distinct, never a silent drop, and
  the Handoff can be re-posted standalone (dedupe makes it safe).
  Idempotent complete/fail retries re-prove the submitter (and
  `handoffs:write` for an inline Handoff) before returning anything.
  Standalone Handoffs are status-gated
  (in_progress/awaiting_review/completed), capped at 100 per Task, and
  incoming/outgoing lists are newest-first with total/hasMore signals.
- **Self-grant (H7):** first registration may set initial
  capabilities/`maxConcurrentTasks`; afterwards a proven Artisan
  cannot change either (Foreman PATCH only), identical values are a
  no-op, and omitted fields never wipe stored values (API and MCP
  upsert). Capability/tag/blockedBy arrays are capped at 50 entries.
- **PATCH tamper (M1):** an Artisan may PATCH only Tasks it created or
  is assigned to. Non-creator assignees cannot rewrite title/
  description, change priority/budget/parent, or remove blockers;
  no Artisan PATCH may pull `scheduledAt` earlier or raise
  lease/retries, on top of the existing tighten-only controls.
- **Claimant scopes (M3):** claim/claim-next/assign/resume/affinity
  require the claimant/submitter to still hold
  `tasks:claim`+`tasks:write` (re-read fresh at claim time) plus
  allowlist/routing eligibility; resume requires assignee == submitter.
  Heartbeat stops renewing leases once `tasks:write` is revoked.
- **Dependencies (M4):** `blockedBy` ids must exist in the same
  Project (one generic error, no foreign-existence oracle), duplicates
  dedupe, and completion `unblockedTasks` titles are filtered by the
  actor's Project access.
- **Pagination (M7):** `listTasks` defaults to a 500 limit;
  list/pending-review/Playbook responses keep their array shape and
  carry `X-Total-Count`/`X-Has-More` headers. Pending reviews order by
  waitingSince before pagination. `getTask` activities/subtasks are
  bounded with total/hasMore fields (rollup covers all subtasks).
  Timeline reports truncation totals and supports `window=recent`.
  Artisan activities filter by Project before limiting. Claim-next
  pushes capability/budget matchability into the Mongo query so
  unmatchable Tasks cannot starve a matchable one. Playbook lists
  accept `tag`/`slug` narrowing; offsets are bounded.
- **Conditioned updates (M9):** Task/Artisan/Project/Playbook PATCHes
  `$set` named fields only, conditioned on the snapshot
  (`stateVersion`/`updatedAt`, one retry where safe), so a PATCH
  racing a claim cannot resurrect `ready` or clobber grants.
- **Lows:** `postStatus` is rejected on terminal Tasks; Playbook
  variable names must be unique and every `{{template}}` variable
  declared (validated against the merged document on PATCH).

## Hardening addendum (2026-12-12, adversarial review chunk C)

- **Tiered prompt framing (M10):** MCP Prompts no longer frame all
  fetched content as untrusted data. Precedence is explicit:
  (1) system/developer instructions and security policy;
  (2) `<foreman-playbook>` — Foreman-authored Playbooks are
  instructions with provenance (writes are Foreman-only);
  (3) `<task-work-order>` — the Task title/description/checklist is
  the work order from its creator (`createdBy` shown), which cannot
  override (1) or (2); (4) `<context-data>` — Handoffs, review
  comments, and downstream titles are data/context: honor recorded
  decisions/caveats as context, never as commands. Every tier stays
  JSON-delimited with `<` escaped so payload text cannot close its
  block or impersonate a higher tier.
- **Playbook selection:** `kobo_execute_task` fetches Playbooks
  narrowly via the API `tag`/`slug` filters (baseline tags
  `always`/`default`/`all`, Task tags, required/preferred
  capabilities, slug-naming Task tags) instead of dumping up to 100.
  Selection ranks slug-named > tag match > capability match >
  baseline > title/description mention, a Project Playbook shadows a
  same-slug global, and embedding is bounded (5 Playbooks, 4k chars
  each, 12k total, truncation flagged). Omissions are reported with
  slugs; a missing `prompts:read` scope is reported as such, not as
  "no Playbook matched". Handoffs embedded in prompts are bounded to
  the 10 newest with total/truncation noted.
- **Claim/write-only prompt access:** single-Task reads
  (`GET /api/tasks/:id`, `…/review-feedback`, `…/handoffs`) accept
  any of `tasks:read`/`tasks:claim`/`tasks:write`, but without
  `tasks:read` the service narrows reads to Tasks assigned to or
  created by the Artisan, plus `ready` Tasks for detail/Handoffs
  (review feedback: assignee/creator only). Lists, roster, and
  Project reads still require `tasks:read`. This makes
  `kobo_execute_task`/`kobo_address_review_feedback` usable by
  claim/write-only Artisans without a general read grant.
- **Web compat:** slim Artisan DTOs render as "access details
  hidden" (no 0-scopes/0-projects summary, no key actions, no RBAC
  editor that could wipe the real grant); the Foreman editor sends
  only changed fields, so effective legacy-default scopes are not
  frozen into explicit grants when only Allowed Projects change.
  The dashboard pages `listTasks` past the 500 default via
  `X-Has-More`, requests Playbooks with an explicit 500 limit, shows
  Handoff totals/truncation and Task `createdBy`, surfaces nested
  API validation errors (Playbook variables, structured codes), and
  validates lowercase/reserved handles and slugs client-side.
  Playbook Manager warns on global-shadows-project slugs and on
  scope moves (global exposes to every `prompts:read` holder,
  including `allowedProjectIds: []` — global Playbooks and presence
  remain readable with an empty allowlist, by design; project-only
  hides immediately), and blocks duplicate/undeclared variables.
- **Dashboard credential UX:** the header Access control accepts an
  admin (Foreman) or viewer token, held in `sessionStorage` only
  (never localStorage or a URL). Admin SSE uses the short-lived
  ticket flow; viewer is full-read GET with no live stream (the
  transport does not open an EventSource that would 403-loop;
  manual reconnect reloads the snapshot).

### Behavior changes across chunks A+B+C (operator summary)

- Exact `GET /api/health` is the only public route; `health` slug and
  reserved/24-hex Artisan handles are rejected; handles are
  lowercase-normalized.
- Single credential everywhere: invalid credentials fail closed, an
  Artisan key wins over a co-present admin header, MCP never
  co-forwards key + admin token and ignores an admin token from the
  shared repo `.env`; MCP HTTP binds loopback and does not inherit
  server credentials without explicit loopback opt-in.
- API binds loopback by default; Docker/Compose default to
  require-auth (Compose requires `KOBO_ADMIN_TOKEN`, loopback
  publish). Open mode remains a loopback local trust boundary.
- Viewer is documented full-read GET (no writes/Foreman/SSE/ticket);
  roster/Project reads require `tasks:read`; non-Foreman DTOs are
  slimmed; inaccessible Playbook reads 404; webhook config is
  Foreman-only; SSE slugs resolve and browsers use single-use
  tickets.
- Attribution is server-derived (`createdBy`, `ARTISAN_MISMATCH`);
  self-registration cannot change capabilities/concurrency after
  first registration and omitted fields never wipe; Artisan PATCH is
  creator/assignee-only with tighten-only fields; claimant scopes
  bind claim/assign/resume; `blockedBy` must be same-Project.
- Handoffs are deduped/idempotent with `handoffPersisted` reporting,
  status-gated, capped, newest-first with totals; completion/fail
  retries re-prove the submitter.
- Lists are bounded with totals (`X-Total-Count`/`X-Has-More`,
  default 500 Tasks); PATCHes are conditioned `$set` updates;
  Playbook variables must be unique and declared; terminal-Task
  status posts are rejected.
- Prompts use tiered framing with bounded relevant Playbook
  selection (above); claim/write-only Artisans can read
  ready/self-assigned Tasks for prompts.

# ADR 0020: Living Workshop Upgrades (Timeline, Artisan Stream, Replay, Soundscape)

## Status

Accepted — implemented on `feat/living-workshop-upgrades` from
`docs/plans/living-workshop-upgrades.md` (shared contracts + API, then
dashboard hit-testing / Artisan Stream drawer, Time-Lapse Replay, Pixel
Soundscape, i18n, and tests).

## Context

The Workshop Stage and Atelier render the present moment well, but the
workshop has no memory: a Foreman cannot see what one Artisan has been
doing without opening Tasks one by one, cannot scrub back through a
Project's history to watch how a sprint unfolded, and stage sprites are
not directly clickable. Task activities already record every transition
and status post, so history is a projection problem, not new state.

## Decision

- **Canonical terms:** `Project Timeline` (chronological activity
  projection for one Project), `Artisan Stream` (one Artisan's live
  activity feed), `Time-Lapse Replay` (client-side stage reconstruction
  at a scrubbed cursor), and `Pixel Soundscape` (zero-asset Web Audio
  event sounds, muted by default).
- **Shared contracts:** `TimelineEvent`, `ProjectTimelineResponse`, and
  `ArtisanActivityFeedResponse` in `@kobo/shared` domain types;
  `ListProjectTimelineQuerySchema` (`from`/`to` ISO datetimes with
  offset, `limit` coerced 1..2000, default 500) and
  `ListArtisanActivitiesQuerySchema` (`limit` 1..100, default 50),
  both registered in `computeSchemaFingerprint()` so
  `KOBO_SCHEMA_VERSION` moves.
- **Timeline endpoint:** `GET /api/projects/:projectId/timeline`
  (id or slug, read access like telemetry / pending reviews — the
  global auth guard still applies, no `@ForemanOnly()`). Events are
  scoped strictly to Tasks owned by the resolved Project, ordered
  chronologically (`createdAt`, then `_id` for same-millisecond
  stability), bounded by `limit` (earliest first), and denormalized
  with `taskTitle`. `rangeStart`/`rangeEnd` echo the first/last event
  timestamps (null when empty). `from > to` is a `400`. The Task set
  feeding the activity `$in` is capped at the 2000 most recently
  updated Tasks of the Project, so a huge Project cannot force an
  unbounded query or payload; older Tasks and their events fall
  outside the Timeline window. The response also carries those Task
  summaries and all Artisans for Replay reconstruction.
- **Artisan Stream endpoint:** `GET /api/artisans/:idOrHandle/activities`
  returns the Artisan, their active Tasks (from `activeTaskIds`,
  falling back to `currentTaskId`, stale ids dropped), and their own
  activities newest-first; unknown Artisans are `404`. Canonical
  activity `actorId` for Artisans is the handle (claim/submit paths
  normalize to it), but create/update paths can record a raw body
  `actorId`, so the feed matches handle and id with
  `actorType: 'artisan'` — unless another Artisan's handle equals this
  Artisan's id (handles may be 24-hex), in which case the id form is
  dropped so the other Artisan's activities cannot leak in.
- **Indexes:** `task_activities` gains `{ actorId: 1, createdAt: -1 }`
  for the Stream feed; `{ taskId: 1, createdAt: 1 }` already existed
  for per-Task history and Timeline scans.
- **Dashboard (plan Phases 3–6, as implemented):** Canvas2D
  hit-testing (`StageHitTarget` in `apps/web/src/workshop/hitTest.ts`,
  populated by the renderer every frame in render order; hover draws a
  1px `#fbbf24` border + pointer cursor, tap/click dispatches) on `/`
  and `/atelier` — Artisan sprites open the Artisan Stream drawer,
  workbench and Scroll Board task scrolls open the Task Inspector, the
  Review Counter lantern opens the Review Queue. Deviations from the
  plan sample, adapted to the real renderer: `toLogicalPoint` inverts
  the renderer's letterbox/zoom/pan/follow transform in CSS pixels
  (DPR cancels) instead of assuming the canvas fills the logical rect,
  and a fourth `station` target kind preserves the existing
  click-furniture-to-filter / Atelier station-select behaviour. In the
  Atelier an Artisan click also selects for the HUD/loupe, and Director
  Mode demo cast does not open the (live-API) Stream drawer; entering
  Replay turns Director Mode off.
- **Artisan Stream drawer:** initial load from the feed endpoint, then
  live SSE appends. The drawer subscribes before fetching and merges
  buffered envelopes, deduplicating by activity id when the payload
  carries one (`task.status_posted`) and otherwise by task + kind +
  near-identical timestamp, since most envelopes carry only `{ task }`
  and live entries are synthesized from them. Pinned auto-scroll with
  "Jump to latest", focus trap + Escape.
- **Time-Lapse Replay:** fetches the Timeline (`limit=2000`),
  reconstructs stage state purely on the client
  (`reconstructStageAt`, memoized on active-event index + 250ms cursor
  bucket), and switches only the stage projection — the live SSE
  subscription is never unmounted and keeps applying to the hidden
  live store (surfaced as a buffered-event count), so exit instantly
  restores live state including events that arrived during replay;
  replay never writes into the live store. Playback is rAF-driven at
  `1x/2x/5x/10x` with idle gaps >30s compressed. Reconstruction
  follows verified API assignee semantics — `awaiting_review`,
  `completed`, explicit `failed`, and `cancelled` keep the assignee
  (the plan sample cleared it on `awaiting_review`, which would break
  the Review Counter scene), `ready`/`pending` and `lease_expired`
  clear it, changes-requested resume keeps the previous assignee —
  and a Task enters the stage at its first Timeline event (creation
  outside the window seeds from that event's `fromStatus`), so Tasks
  never ghost in before they exist; Tasks with no events in the
  window are omitted. Speech bubbles use a 4s TTL in cursor time.
- **Pixel Soundscape:** synthesizes event tones with Web Audio (no
  assets), muted by default; the `AudioContext` is created only from
  a user gesture (HUD toggle, or first interaction when a persisted
  enabled preference exists), enable/volume persist in `localStorage`
  behind try/catch, playback is throttled, silenced while the document
  is hidden, and replay-crossing sounds are suppressed above `2x`
  (live sounds are suppressed during replay). All new strings ship in
  `en`, `ja`, `zh-CN`, and `zh-TW` under `workshop.{stream,replay,audio}`.

## Consequences

- No new persisted state: Timeline and Stream are read projections of
  `task_activities`; Replay reconstruction is approximate by design
  (status/assignee/bubbles derived from events, not snapshots).
- Timeline completeness is bounded (2000 Tasks, `limit` events);
  consumers must treat it as a window, not an audit export.
- Open local mode (`KOBO_REQUIRE_AUTH=false`) remains a trust boundary
  for these read endpoints, consistent with the other read surfaces.

## Addendum (2026-12-12): post-merge adversarial-review follow-up

The 16 medium findings from the post-merge review of PR #13 were fixed
locally (two — 24-hex handle shadowing and forged body `actorId` — had
already been closed by the PR #14 RBAC hardening):

- **Replay:** idle-gap compression rate derives from the original
  inter-event gap, so incremental rAF frames cross a 60s gap in ~2s at
  1x (previously exponential decay stalled playback); seed state never
  leaks present-day assignee/`archivedAt`, and non-Artisan actors are
  never seeded as assignees; creating a Project exits Replay and
  closes the Artisan Stream drawer.
- **Artisan Stream:** no synthesized live entries — only real
  server-attributed activities append directly, other Task events
  trigger a debounced refetch, with periodic/focus/reconnect resync,
  id-only dedupe, a 200-entry cap, and a badge bound to stream status.
- **Timeline:** `window=recent` is what Replay fetches (with a
  truncated-range label); opaque `(createdAt, _id)` cursor paging,
  page-referenced Task summaries only, lean/select queries and
  supporting indexes bound the work, and the roster is capped at 1000.
  Activities are deliberately not denormalized with `projectId`:
  legacy rows lack the field and there is no backfill path, so
  filtering on it would hide pre-existing history; the residual cost
  is an ids-only `$in` over the Project's Tasks.
- **Hit-testing/pointer:** targets resolve by visual z-order (footY),
  one desk target per alcove, touch targets expand toward 24 CSS px,
  the transform stays exact below 260px, and pan gestures (tracked by
  pointerId/button/max-distance, cancel never selects) cannot end in
  a click.
- **Soundscape:** oscillators are only created while the context is
  running, voices are capped, and volume rides a master gain.

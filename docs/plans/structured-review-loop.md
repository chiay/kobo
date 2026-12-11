# Kobo Feature Extension Spec: Structured Review Loop & Deliverables

Target repository: `chiay/kobo` (v0.2.0-alpha pnpm monorepo)
Recommended file path in repo: `docs/plans/structured-review-loop.md`

---

## Antigravity Execution Prompt

Copy this prompt into Antigravity after placing this file in your repo:

```text
Read @docs/plans/structured-review-loop.md and implement it in this repository on a new branch `feat/structured-review-loop`.

Follow the phases in strict order, adapting to local helper names and conventions where needed:
1. packages/shared: update domain.ts and schemas.ts (including computeSchemaFingerprint), then build @kobo/shared.
2. apps/api: update project.schema.ts, task.schema.ts, task.mapper.ts, ProjectsService, TasksService (review policy evaluation, review rounds, checklist validation, revision affinity), and add GET /api/projects/:projectId/reviews/pending.
3. apps/mcp: update api-client.ts and server.ts (deliverables + checklist support on complete_task/request_review, new get_review_feedback tool, new kobo://projects/{projectId}/reviews/pending resource).
4. apps/web: add Review Queue Drawer on the Review Counter, upgrade Task Inspector with the Review & Deliverables tab (typed artifact cards, interactive checklist, inline artifact comments, round history), add Review Policy controls to Project Settings, and add en/ja/zh-CN/zh-TW i18n keys.
5. tests/system: add Vitest tests covering all acceptance criteria below.

Run typecheck and tests after each package and fix any mismatches with current HEAD.
```

## Implementation Checklist

- [x] Phase 1: `packages/shared/src/domain.ts` and `packages/shared/src/schemas.ts` updated and `@kobo/shared` builds cleanly
- [x] Phase 2: `apps/api` schemas, mappers, review policy logic, versioned review rounds, checklist gating, and pending reviews endpoint complete
- [x] Phase 3: `apps/mcp` client methods, updated tools, `get_review_feedback` tool, and `kobo://projects/{projectId}/reviews/pending` resource complete
- [x] Phase 4: `apps/web` Review Queue Drawer, Task Inspector Review & Deliverables tab, Project Settings Review Policy UI, and i18n keys complete
- [x] Phase 5: Vitest system tests pass and `pnpm typecheck` / `pnpm test` are green

## Context & Design Goals

`chiay/kobo` already has `requireReview`, `awaiting_review`, `ResolveReviewSchema` (`approve` | `request_changes`), and `review_requested` / `review_resolved` activities. This extension upgrades the review workflow with:

1. **Typed Deliverable Artifacts:** Structured PR links, unified diffs, files, logs, screenshots, markdown reports, and URLs attached directly to review submissions (while keeping `TaskResult.artifacts?: string[]` backward-compatible).
2. **Acceptance Checklists & Gating:** Per-task `reviewChecklist` items with required flags that can gate Foreman approval when enabled by project policy.
3. **Versioned Review Rounds & Inline Feedback:** Full `reviewRounds[]` history with artifact-level comments (`ReviewComment`) and optional affinity (`preferredAssigneeId`) so the original Artisan picks up its own revisions first.
4. **Per-Project Review & Auto-Approve Policies:** Project-level defaults and tag/priority overrides (`requireReviewTags`, `autoApproveTags`, `autoApproveMaxPriority`).

---

## Phase 1: Shared Domain & Zod Schemas (`packages/shared`)

### 1.1 `packages/shared/src/domain.ts`

Add constants, interfaces, and default factory:

```ts
export const DELIVERABLE_KINDS = [
  'pr',
  'diff',
  'file',
  'log',
  'screenshot',
  'markdown',
  'url',
] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];

export interface DeliverableArtifact {
  id: string;
  kind: DeliverableKind;
  label: string;
  uri?: string;
  content?: string;
  mimeType?: string;
  metadata?: Record<string, unknown>;
}

export interface ReviewChecklistItem {
  id: string;
  label: string;
  required: boolean;
  checked: boolean;
  checkedBy?: string | null;
  note?: string;
}

export interface ReviewComment {
  id: string;
  artifactId?: string;
  checklistItemId?: string;
  body: string;
}

export interface ReviewRound {
  round: number;
  submittedBy: string;
  submittedAt: string;
  summary: string;
  deliverables: DeliverableArtifact[];
  status: 'pending' | 'approved' | 'changes_requested';
  reviewerId: string | null;
  reviewedAt: string | null;
  decisionMessage: string | null;
  comments: ReviewComment[];
}

export interface ProjectReviewPolicy {
  defaultRequireReview: boolean;
  autoApproveMaxPriority: TaskPriority | null;
  autoApproveTags: string[];
  requireReviewTags: string[];
  requireAllChecklistItems: boolean;
}

export function createDefaultReviewPolicy(): ProjectReviewPolicy {
  return {
    defaultRequireReview: false,
    autoApproveMaxPriority: null,
    autoApproveTags: [],
    requireReviewTags: [],
    requireAllChecklistItems: false,
  };
}

export interface ReviewFeedbackSummary {
  taskId: string;
  status: TaskStatus;
  revisionCount: number;
  latestRound: ReviewRound | null;
  uncheckedChecklistItems: ReviewChecklistItem[];
}

export interface PendingReviewItem {
  task: TaskSummary;
  latestRound: ReviewRound | null;
  waitingSince: string;
  deliverableCount: number;
}
```

**Extend existing types in `packages/shared/src/domain.ts`:**

- Add `'task.changes_requested'` and `'task.auto_approved'` to `WORKSHOP_EVENT_TYPES`.
- Add `reviewPolicy: ProjectReviewPolicy` to `Project`.
- Add `deliverables?: DeliverableArtifact[]` to `TaskResult`.
- Add `reviewChecklist: ReviewChecklistItem[]`, `reviewRounds: ReviewRound[]`, `revisionCount: number`, and `preferredAssigneeId: string | null` to `Task`.
- Add `revisionCount: number` to `TaskSummary`.

### 1.2 `packages/shared/src/schemas.ts`

Import `DELIVERABLE_KINDS` from `./domain.js` and add:

```ts
export const DeliverableKindSchema = z.enum(DELIVERABLE_KINDS);

export const DeliverableArtifactSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  kind: DeliverableKindSchema,
  label: z.string().min(1).max(200),
  uri: z.string().min(1).max(2000).optional(),
  content: z.string().max(50000).optional(),
  mimeType: z.string().min(1).max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ReviewChecklistItemInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  label: z.string().min(1).max(300),
  required: z.boolean().default(true),
  checked: z.boolean().default(false),
  note: z.string().max(500).optional(),
});

export const ReviewCommentInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  artifactId: z.string().min(1).optional(),
  checklistItemId: z.string().min(1).optional(),
  body: z.string().min(1).max(2000),
});

export const ProjectReviewPolicySchema = z.object({
  defaultRequireReview: z.boolean().default(false),
  autoApproveMaxPriority: TaskPrioritySchema.nullable().default(null),
  autoApproveTags: z.array(z.string().min(1)).default([]),
  requireReviewTags: z.array(z.string().min(1)).default([]),
  requireAllChecklistItems: z.boolean().default(false),
});
```

**Update existing Zod schemas in `packages/shared/src/schemas.ts`:**

- `CreateProjectSchema` & `UpdateProjectSchema`: add `reviewPolicy: ProjectReviewPolicySchema.optional()`.
- `TaskResultSchema`: add `deliverables: z.array(DeliverableArtifactSchema).optional()`.
- `CreateTaskSchema` & `UpdateTaskSchema`: add `reviewChecklist: z.array(ReviewChecklistItemInputSchema).default([])` (optional on update).
- `RequestReviewSchema` & `CompleteTaskSchema`: add `deliverables: z.array(DeliverableArtifactSchema).default([])` and `checkedChecklistIds: z.array(z.string().min(1)).optional()`.
- `ResolveReviewSchema`:
  ```ts
  export const ResolveReviewSchema = z.object({
    decision: z.enum(['approve', 'request_changes']),
    message: z.string().max(4000).default(''),
    foremanId: z.string().default('foreman'),
    comments: z.array(ReviewCommentInputSchema).default([]),
    checklistUpdates: z
      .array(
        z.object({
          id: z.string().min(1),
          checked: z.boolean(),
          note: z.string().max(500).optional(),
        }),
      )
      .optional(),
    reassignToSameArtisan: z.boolean().default(true),
  });
  ```
- Include `deliverableArtifact`, `reviewChecklistItemInput`, `reviewCommentInput`, `projectReviewPolicy`, and `deliverableKinds: DELIVERABLE_KINDS` inside `computeSchemaFingerprint()`.

---

## Phase 2: NestJS API (`apps/api`)

### 2.1 Mongoose Schemas & Mapper

- **`apps/api/src/projects/project.schema.ts`**:
  Add `@Prop({ type: Object, default: () => createDefaultReviewPolicy() }) reviewPolicy!: ProjectReviewPolicy;`.
  Update project mapper/service (`toProjectDto`, `createProject`, `updateProject`) to persist and return `reviewPolicy`.
- **`apps/api/src/tasks/task.schema.ts`**:
  Add:
  ```ts
  @Prop({ type: [Object], default: [] })
  reviewChecklist!: ReviewChecklistItem[];

  @Prop({ type: [Object], default: [] })
  reviewRounds!: ReviewRound[];

  @Prop({ type: Number, default: 0 })
  revisionCount!: number;

  @Prop({ type: String, default: null })
  preferredAssigneeId!: string | null;
  ```
- **`apps/api/src/tasks/task.mapper.ts`**:
  Include `reviewChecklist`, `reviewRounds`, `revisionCount`, and `preferredAssigneeId` in `toTaskDto`, and `revisionCount` in `toTaskSummaryDto`.

### 2.2 Review Policy & Round Logic (`apps/api/src/tasks/tasks.service.ts`)

#### Policy Evaluator

```ts
private shouldRequireReview(task: TaskDocument, policy: ProjectReviewPolicy): boolean {
  const tags = new Set((task.tags ?? []).map((t) => t.toLowerCase()));
  if (policy.requireReviewTags.some((t) => tags.has(t.toLowerCase()))) {
    return true;
  }
  if (task.requireReview) {
    return true;
  }
  if (policy.autoApproveTags.some((t) => tags.has(t.toLowerCase()))) {
    return false;
  }
  if (policy.autoApproveMaxPriority !== null && task.priority <= policy.autoApproveMaxPriority) {
    return false;
  }
  return policy.defaultRequireReview;
}
```

#### Normalizing Deliverables & Applying Checklist Updates

- Helper `normalizeDeliverables(items)`: assigns `id: item.id || crypto.randomUUID()` to each `DeliverableArtifact`.
- Helper `applyChecklistSelfChecks(doc, checkedIds, actorId)`: marks matching `reviewChecklist` items `checked = true, checkedBy = actorId`.

#### `requestReview` & `completeTask`

1. Fetch the task's project (`projectsService.getProjectById(doc.projectId)`) to read `reviewPolicy`.
2. In `completeTask`: evaluate `const needsReview = this.shouldRequireReview(doc, policy)`.
   - If `needsReview` is `true` (or in `requestReview` unconditionally):
     - Merge deliverables from `parsed.data.deliverables` and `parsed.data.result?.deliverables`.
     - Append a new `ReviewRound`:
       ```ts
       doc.reviewRounds.push({
         round: (doc.reviewRounds?.length ?? 0) + 1,
         submittedBy: actorId,
         submittedAt: now.toISOString(),
         summary: summaryText,
         deliverables: normalizedDeliverables,
         status: 'pending',
         reviewerId: null,
         reviewedAt: null,
         decisionMessage: null,
         comments: [],
       });
       ```
     - Apply `checkedChecklistIds` if provided, set `status = 'awaiting_review'`, clear `leaseExpiresAt`, release Artisan slot (`releaseTaskSlot`), log `review_requested`, and emit `'task.awaiting_review'`.
   - If `needsReview` is `false` in `completeTask`:
     - Transition directly to `'completed'`. If `policy.defaultRequireReview` was `true` (meaning an auto-approve rule bypassed review), log an extra `review_resolved` (`actorType: 'system', actorId: 'policy'`) activity and emit `'task.auto_approved'` alongside `'task.completed'`.

#### `resolveReview(taskId, raw)`

```ts
async resolveReview(taskId: string, raw: unknown): Promise<TaskCompletionResult> {
  const parsed = ResolveReviewSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BadRequestException(z.flattenError(parsed.error));
  }
  const doc = await this.findTaskOrThrow(taskId);
  this.assertTaskMutable(doc, 'resolve review on');
  if (doc.status !== 'awaiting_review') {
    throw new BadRequestException(`Task is not awaiting_review (current: ${doc.status})`);
  }

  const project = await this.projectsService.getProjectById(doc.projectId);
  const policy = project.reviewPolicy ?? createDefaultReviewPolicy();
  const now = this.clock.now();

  if (parsed.data.checklistUpdates?.length) {
    const updateMap = new Map(parsed.data.checklistUpdates.map((u) => [u.id, u]));
    doc.reviewChecklist = (doc.reviewChecklist ?? []).map((item) => {
      const upd = updateMap.get(item.id);
      if (!upd) return item;
      return {
        ...item,
        checked: upd.checked,
        checkedBy: upd.checked ? parsed.data.foremanId : null,
        note: upd.note ?? item.note,
      };
    });
  }

  const latestRound = [...(doc.reviewRounds ?? [])].reverse().find((r) => r.status === 'pending');

  if (parsed.data.decision === 'approve') {
    if (policy.requireAllChecklistItems) {
      const missing = (doc.reviewChecklist ?? []).filter((i) => i.required && !i.checked);
      if (missing.length > 0) {
        throw new BadRequestException({
          code: 'CHECKLIST_INCOMPLETE',
          message: 'All required review checklist items must be checked before approval',
          missingItemIds: missing.map((i) => i.id),
        });
      }
    }

    if (latestRound) {
      latestRound.status = 'approved';
      latestRound.reviewerId = parsed.data.foremanId;
      latestRound.reviewedAt = now.toISOString();
      latestRound.decisionMessage = parsed.data.message || null;
      latestRound.comments = parsed.data.comments.map((c) => ({ ...c, id: c.id || crypto.randomUUID() }));
    }

    doc.status = 'completed';
    doc.preferredAssigneeId = null;
    doc.markModified('reviewRounds');
    doc.markModified('reviewChecklist');
    await doc.save();

    await this.activityModel.create({
      taskId: doc._id.toString(),
      actorType: 'foreman',
      actorId: parsed.data.foremanId,
      kind: 'review_resolved',
      message: parsed.data.message || 'Review approved',
      fromStatus: 'awaiting_review',
      toStatus: 'completed',
    });

    const dto = toTaskDto(doc);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.completed',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    const unblockedTasks = await this.unblockDependents(doc._id.toString());
    return { ...dto, unblockedTasks };
  }

  // decision === 'request_changes'
  const previousSubmitter = latestRound?.submittedBy ?? doc.assigneeId;
  if (latestRound) {
    latestRound.status = 'changes_requested';
    latestRound.reviewerId = parsed.data.foremanId;
    latestRound.reviewedAt = now.toISOString();
    latestRound.decisionMessage = parsed.data.message || null;
    latestRound.comments = parsed.data.comments.map((c) => ({ ...c, id: c.id || crypto.randomUUID() }));
  }

  doc.status = 'ready';
  doc.assigneeId = null;
  doc.revisionCount = (doc.revisionCount ?? 0) + 1;
  doc.preferredAssigneeId = parsed.data.reassignToSameArtisan ? (previousSubmitter ?? null) : null;
  doc.markModified('reviewRounds');
  doc.markModified('reviewChecklist');
  await doc.save();

  await this.activityModel.create({
    taskId: doc._id.toString(),
    actorType: 'foreman',
    actorId: parsed.data.foremanId,
    kind: 'review_resolved',
    message: parsed.data.message || 'Changes requested by Foreman',
    fromStatus: 'awaiting_review',
    toStatus: 'ready',
    metadata: { revisionCount: doc.revisionCount, commentCount: parsed.data.comments.length },
  });

  const dto = toTaskDto(doc);
  this.eventEmitter.emit('workshop.event', {
    type: 'task.changes_requested',
    projectId: dto.projectId,
    payload: { task: dto, round: latestRound ?? null },
  });
  this.eventEmitter.emit('workshop.event', {
    type: 'task.ready',
    projectId: dto.projectId,
    payload: { task: dto },
  });
  return { ...dto, unblockedTasks: [] };
}
```

#### Revision Affinity & Pending Reviews Endpoint

- In `TasksService.scoreCandidate` (or `claimNextTask`): add `+80` points when `task.preferredAssigneeId === artisan.handle` so the original Artisan prioritizes its own requested revision without blocking other Artisans if it goes offline.
- Add `getReviewFeedback(taskId): Promise<ReviewFeedbackSummary>` and `listPendingReviews(projectId): Promise<PendingReviewItem[]>` on `TasksService`.
- Expose:
  - `GET /api/tasks/:taskId/review-feedback`
  - `GET /api/projects/:projectId/reviews/pending`

---

## Phase 3: MCP Server (`apps/mcp`)

### 3.1 `apps/mcp/src/api-client.ts`

- Update `completeTask` and `requestReview` to forward `deliverables` and `checkedChecklistIds`.
- Add `getReviewFeedback(taskId: string): Promise<ReviewFeedbackSummary>` (`GET /api/tasks/:id/review-feedback`).
- Add `listPendingReviews(projectId: string): Promise<PendingReviewItem[]>` (`GET /api/projects/:id/reviews/pending`).

### 3.2 `apps/mcp/src/server.ts`

| Tool / Resource                               | Change           | Input / Output Notes                                                                                                                          |
| :-------------------------------------------- | :--------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| `complete_task`                               | Update           | Add `deliverables: z.array(DeliverableArtifactSchema).optional()`, `checkedChecklistIds: z.array(z.string().min(1)).optional()`               |
| `request_review`                              | Update           | Add `deliverables: z.array(DeliverableArtifactSchema).optional()`, `checkedChecklistIds: z.array(z.string().min(1)).optional()`               |
| `get_review_feedback`                         | **New Tool**     | Input `{ taskId: z.string().min(1) }` -> returns `ReviewFeedbackSummary` (latest round comments, decision message, unchecked checklist items) |
| `kobo://tasks/{taskId}`                       | Update           | Payload now includes `reviewChecklist`, `revisionCount`, and `reviewRounds`                                                                   |
| `kobo://projects/{projectId}/reviews/pending` | **New Resource** | `ResourceTemplate` returning `PendingReviewItem[]` JSON                                                                                       |

---

## Phase 4: React Dashboard (`apps/web`)

### 4.1 Review Queue Drawer (`apps/web/src/components/ReviewQueueDrawer.tsx`)

- Wire clicking the amber lantern / Review Counter on `/` and `/atelier` (plus a header pill when `awaitingReviewCount > 0`) to open a slide-over drawer.
- Lists all `awaiting_review` tasks sorted oldest-first, displaying:
  - Task title, `@handle` submitter badge, relative wait time, and deliverable count summary (e.g., `1 PR · 2 diffs`).
  - Click opens the Task Inspector directly to the **Review & Deliverables** tab.

### 4.2 Task Inspector — Review & Deliverables Tab

Add a dedicated tab in the Task Inspector modal when `reviewRounds.length > 0`, `reviewChecklist.length > 0`, or `status === 'awaiting_review'`:

- **Typed Deliverable Cards (`DeliverableCard.tsx`):**
  - `pr` / `url`: external link card with icon and open-in-new-tab button.
  - `diff`: monospace scrollable container highlighting `+` lines (`bg-emerald-950/50 text-emerald-300`) and `-` lines (`bg-rose-950/50 text-rose-300`).
  - `markdown`: rendered via existing `react-markdown` + `remark-gfm`.
  - `screenshot`: inline thumbnail (`<img>` using `uri`) with click-to-expand modal lightbox.
  - `log` / `file`: collapsible `<pre>` block with copy button.
  - Every card includes a **`+ Comment`** button that adds a draft `ReviewComment` referencing `artifactId`.
- **Interactive Acceptance Checklist:**
  - Checkboxes for each `ReviewChecklistItem` (required items badged `Required`).
  - Track local edits in `checklistUpdates` and disable the **Approve** button with an explanatory tooltip if `project.reviewPolicy.requireAllChecklistItems` is enabled and required items remain unchecked.
- **Foreman Decision Bar:**
  - Summary note `<textarea>`, draft inline comments list (removable), checkbox **"Prefer same Artisan (`@handle`)"** (`reassignToSameArtisan`, default `true`), and **Approve** (emerald) / **Request Changes** (amber) buttons calling `POST /api/tasks/:id/resolve-review`.
- **Review Round History:** Collapsible accordion showing previous rounds (`Round 1 — Changes Requested`, `Round 2 — Pending`) with their deliverables and inline comments.

### 4.3 Project Settings Modal — Review Policy Section

Add a **Review Policy** form section calling `PATCH /api/projects/:id` with `reviewPolicy`:

- Toggle: `Default require review for all tasks`
- Select: `Auto-approve up to priority` (`Disabled`, `Low (0)`, `Medium (1)`)
- Tag inputs: `Auto-approve tags` and `Always require review tags`
- Toggle: `Require all checklist items before approval`

### 4.4 i18n Keys (`apps/web/src/i18n/`)

Add matching keys across `en`, `ja`, `zh-CN`, and `zh-TW`:

- `review.queue.{title,empty,waitingFor,deliverablesCount}`
- `review.deliverables.{title,addComment,commentPlaceholder,copy,openLink}`
- `review.checklist.{title,required,incompleteHint}`
- `review.actions.{approve,requestChanges,preferSameArtisan,summaryPlaceholder}`
- `review.rounds.{heading,pending,approved,changesRequested}`
- `project.reviewPolicy.{title,defaultRequire,autoApprovePriority,autoApproveTags,requireReviewTags,requireAllChecklist}`

---

## Phase 5: Verification & System Tests (`tests/system/`)

Add Vitest test cases covering:

1. **Structured deliverables & round versioning:** Submit `complete_task` on a `requireReview: true` task with `diff` + `pr` deliverables -> verify `reviewRounds[0]` is `pending` with generated artifact IDs -> Foreman resolves with `request_changes` + inline `artifactId` comment -> verify `status === 'ready'`, `revisionCount === 1`, `preferredAssigneeId === submitter`, and `get_review_feedback` returns the comment.
2. **Revision affinity:** With two eligible Artisans, verify the Artisan matching `preferredAssigneeId` wins `claim_next_task` for the revised task, while another Artisan can still claim it if the preferred Artisan is offline/at cap.
3. **Checklist gating:** Enable `requireAllChecklistItems: true` on project -> Foreman `approve` fails with `CHECKLIST_INCOMPLETE` when a required item is unchecked -> passing `checklistUpdates` checking the item succeeds and transitions to `completed` + unblocks dependents.
4. **Project review policies:** Verify `autoApproveMaxPriority: 0` auto-approves a `Low` task (`task.auto_approved` emitted), while a tag in `requireReviewTags` overrides auto-approve and routes to `awaiting_review`.

### Verification Commands

```bash
pnpm --filter @kobo/shared build
pnpm typecheck
pnpm test
```

---

## Implementation Notes & Deviations (2026-12-11, `feat/structured-review-loop`)

Implemented as specified, with these deliberate deviations/refinements (see
ADR 0019):

- **Atomic resolve:** `resolveReview` computes the post-update checklist and
  review rounds in memory first; the `CHECKLIST_INCOMPLETE` gate throws
  before any write, and the winning conditioned `atomicTransition` persists
  checklist + round mutation + status in one update (no `doc.save()` path).
  `completeTask` / `requestReview` likewise append the new round inside the
  atomic transition.
- **H1 slot reconciliation on `request_changes`:** if the submitter's
  concurrency slot can be re-reserved, the Task returns to `in_progress`
  with the submitter and `preferredAssigneeId` is cleared (affinity is
  moot). At cap (or unregistered), it returns to `ready` unassigned with
  `preferredAssigneeId = submitter` when `reassignToSameArtisan` is true.
  (Superseded by the ADR 0019 hardening addendum: the flag, budget, and
  strict-routing eligibility now also gate the `in_progress` resume.)
- **Auto-approve definition:** `task.auto_approved` (plus a system
  `review_resolved` activity) fires only when `defaultRequireReview` is on
  but an auto-approve tag/priority rule bypassed review.
  `task.requireReview` and `requireReviewTags` always win and never count
  as a bypass. Explicit `request_review` always awaits review regardless of
  policy.
- **Deliverable URI safety:** `uri` is restricted to `http://` / `https://`
  in the shared Zod schema, and the dashboard re-checks before rendering
  anchors or screenshot `<img>` sources (`rel="noopener noreferrer"`).
  Markdown deliverables render through the existing safe
  `MarkdownDescription` path (no `rehype-raw`, no Markdown `<img>`).
- **Caps:** at most 20 deliverables per round (top-level + `result`
  merged), 100 checklist items, 50 review comments, 100 checklist updates,
  50 policy tags per list. Duplicate deliverable/checklist/comment ids are
  regenerated; free-form `metadata` is stripped of prototype-pollution keys
  (`__proto__`, `constructor`, `prototype`).
- **Affinity is scoring-only:** `preferredAssigneeId` adds +80 in
  `claim_next_task` scoring and is cleared on claim, submission, and
  approval. It never bypasses strict capability routing, concurrency caps,
  budget, or artisan registration.
- **Legacy data:** missing `reviewPolicy` / checklist / rounds default to
  empty/default policy; orphaned Tasks (project not found) keep pre-policy
  behaviour. `getReviewFeedback.uncheckedChecklistItems` includes optional
  items; callers filter on `required` for the gating subset.
- **Web:** the Review Queue drawer reads
  `GET /api/projects/:id/reviews/pending` (falling back to deriving from
  task state), the Task Inspector gained a Review & Deliverables tab that
  replaces the previous inline review gate (decision bar only while
  `awaiting_review`), and a new Project Settings modal hosts the Review
  Policy form (no settings modal existed before).

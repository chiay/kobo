# Kobo Feature Extension Spec: Capability-Matched Routing, Concurrency Caps & Token/Cost Telemetry

Target repository: `chiay/kobo` (v0.2.0-alpha pnpm monorepo)
Recommended file path in repo: `docs/plans/routing-concurrency-telemetry.md`

---

## Antigravity Execution Prompt

Copy this prompt into Antigravity after placing this file in your repo:

```text
Read @docs/plans/routing-concurrency-telemetry.md and implement it in this repository on a new branch `feat/routing-concurrency-telemetry`.

Follow the phases in strict order, adapting to local helper names and conventions where needed:
1. packages/shared: update domain.ts and schemas.ts, then build @kobo/shared.
2. apps/api: update Mongoose schemas, task.mapper.ts, add TelemetryService, update ArtisansService, TasksService, WorkshopSchedulerService, and wire module/controller endpoints.
3. apps/mcp: update api-client.ts and server.ts tools + kobo://projects/{projectId}/telemetry resource, matching existing local response helpers.
4. apps/web: wire SSE events, add ArtisanSlotBar, unroutable/budget alerts, TelemetryModal, Canvas2D slot badge, and i18n keys across en, ja, zh-CN, zh-TW.
5. tests/system: add Vitest tests covering all acceptance criteria below.

Run typecheck and tests after each package and fix any mismatches with current HEAD.
```

## Implementation Checklist

- [ ] Phase 1: `packages/shared/src/domain.ts` and `packages/shared/src/schemas.ts` updated and `@kobo/shared` builds cleanly
- [ ] Phase 2: `apps/api` Mongoose schemas, `task.mapper.ts`, `TelemetryService`, `ArtisansService`, `TasksService`, `WorkshopSchedulerService`, and controller/module wiring complete
- [ ] Phase 3: `apps/mcp/src/api-client.ts` and `apps/mcp/src/server.ts` updated with new parameters and `kobo://projects/{projectId}/telemetry`
- [ ] Phase 4: `apps/web` SSE handlers, `ArtisanSlotBar`, Canvas2D slot badge, unroutable/budget alerts, `TelemetryModal`, and i18n entries complete
- [ ] Phase 5: Vitest system tests pass and `pnpm typecheck` / `pnpm test` are green

## Context & Gaps Addressed

1. **Capability routing:** `TaskModel` already stores `requiredCapabilities` and `claimNextTask` performs an exact-subset query, but `claimTask(taskId)` does not enforce `requiredCapabilities`, there is no wildcard (`lang:*`) or preference/specialization scoring, and tasks with no matching online Artisans remain in `ready` without alerting the Foreman.
2. **Concurrency caps & multi-lease renewal:** `ArtisanModel` tracks only a single `currentTaskId: string | null` and does not enforce concurrency limits. Claiming a second task overwrites `currentTaskId`, causing `artisansService.heartbeat()` to stop renewing the earlier task's lease and `sweepExpiredLeases()` to clear `currentTaskId` indiscriminately.
3. **Token/cost telemetry & budgets:** `TaskResult` and `TaskActivity` only carry untyped `metadata`, and failed or lease-expired attempts lose token/cost spend because `postStatus` and `failTask` do not accept structured usage payloads.

All schema additions are strictly optional or defaulted (`maxConcurrentTasks: 1`, `routingMode: 'strict'`, `preferredCapabilities: []`) so existing API/MCP clients continue to work without breaking changes.

---

## Phase 1: Shared Domain & Zod Schemas (`packages/shared`)

### 1.1 `packages/shared/src/domain.ts`

```diff
--- a/packages/shared/src/domain.ts
+++ b/packages/shared/src/domain.ts
@@ -71,6 +71,12 @@ export const WORKSHOP_STATIONS = [
 ] as const;
 export type WorkshopStation = (typeof WORKSHOP_STATIONS)[number];

+export const ROUTING_MODES = ['strict', 'prefer_match'] as const;
+export type RoutingMode = (typeof ROUTING_MODES)[number];
+
+export const CLAIM_REJECTION_REASONS = ['no_matching_tasks', 'concurrency_cap_reached'] as const;
+export type ClaimRejectionReason = (typeof CLAIM_REJECTION_REASONS)[number];
+
 export const WORKSHOP_EVENT_TYPES = [
   'task.created',
   'task.updated',
@@ -83,6 +89,8 @@ export const WORKSHOP_EVENT_TYPES = [
   'task.cancelled',
   'task.archived',
   'task.unarchived',
+  'task.unroutable',
+  'task.budget_exceeded',
   'artisan.presence',
 ] as const;
 export type WorkshopEventType = (typeof WORKSHOP_EVENT_TYPES)[number];
@@ -97,6 +105,7 @@ export const ACTIVITY_KINDS = [
   'comment',
   'archived',
   'unarchived',
+  'usage_recorded',
 ] as const;
 export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

@@ -162,13 +171,61 @@ export function resolveSpriteConfig(config: SpriteConfig, handle: string): Resol
   };
 }

+export interface UsageMetrics {
+  provider?: string;
+  model: string;
+  inputTokens: number;
+  outputTokens: number;
+  cacheReadTokens?: number;
+  cacheWriteTokens?: number;
+  costUsd?: number;
+  durationMs?: number;
+}
+
+export interface ModelUsageRollup {
+  inputTokens: number;
+  outputTokens: number;
+  cacheReadTokens: number;
+  cacheWriteTokens: number;
+  costUsd: number;
+  durationMs: number;
+  calls: number;
+}
+
+export interface UsageRollup {
+  totalInputTokens: number;
+  totalOutputTokens: number;
+  totalCacheReadTokens: number;
+  totalCacheWriteTokens: number;
+  totalCostUsd: number;
+  totalDurationMs: number;
+  byModel: Record<string, ModelUsageRollup>;
+}
+
+export function createEmptyUsageRollup(): UsageRollup {
+  return {
+    totalInputTokens: 0,
+    totalOutputTokens: 0,
+    totalCacheReadTokens: 0,
+    totalCacheWriteTokens: 0,
+    totalCostUsd: 0,
+    totalDurationMs: 0,
+    byModel: {},
+  };
+}
+
+export function matchesCapability(required: string, offered: string): boolean {
+  const req = required.trim().toLowerCase();
+  const off = offered.trim().toLowerCase();
+  if (!req || !off) return false;
+  if (off === '*' || off === req) return true;
+  if (off.endsWith(':*')) {
+    return req.startsWith(off.slice(0, -1));
+  }
+  return false;
+}
+
+export function getMissingCapabilities(required: string[], offered: string[]): string[] {
+  return required.filter((req) => !offered.some((off) => matchesCapability(req, off)));
+}
+
 export interface Artisan {
   id: string;
   handle: string;
   name: string;
   capabilities: string[];
   spriteConfig: SpriteConfig;
   presenceStatus: ArtisanPresence;
+  maxConcurrentTasks: number;
+  activeTaskIds: string[];
+  /** @deprecated Derived from activeTaskIds[0] ?? null for backward compatibility. */
   currentTaskId: string | null;
+  usageTotals: UsageRollup;
   hasApiKey: boolean;
   lastSeenAt: string;
   createdAt: string;
@@ -191,6 +248,8 @@ export interface Task {
   priority: TaskPriority;
   tags: string[];
   requiredCapabilities: string[];
+  preferredCapabilities: string[];
+  routingMode: RoutingMode;
   blockedBy: string[];
   scheduledAt: string | null;
   requireReview: boolean;
@@ -199,6 +258,9 @@ export interface Task {
   leaseExpiresAt: string | null;
   retryCount: number;
   maxRetries: number;
+  budgetUsd: number | null;
+  usageTotals: UsageRollup;
+  unroutableNotifiedAt: string | null;
   result: TaskResult | null;
   failureReason: string | null;
   archivedAt: string | null;
@@ -215,6 +277,7 @@ export interface TaskActivity {
   message: string;
   fromStatus: TaskStatus | null;
   toStatus: TaskStatus | null;
+  usage?: UsageMetrics;
   metadata?: Record<string, unknown>;
   createdAt: string;
 }
@@ -254,10 +317,13 @@ export interface TaskSummary {
   priority: TaskPriority;
   tags: string[];
   requiredCapabilities: string[];
+  preferredCapabilities: string[];
+  routingMode: RoutingMode;
   blockedBy: string[];
   requireReview: boolean;
   assigneeId: string | null;
+  budgetUsd: number | null;
+  totalCostUsd: number;
   archivedAt: string | null;
   updatedAt: string;
 }
@@ -295,6 +361,32 @@ export interface TaskDetail extends Task {
   activities: TaskActivity[];
 }

+export interface ClaimNextTaskResult {
+  task: Task | null;
+  activeCount: number;
+  maxConcurrentTasks: number;
+  reason?: ClaimRejectionReason;
+}
+
+export interface HeartbeatArtisanResult {
+  artisan: Artisan;
+  renewedTaskIds: string[];
+}
+
+export interface ProjectTelemetrySummary {
+  projectId: string;
+  usage: UsageRollup;
+  taskCounts: {
+    total: number;
+    completed: number;
+    failed: number;
+    inProgress: number;
+  };
+  totalRetries: number;
+  budgetExceededTaskIds: string[];
+  byArtisan: Record<string, { handle: string; costUsd: number; completedTasks: number; failedTasks: number }>;
+}
+
 export interface WorkshopEventEnvelope<T = Record<string, unknown>> {
   eventId: string;
   type: WorkshopEventType;
```

### 1.2 `packages/shared/src/schemas.ts`

```diff
--- a/packages/shared/src/schemas.ts
+++ b/packages/shared/src/schemas.ts
@@ -3,6 +3,7 @@ import {
   ARCHIVABLE_TASK_STATUSES,
   ARTISAN_ACCESSORIES,
   HAIR_STYLES,
+  ROUTING_MODES,
   SKIN_TONES,
   SPRITE_ARCHETYPES,
   TASK_ARCHIVE_FILTERS,
@@ -17,6 +18,18 @@ export const SkinToneSchema = z.enum(SKIN_TONES);
 export const HairStyleSchema = z.enum(HAIR_STYLES);
 export const ArtisanAccessorySchema = z.enum(ARTISAN_ACCESSORIES);
 export const WorkshopEventTypeSchema = z.enum(WORKSHOP_EVENT_TYPES);
+export const RoutingModeSchema = z.enum(ROUTING_MODES);
+
+export const UsageMetricsSchema = z.object({
+  provider: z.string().min(1).max(64).optional(),
+  model: z.string().min(1).max(120),
+  inputTokens: z.number().int().min(0),
+  outputTokens: z.number().int().min(0),
+  cacheReadTokens: z.number().int().min(0).default(0),
+  cacheWriteTokens: z.number().int().min(0).default(0),
+  costUsd: z.number().min(0).optional(),
+  durationMs: z.number().int().min(0).optional(),
+});

 export const SpriteConfigSchema = z.object({
   archetype: SpriteArchetypeSchema.default('blacksmith'),
@@ -64,12 +77,14 @@ export const RegisterArtisanSchema = z.object({
     .regex(/^[a-z0-9_-]+$/i),
   name: z.string().min(1).max(120),
   capabilities: z.array(z.string().min(1)).default([]),
+  maxConcurrentTasks: z.number().int().min(1).max(20).default(1),
   spriteConfig: SpriteConfigSchema.optional(),
 });

 export const UpdateArtisanSchema = z.object({
   name: z.string().min(1).max(120).optional(),
   capabilities: z.array(z.string().min(1)).optional(),
+  maxConcurrentTasks: z.number().int().min(1).max(20).optional(),
   spriteConfig: SpriteConfigSchema.optional(),
 });

@@ -87,11 +102,14 @@ export const CreateTaskSchema = z.object({
   priority: TaskPrioritySchema.default(1),
   tags: z.array(z.string().min(1)).default([]),
   requiredCapabilities: z.array(z.string().min(1)).default([]),
+  preferredCapabilities: z.array(z.string().min(1)).default([]),
+  routingMode: RoutingModeSchema.default('strict'),
   blockedBy: z.array(z.string().min(1)).default([]),
   scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
   requireReview: z.boolean().default(false),
   leaseDurationSeconds: z.number().int().min(10).max(86400).default(900),
   maxRetries: z.number().int().min(0).max(20).default(3),
+  budgetUsd: z.number().positive().nullable().optional(),
   actorId: z.string().min(1).optional(),
 });

@@ -101,11 +119,14 @@ export const UpdateTaskSchema = z.object({
   priority: TaskPrioritySchema.optional(),
   tags: z.array(z.string().min(1)).optional(),
   requiredCapabilities: z.array(z.string().min(1)).optional(),
+  preferredCapabilities: z.array(z.string().min(1)).optional(),
+  routingMode: RoutingModeSchema.optional(),
   blockedBy: z.array(z.string().min(1)).optional(),
   parentTaskId: z.string().min(1).nullable().optional(),
   scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
   requireReview: z.boolean().optional(),
   leaseDurationSeconds: z.number().int().min(10).max(86400).optional(),
   maxRetries: z.number().int().min(0).max(20).optional(),
+  budgetUsd: z.number().positive().nullable().optional(),
   actorId: z.string().min(1).optional(),
 });

@@ -129,6 +150,7 @@ export const GetTaskQuerySchema = z.object({
 export const ClaimNextTaskSchema = z.object({
   projectId: z.string().optional(),
   artisanId: z.string().optional(),
+  capabilitiesOverride: z.array(z.string().min(1)).optional(),
 });

 export const ClaimTaskSchema = z.object({
@@ -143,11 +165,13 @@ export const PostTaskStatusSchema = z.object({
   message: z.string().min(1).max(4000),
   actorId: z.string().optional(),
   actorType: z.enum(['artisan', 'foreman', 'system']).optional(),
+  usage: UsageMetricsSchema.optional(),
 });

 export const RequestReviewSchema = z.object({
   message: z.string().min(1).max(4000),
   actorId: z.string().optional(),
+  usage: UsageMetricsSchema.optional(),
 });

 export const ResolveReviewSchema = z.object({
@@ -159,11 +183,13 @@ export const ResolveReviewSchema = z.object({
 export const CompleteTaskSchema = z.object({
   result: TaskResultSchema,
   actorId: z.string().optional(),
+  usage: UsageMetricsSchema.optional(),
 });

 export const FailTaskSchema = z.object({
   reason: z.string().min(1).max(4000),
   actorId: z.string().optional(),
+  usage: UsageMetricsSchema.optional(),
 });

 export const ReleaseTaskSchema = z.object({
@@ -186,6 +212,7 @@ export type ListTasksQuery = z.input<typeof ListTasksQuerySchema>;
 export type GetTaskQuery = z.input<typeof GetTaskQuerySchema>;
 export type ResolveReviewInput = z.input<typeof ResolveReviewSchema>;
 export type ArchiveCompletedTasksInput = z.input<typeof ArchiveCompletedTasksSchema>;
+export type UsageMetricsInput = z.input<typeof UsageMetricsSchema>;

 function computeSchemaFingerprint(): string {
   const schemas = {
@@ -195,6 +222,7 @@ function computeSchemaFingerprint(): string {
     registerArtisan: RegisterArtisanSchema,
     updateArtisan: UpdateArtisanSchema,
     spriteConfig: SpriteConfigSchema,
+    usageMetrics: UsageMetricsSchema,
     taskResult: TaskResultSchema,
     createTask: CreateTaskSchema,
     updateTask: UpdateTaskSchema,
@@ -227,6 +255,7 @@ function computeSchemaFingerprint(): string {
     skinTones: SKIN_TONES,
     hairStyles: HAIR_STYLES,
     artisanAccessories: ARTISAN_ACCESSORIES,
+    routingModes: ROUTING_MODES,
     workshopEventTypes: WORKSHOP_EVENT_TYPES,
   };
```

---

## Phase 2: NestJS API (`apps/api`)

### 2.1 Mongoose Schemas & Mapper

#### `apps/api/src/artisans/artisan.schema.ts`

Add to `ArtisanModel`:

- `@Prop({ type: Number, default: 1 }) maxConcurrentTasks!: number;`
- `@Prop({ type: [String], default: [], index: true }) activeTaskIds!: string[];`
- `@Prop({ type: Object, default: () => createEmptyUsageRollup() }) usageTotals!: UsageRollup;`

#### `apps/api/src/tasks/task.schema.ts`

Add to `TaskModel`:

- `@Prop({ type: [String], default: [] }) preferredCapabilities!: string[];`
- `@Prop({ type: String, default: 'strict' }) routingMode!: RoutingMode;`
- `@Prop({ type: Number, default: null }) budgetUsd!: number | null;`
- `@Prop({ type: Object, default: () => createEmptyUsageRollup() }) usageTotals!: UsageRollup;`
- `@Prop({ type: Date, default: null }) unroutableNotifiedAt!: Date | null;`
- Add index: `TaskSchema.index({ status: 1, archivedAt: 1, priority: -1, createdAt: 1 });`

#### `apps/api/src/tasks/task-activity.schema.ts`

Add to `TaskActivityModel`:

- `@Prop({ type: Object, default: undefined }) usage?: UsageMetrics;`
- Add index: `TaskActivitySchema.index({ 'usage.model': 1, createdAt: -1 });`

#### `apps/api/src/tasks/task.mapper.ts`

Map the new fields in `toTaskDto`, `toTaskSummaryDto`, and `toActivityDto`:

- `toTaskDto`: `preferredCapabilities`, `routingMode`, `budgetUsd`, `usageTotals`, `unroutableNotifiedAt`
- `toTaskSummaryDto`: `preferredCapabilities`, `routingMode`, `budgetUsd`, `totalCostUsd: doc.usageTotals?.totalCostUsd ?? 0`
- `toActivityDto`: `...(doc.usage ? { usage: doc.usage } : {})`

### 2.2 New `TelemetryService` (`apps/api/src/tasks/telemetry.service.ts`)

```ts
import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Model } from 'mongoose';
import {
  createEmptyUsageRollup,
  type ProjectTelemetrySummary,
  type UsageMetrics,
  type UsageRollup,
} from '@kobo/shared';
import { ArtisanModel, type ArtisanDocument } from '../artisans/artisan.schema';
import { TaskModel, type TaskDocument } from './task.schema';
import { toTaskDto } from './task.mapper';

interface ModelRate {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
}

const DEFAULT_MODEL_RATES: Record<string, ModelRate> = {
  'claude-sonnet-4-6': { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3 },
  'claude-opus-4-6': { inputPerMillion: 15, outputPerMillion: 75, cacheReadPerMillion: 1.5 },
  'gemini-2.5-pro': { inputPerMillion: 1.25, outputPerMillion: 10, cacheReadPerMillion: 0.31 },
  'gemini-2.5-flash': { inputPerMillion: 0.15, outputPerMillion: 0.6, cacheReadPerMillion: 0.0375 },
};

function sanitizeModelKey(model: string): string {
  return model.trim().replace(/[.$]/g, '_') || 'unknown';
}

@Injectable()
export class TelemetryService {
  private readonly rates: Record<string, ModelRate>;

  constructor(
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(ArtisanModel.name)
    private readonly artisanModel: Model<ArtisanDocument>,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
  ) {
    let customRates: Record<string, ModelRate> = {};
    if (process.env.KOBO_MODEL_PRICING_JSON) {
      try {
        customRates = JSON.parse(process.env.KOBO_MODEL_PRICING_JSON);
      } catch {
        // Ignore malformed env override; fall back to defaults
      }
    }
    this.rates = { ...DEFAULT_MODEL_RATES, ...customRates };
  }

  estimateCostUsd(usage: UsageMetrics): number {
    if (typeof usage.costUsd === 'number') return usage.costUsd;
    const rate = this.rates[usage.model];
    if (!rate) return 0;
    const input = (usage.inputTokens / 1_000_000) * rate.inputPerMillion;
    const output = (usage.outputTokens / 1_000_000) * rate.outputPerMillion;
    const cacheRead = ((usage.cacheReadTokens ?? 0) / 1_000_000) * (rate.cacheReadPerMillion ?? 0);
    const cacheWrite =
      ((usage.cacheWriteTokens ?? 0) / 1_000_000) * (rate.cacheWritePerMillion ?? 0);
    return Number((input + output + cacheRead + cacheWrite).toFixed(6));
  }

  async recordUsage(
    task: TaskDocument,
    artisanHandleOrId: string | null,
    usage?: UsageMetrics,
  ): Promise<{ resolvedUsage?: UsageMetrics; updatedTask: TaskDocument }> {
    if (!usage) return { updatedTask: task };

    const costUsd = this.estimateCostUsd(usage);
    const resolvedUsage: UsageMetrics = {
      ...usage,
      cacheReadTokens: usage.cacheReadTokens ?? 0,
      cacheWriteTokens: usage.cacheWriteTokens ?? 0,
      costUsd,
    };

    const modelKey = sanitizeModelKey(resolvedUsage.model);
    const incPayload: Record<string, number> = {
      'usageTotals.totalInputTokens': resolvedUsage.inputTokens,
      'usageTotals.totalOutputTokens': resolvedUsage.outputTokens,
      'usageTotals.totalCacheReadTokens': resolvedUsage.cacheReadTokens ?? 0,
      'usageTotals.totalCacheWriteTokens': resolvedUsage.cacheWriteTokens ?? 0,
      'usageTotals.totalCostUsd': costUsd,
      'usageTotals.totalDurationMs': resolvedUsage.durationMs ?? 0,
      [`usageTotals.byModel.${modelKey}.inputTokens`]: resolvedUsage.inputTokens,
      [`usageTotals.byModel.${modelKey}.outputTokens`]: resolvedUsage.outputTokens,
      [`usageTotals.byModel.${modelKey}.cacheReadTokens`]: resolvedUsage.cacheReadTokens ?? 0,
      [`usageTotals.byModel.${modelKey}.cacheWriteTokens`]: resolvedUsage.cacheWriteTokens ?? 0,
      [`usageTotals.byModel.${modelKey}.costUsd`]: costUsd,
      [`usageTotals.byModel.${modelKey}.durationMs`]: resolvedUsage.durationMs ?? 0,
      [`usageTotals.byModel.${modelKey}.calls`]: 1,
    };

    const previousCost = task.usageTotals?.totalCostUsd ?? 0;
    const updatedTask =
      (await this.taskModel.findByIdAndUpdate(
        task._id,
        { $inc: incPayload },
        { returnDocument: 'after' },
      )) ?? task;

    if (artisanHandleOrId) {
      await this.artisanModel
        .updateOne({ handle: { $eq: artisanHandleOrId } }, { $inc: incPayload })
        .exec();
    }

    const newCost = updatedTask.usageTotals?.totalCostUsd ?? previousCost + costUsd;
    if (
      updatedTask.budgetUsd !== null &&
      previousCost < updatedTask.budgetUsd &&
      newCost >= updatedTask.budgetUsd
    ) {
      this.eventEmitter.emit('workshop.event', {
        type: 'task.budget_exceeded',
        projectId: updatedTask.projectId,
        payload: {
          task: toTaskDto(updatedTask),
          budgetUsd: updatedTask.budgetUsd,
          totalCostUsd: newCost,
        },
      });
    }

    return { resolvedUsage, updatedTask };
  }

  async getProjectTelemetry(projectId: string): Promise<ProjectTelemetrySummary> {
    const tasks = await this.taskModel.find({ projectId: { $eq: projectId } }).exec();
    const rollup: UsageRollup = createEmptyUsageRollup();
    const byArtisan: ProjectTelemetrySummary['byArtisan'] = {};
    const budgetExceededTaskIds: string[] = [];
    const taskCounts = { total: tasks.length, completed: 0, failed: 0, inProgress: 0 };
    let totalRetries = 0;

    for (const task of tasks) {
      if (task.status === 'completed') taskCounts.completed++;
      else if (task.status === 'failed') taskCounts.failed++;
      else if (task.status === 'in_progress') taskCounts.inProgress++;
      totalRetries += task.retryCount ?? 0;

      const u = task.usageTotals;
      if (u) {
        rollup.totalInputTokens += u.totalInputTokens ?? 0;
        rollup.totalOutputTokens += u.totalOutputTokens ?? 0;
        rollup.totalCacheReadTokens += u.totalCacheReadTokens ?? 0;
        rollup.totalCacheWriteTokens += u.totalCacheWriteTokens ?? 0;
        rollup.totalCostUsd = Number((rollup.totalCostUsd + (u.totalCostUsd ?? 0)).toFixed(6));
        rollup.totalDurationMs += u.totalDurationMs ?? 0;

        for (const [model, stats] of Object.entries(u.byModel ?? {})) {
          const cur = (rollup.byModel[model] ??= {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            costUsd: 0,
            durationMs: 0,
            calls: 0,
          });
          cur.inputTokens += stats.inputTokens ?? 0;
          cur.outputTokens += stats.outputTokens ?? 0;
          cur.cacheReadTokens += stats.cacheReadTokens ?? 0;
          cur.cacheWriteTokens += stats.cacheWriteTokens ?? 0;
          cur.costUsd = Number((cur.costUsd + (stats.costUsd ?? 0)).toFixed(6));
          cur.durationMs += stats.durationMs ?? 0;
          cur.calls += stats.calls ?? 0;
        }
      }

      if (task.budgetUsd !== null && (u?.totalCostUsd ?? 0) >= task.budgetUsd) {
        budgetExceededTaskIds.push(task._id.toString());
      }

      if (task.assigneeId) {
        const entry = (byArtisan[task.assigneeId] ??= {
          handle: task.assigneeId,
          costUsd: 0,
          completedTasks: 0,
          failedTasks: 0,
        });
        entry.costUsd = Number((entry.costUsd + (u?.totalCostUsd ?? 0)).toFixed(6));
        if (task.status === 'completed') entry.completedTasks++;
        if (task.status === 'failed') entry.failedTasks++;
      }
    }

    return {
      projectId,
      usage: rollup,
      taskCounts,
      totalRetries,
      budgetExceededTaskIds,
      byArtisan,
    };
  }
}
```

### 2.3 `ArtisansService` (`apps/api/src/artisans/artisans.service.ts`)

1. Implement `OnModuleInit` with an idempotent backfill for documents missing `activeTaskIds` (`maxConcurrentTasks: 1`, `activeTaskIds: currentTaskId ? [currentTaskId] : []`).
2. Update `computePresence` and `toArtisanDto` to derive `presenceStatus` and `currentTaskId` (`activeTaskIds[0] ?? null`) from `activeTaskIds`, and include `maxConcurrentTasks`, `activeTaskIds`, and `usageTotals`.
3. Update `registerOrUpsert` and `updateArtisan` to persist `maxConcurrentTasks` and clear `unroutableNotifiedAt: null` on `ready` tasks when capabilities change.
4. Add `tryReserveTaskSlot(idOrHandle, taskId)` using atomic `findOneAndUpdate` with `$expr: { $lt: [{ $size: { $ifNull: ['$activeTaskIds', []] } }, { $ifNull: ['$maxConcurrentTasks', 1] }] }` and `activeTaskIds: { $ne: taskId }`.
5. Add `releaseTaskSlot(idOrHandle, taskId)` using `$pull: { activeTaskIds: taskId }`, then resync `currentTaskId` and `presenceStatus`.
6. Update `heartbeat(idOrHandle)` to renew leases for **all** `in_progress` tasks in `activeTaskIds` and return `HeartbeatArtisanResult` (`{ artisan, renewedTaskIds }`).
7. Add `listOnlineCapabilitySets()` returning `capabilities[]` for all Artisans with `lastSeenAt >= now - PRESENCE_STALE_MS`.

### 2.4 `TasksService` (`apps/api/src/tasks/tasks.service.ts`)

1. Inject `TelemetryService`.
2. Add `scoreCandidate(task, offered, now)`:
   `priority * 100 + preferredRatio * 40 + min(specializationBonus, 1) * 20 + min(ageMinutes * 0.5, 30) - missingRequiredCount * 200`.
3. In `claimTask(taskId, raw, fallbackActorId)`:
   - Enforce `getMissingCapabilities(task.requiredCapabilities, offered)` when `routingMode === 'strict'`, throwing `ConflictException({ code: 'MISSING_CAPABILITIES', missingCapabilities })`.
   - Reserve slot via `artisansService.tryReserveTaskSlot`; if `!slot.reserved`, throw `ConflictException({ code: 'CONCURRENCY_CAP_REACHED', activeCount, maxConcurrentTasks })`.
   - Call `atomicClaimById`; on `null`, roll back via `artisansService.releaseTaskSlot`.
4. In `claimNextTask(raw, fallbackActorId)`:
   - Return `ClaimNextTaskResult` (`{ task, activeCount, maxConcurrentTasks, reason? }`).
   - Short-circuit with `reason: 'concurrency_cap_reached'` when `activeCount >= maxConcurrentTasks`.
   - Query up to 50 `ready` tasks, filter strict requirements via `getMissingCapabilities`, sort by `scoreCandidate`, and iterate trying `tryReserveTaskSlot` -> `atomicClaimById` (rolling back slot on race loss).
5. In `postStatus`, `requestReview`, `completeTask`, `failTask`, and `releaseTask`:
   - Replace `setWorkingTask(prevAssignee, null)` with `releaseTaskSlot(prevAssignee, doc._id.toString())`.
   - Record optional `parsed.data.usage` via `telemetryService.recordUsage(...)` and attach `usage` to the created `TaskActivityModel`.
6. In `createTask` / `updateTask`: persist `preferredCapabilities`, `routingMode`, `budgetUsd`; reset `unroutableNotifiedAt = null` when routing fields change.

### 2.5 `WorkshopSchedulerService` (`apps/api/src/tasks/workshop-scheduler.service.ts`)

1. In `sweepExpiredLeases()`:
   - Treat `overBudget = task.budgetUsd !== null && (task.usageTotals?.totalCostUsd ?? 0) >= task.budgetUsd` as exhausted (fail task with `'Task budget exceeded during lease retry'`).
   - Replace `setWorkingTask(previousAssignee, null)` with `releaseTaskSlot(previousAssignee, updated._id.toString())`.
2. Add `detectUnroutableTasks()`:
   - Runs every 6th tick (~30s). Finds `ready` tasks with `routingMode !== 'prefer_match'`, `unroutableNotifiedAt: null`, and non-empty `requiredCapabilities`.
   - Compares against `artisansService.listOnlineCapabilitySets()` via `getMissingCapabilities`.
   - For tasks with zero matching online Artisans, sets `unroutableNotifiedAt = now` and emits `'task.unroutable'`.
3. Update `tick()` to return `{ promoted, expired, unroutable }`.

### 2.6 Module & Controller Wiring

- Register `TelemetryService` in `apps/api/src/tasks/tasks.module.ts` (`providers` and `exports`) and ensure `ArtisanModel` is available via `MongooseModule.forFeature`.
- Add `GET /api/projects/:projectId/telemetry` in `ProjectsController` (or `TasksController`) calling `telemetryService.getProjectTelemetry(resolvedProjectId)`.

---

## Phase 3: MCP Server (`apps/mcp`)

### 3.1 `apps/mcp/src/api-client.ts`

Update `KoboApiClient` methods to pass new fields and return typed responses:

| Method                | Endpoint                             | Changes                                                                          |
| :-------------------- | :----------------------------------- | :------------------------------------------------------------------------------- |
| `upsertArtisan`       | `POST /api/artisans/register`        | Forward `maxConcurrentTasks`                                                     |
| `heartbeatArtisan`    | `POST /api/artisans/:id/heartbeat`   | Return `HeartbeatArtisanResult`                                                  |
| `claimNextTask`       | `POST /api/tasks/claim-next`         | Forward `capabilitiesOverride`, return `ClaimNextTaskResult`                     |
| `claimTask`           | `POST /api/tasks/:id/claim`          | Forward `artisanId` (surface `MISSING_CAPABILITIES` / `CONCURRENCY_CAP_REACHED`) |
| `postTaskStatus`      | `POST /api/tasks/:id/status`         | Forward optional `usage?: UsageMetricsInput`                                     |
| `requestReview`       | `POST /api/tasks/:id/request-review` | Forward optional `usage?: UsageMetricsInput`                                     |
| `completeTask`        | `POST /api/tasks/:id/complete`       | Forward optional `usage?: UsageMetricsInput`                                     |
| `failTask`            | `POST /api/tasks/:id/fail`           | Forward optional `usage?: UsageMetricsInput`                                     |
| `getProjectTelemetry` | `GET /api/projects/:id/telemetry`    | **New** — return `ProjectTelemetrySummary`                                       |

### 3.2 `apps/mcp/src/server.ts`

Update existing tool `inputSchema` definitions (referencing `@kobo/shared` Zod shapes) and register the new resource:

- `upsert_artisan_profile`: add `maxConcurrentTasks: RegisterArtisanSchema.shape.maxConcurrentTasks.unwrap().optional()`
- `heartbeat_artisan`: return `{ artisan, renewedTaskIds }`
- `claim_next_task`: add `capabilitiesOverride: z.array(z.string().min(1)).optional()`; return `ClaimNextTaskResult`
- `claim_task`: document `MISSING_CAPABILITIES` and `CONCURRENCY_CAP_REACHED` errors
- `post_task_status`, `request_review`, `complete_task`, `fail_task`: add `usage: UsageMetricsSchema.optional()`
- `create_task` / `update_task` (if exposed): add `preferredCapabilities`, `routingMode`, `budgetUsd`
- **New resource `kobo-project-telemetry`:**
  ```ts
  server.registerResource(
    'kobo-project-telemetry',
    new ResourceTemplate('kobo://projects/{projectId}/telemetry', { list: undefined }),
    {
      title: 'Project Telemetry & Cost Summary',
      description:
        'Live token usage, estimated USD cost by model and Artisan, retry counts, and budget-exceeded tasks.',
      mimeType: 'application/json',
    },
    async (uri, { projectId }) => {
      const resolvedId = Array.isArray(projectId) ? projectId[0] : projectId;
      const summary = await api.getProjectTelemetry(resolvedId);
      return {
        contents: [
          { uri: uri.href, mimeType: 'application/json', text: JSON.stringify(summary, null, 2) },
        ],
      };
    },
  );
  ```

---

## Phase 4: React Dashboard (`apps/web`)

### 4.1 API & SSE Transport

- Add `getProjectTelemetry(projectId)` to `apps/web/src/api/`.
- Handle `task.unroutable` and `task.budget_exceeded` in the SSE reducer; debounce telemetry refetch when `TelemetryModal` is open.

### 4.2 Artisan Concurrency Slots

- **`apps/web/src/components/ArtisanSlotBar.tsx`**: segmented pip bar (`activeTaskIds.length / maxConcurrentTasks`, amber at cap, emerald otherwise) plus `- / +` stepper calling `PATCH /api/artisans/:id`.
- **Artisans Modal**: render `ArtisanSlotBar`, clickable active task chips for each ID in `activeTaskIds`, and lifetime spend (`artisan.usageTotals.totalCostUsd`).
- **Canvas2D Workshop Stage (`apps/web/src/workshop/` & `/atelier`)**: draw a compact `active/max` slot badge above working Artisan sprites when `maxConcurrentTasks > 1`.

### 4.3 Unroutable & Budget Alerts

- **Top HUD / Scroll Board**: conditional amber `N unroutable` pill (links to `/tasks?filter=unroutable`) and rose `N over budget` pill (opens `TelemetryModal`).
- **Tasks Page (`/tasks`)**: add `Unroutable` filter chip; show `No matching Artisan` badge on unroutable `ready` tasks and `$spent / $budget` badge when `budgetUsd !== null`.
- **Create / Edit Task Modal**: collapsible **Routing & Budget** section (`preferredCapabilities`, `routingMode` toggle, `budgetUsd`).
- **Task Inspector Modal**: unroutable banner with one-click **"Switch to Prefer Match"** (`PATCH /api/tasks/:id`), budget progress bar, and per-activity token/cost badges.

### 4.4 `TelemetryModal` (`apps/web/src/components/TelemetryModal.tsx`)

Triggered from a compact top-bar spend pill (`$X.XX · NNNk tok`):

1. **KPI strip:** Total Spend (USD), Tokens (In / Out), Completed / Failed counts, Lease Retries.
2. **Budget watchlist:** Clickable badges for `budgetExceededTaskIds` opening Task Inspector.
3. **Spend by Model:** Sorted list with Tailwind progress bars, calls, and token totals.
4. **Spend by Artisan:** Compact table (`@handle`, Completed, Failed, Spend).

### 4.5 i18n Keys (`apps/web/src/i18n/`)

Add across `en`, `ja`, `zh-CN`, and `zh-TW`:

- `artisan.concurrency.{slots,capReached,maxTasks}`
- `task.routing.{mode,strict,preferMatch,preferredCapabilities,unroutableAlert,switchToPreferMatch}`
- `task.budget.{limit,exceeded,usage}`
- `telemetry.{title,totalSpend,tokens,retries,byModel,byArtisan}`

---

## Phase 5: Verification & System Tests (`tests/system/`)

Add Vitest test cases covering:

1. **Concurrency caps:** Register Artisan with `maxConcurrentTasks: 2`; fire 3 parallel `claimNextTask` calls -> exactly 2 succeed, 3rd returns `{ task: null, reason: 'concurrency_cap_reached' }`.
2. **Strict vs. `prefer_match` routing & wildcards:** Artisan with `['lang:*']` claims `requiredCapabilities: ['lang:ts']`; Artisan without `['gpu']` gets `MISSING_CAPABILITIES` on `claimTask` for a `strict` task, but can claim a `prefer_match` task with lower score than a matching Artisan.
3. **Multi-task lease renewal & partial expiry:** Artisan holding 2 tasks calls `heartbeat_artisan` -> both task leases extend and `renewedTaskIds` has length 2. When 1 task expires in `sweepExpiredLeases()`, only that task is pulled from `activeTaskIds`; the other task remains active and Artisan stays `working`.
4. **Unroutable detection:** Ready task requiring `['quantum']` with no matching online Artisan emits `task.unroutable` once on `detectUnroutableTasks()` and clears `unroutableNotifiedAt` when a matching Artisan registers.
5. **Telemetry & budget guardrails:** Submit `usage` across `post_task_status` -> `fail_task` -> retry -> `complete_task`; verify cumulative `usageTotals` on both `Task` and `Artisan`, `task.budget_exceeded` event emission once budget is crossed, and `GET /api/projects/:id/telemetry` + `kobo://projects/{projectId}/telemetry` totals.

### Verification Commands

```bash
pnpm --filter @kobo/shared build
pnpm typecheck
pnpm test
```

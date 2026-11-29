# ADR 0006: MongoDB Persistence via NestJS Mongoose

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Kobo needs durable persistence for `Projects`, `Tasks` (including embedded or referenced status activity logs, `blockedBy` references, `parentTaskId`, and structured `result` payloads), and `Artisans` (capabilities, sprite config, presence, optional API key hashes).

## Decision

We will use **MongoDB with `@nestjs/mongoose` (Mongoose)** configured via environment variables:

- `MONGODB_URI` — Connection string (stored only in gitignored `.env` in development; e.g. `mongodb://<user>:<password>@<host>:27017`).
- `MONGODB_DB_NAME` — Target database name (defaulting to `kobo`), passed explicitly to Mongoose options alongside `authSource` (defaulting to `admin` when credentials are supplied without a database path) so admin-authenticated root URIs work cleanly without mutating the URI string.

1. **Collections:**
   - `projects` — Workshop project definitions (auto-seeding the `default` project on startup).
   - `tasks` — Task documents with indexed fields on `(projectId, status, priority, scheduledAt)`, `blockedBy`, `parentTaskId`, and `(status, leaseExpiresAt)`.
   - `task_activities` (or bounded activity log + collection) — Chronological status posts, state transitions, and review comments.
   - `artisans` — Persisted AI agent profiles, capabilities, sprite metadata, presence timestamps, and optional hashed API keys.
2. **Standalone-Safe Atomic Claims:** Claiming a `ready` task uses MongoDB's single-document atomic `findOneAndUpdate({ status: 'ready', ... }, { $set: { status: 'in_progress', assigneeId, leaseExpiresAt } }, { returnDocument: 'after' })` so atomic claim guarantees hold on both standalone MongoDB instances and replica sets/Atlas without requiring multi-document transactions.

## Consequences

- **Flexible Schema for Rich Task Outputs:** Nested `result` summaries, artifact metadata, and `spriteConfig` map naturally to BSON documents.
- **Deployment Portability:** Works identically against local `mongod`, MongoDB Atlas Local, or cloud MongoDB Atlas via `MONGODB_URI`.

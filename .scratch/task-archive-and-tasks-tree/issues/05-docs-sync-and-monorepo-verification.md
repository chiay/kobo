# 05 — Documentation Sync (`SPEC-0003` / `ADR 0017`) & Full Monorepo Verification

**Kobo MCP Task:** `6b10216d1e9a49b25b366721` (Parent Epic: `6b1021431e9a49b25b3666da`, Project: `kobo-dev`)

**What to build:** Sync all living project documentation (`SPEC-0003`, `ADR 0017`, documentation index, project README, coding agent guide, context glossary, and domain glossary) to reflect the implemented feature set, and run full monorepo verification across formatting, typechecking, builds, and both integration test seams.

**Blocked by:**
- `02 — Reactive Completed Shelf (完成棚) & One-Click Clear Shelf on Workshop Stage` (`6b1021581e9a49b25b3666f4`)
- `04 — Recursive Task Tree View on /tasks with Rollups, Muted-Ancestor Filtering & Inline + Subtask` (`6b1021611e9a49b25b36670c`)

**Status:** ready-for-agent

- [ ] `SPEC-0003` status and labels update from `ready-for-agent` to `implemented`, and `ADR 0017` status updates from `Proposed` to `Accepted`.
- [ ] Project README, coding agent guide, documentation index, context glossary, and domain glossary accurately document the new `/tasks` route, `Task Archive` endpoints/behaviors, `Clear Shelf`, and updated `Workshop Event Stream` events (`task.archived`, `task.unarchived`).
- [ ] `pnpm format:check`, `pnpm typecheck`, `pnpm build`, and `pnpm test` (both live MongoDB + Express + MCP system seam and web dashboard/stage/tasks/atelier seam) pass cleanly with zero failures or skipped assertions.

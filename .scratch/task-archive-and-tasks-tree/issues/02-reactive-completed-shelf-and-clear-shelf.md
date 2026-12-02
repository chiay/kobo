# 02 — Reactive Completed Shelf (`完成棚`) & One-Click `Clear Shelf` on Workshop Stage

**Kobo MCP Task:** `6b1021581e9a49b25b3666f4` (Parent Epic: `6b1021431e9a49b25b3666da`, Project: `kobo-dev`)

**What to build:** Deliver the reactive `Completed Shelf` (`完成棚`) and one-click `Clear Shelf` sweep end-to-end across Workshop Backend, `Scene Projection`, `Workshop Stage`, and `Atelier`. Foremen can clear completed root trees and completed subtrees with no active ancestor directly from `Workshop Stage`, emptying the pixel-art `Completed Shelf` cabinet live via SSE while safely skipping `completed` `Subtasks` under active parents and reporting the skipped count.

**Blocked by:** `01 — Orthogonal Task Archiving, Subtree Archive/Unarchive & Read-Only Guard` (`6b10214d1e9a49b25b3666e5`)

**Status:** ready-for-agent

- [ ] Workshop Backend implements `@ForemanOnly()` `POST /api/tasks/archive-completed` accepting optional `projectId`, archiving eligible completed root trees and completed subtrees with no active ancestor, skipping `completed` `Subtasks` beneath active parents, emitting `task.archived` SSE & webhook events, and returning `{ archivedCount, archivedIds, skippedActiveParentCount }`.
- [ ] `Scene Projection` computes `stackedArtifactCount` strictly from unarchived `completed` `Tasks`, causing the `Completed Shelf` (`完成棚`) pixel atlas in both `Workshop Stage` and live `Atelier` to clear cleanly to `0` once completed items are archived.
- [ ] `Workshop Stage` displays a one-click `Clear Shelf` button whenever at least one `completed` `Task` is eligible to archive (hidden or disabled when none are archivable) and presents an accessible, localized feedback notice reporting cleared and skipped counts (`en`, `ja`, `zh-CN`, `zh-TW`).
- [ ] Workshop System Seam and Dashboard Seam tests verify `POST /api/tasks/archive-completed` active-parent skip rules, `@ForemanOnly()` auth, `Clear Shelf` UI interaction, skipped-subtask feedback, and shelf reset to `0`.

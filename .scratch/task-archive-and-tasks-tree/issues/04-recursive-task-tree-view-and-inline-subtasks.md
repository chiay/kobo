# 04 — Recursive `Task Tree` View on `/tasks` with Rollups, Muted-Ancestor Filtering & Inline `+ Subtask`

**Kobo MCP Task:** `6b1021611e9a49b25b36670c` (Parent Epic: `6b1021431e9a49b25b3666da`, Project: `kobo-dev`)

**What to build:** Build the recursive arbitrary-depth `Task Tree` view and make `Tree` the default layout on `/tasks` (`Tree | Kanban | Table`). Foremen see hierarchical `Task` and `Subtask` nesting with descendant rollup progress bars, expand/collapse controls, muted ancestor context when search or status filters match descendants, inline `+ Subtask` creation on non-archived rows, and row-level `Archive` / `Unarchive` actions.

**Blocked by:** `03 — Dedicated /tasks Route, Unified Top Navigation & Workshop-First Home (/)` (`6b1021591e9a49b25b3666fc`)

**Status:** ready-for-agent

- [ ] `/tasks` defaults to `Tree` view (`Tree | Kanban | Table`) with `Active` tab selected, rendering an arbitrary-depth forest built from `parentTaskId` links and gracefully promoting items whose parent is outside the loaded scope to visible roots.
- [ ] Tree rows display depth indentation, per-node expand/collapse (`aria-expanded`), `Expand All` / `Collapse All` toolbar actions, status/priority/assignee badges, and recursive descendant rollup progress (`completed / total`).
- [ ] Searching or filtering by `TaskStatus` in `Tree` view auto-expands ancestor paths to matching descendants and renders non-matching ancestors in a muted visual treatment so hierarchy context remains intact.
- [ ] Non-archived rows expose inline `+ Subtask` creation and row-level `Archive` (for archivable subtrees) with inline `409 Conflict` feedback; archived rows expose `Unarchive` and hide mutation controls.
- [ ] All new tree, rollup, inline creation, and row-action labels ship in all four locales (`en`, `ja`, `zh-CN`, `zh-TW`), and Dashboard Seam tests cover multi-level nesting, expand/collapse, muted-ancestor filtering, inline `+ Subtask`, and row Archive/Unarchive.

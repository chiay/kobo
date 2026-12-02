# 03 — Dedicated `/tasks` Route, Unified Top Navigation & Workshop-First Home (`/`)

**Kobo MCP Task:** `6b1021591e9a49b25b3666fc` (Parent Epic: `6b1021431e9a49b25b3666da`, Project: `kobo-dev`)

**What to build:** Establish unified top navigation across **Workshop (`/`)**, **Tasks (`/tasks`)**, and **Atelier (`/atelier`)**, streamline Home (`/`) to a Workshop-first `Split` / `Stage` layout showing active/unarchived work (including unarchived `completed` items on the `Completed Shelf` so clicking the shelf inspects them prior to clearing), and introduce the dedicated `/tasks` page with `Active`, `Archived`, and `All` archive scope tabs alongside `Kanban` and `Table` views.

**Blocked by:** `01 — Orthogonal Task Archiving, Subtree Archive/Unarchive & Read-Only Guard` (`6b10214d1e9a49b25b3666e5`)

**Status:** ready-for-agent

- [ ] Pathname routing supports `/` | `/tasks` | `/atelier` with browser back/forward history, direct-load SPA fallback, and preserved active `Project`, live `Workshop Event Stream` connection, and open `Task Inspector Modal` across route transitions.
- [ ] Workspace Header provides clear navigation links for **Workshop (`/`)**, **Tasks (`/tasks`)**, and **Atelier (`/atelier`)** with active-route `aria-current="page"` state.
- [ ] Home (`/`) streamlines to `Split` / `Stage` toggle while keeping unarchived `completed` `Tasks` visible and inspectable from the `Completed Shelf` station until cleared.
- [ ] Dedicated `/tasks` page supports `Active` (default), `Archived`, and `All` tabs (refreshing cleanly on tab or `Project` switch), `Kanban` and `Table` views with search/status filters, clear empty states, live `task.archived` / `task.unarchived` SSE synchronization, and full 4-locale i18n (`en`, `ja`, `zh-CN`, `zh-TW`).
- [ ] Dashboard Seam tests cover `/`, `/tasks`, and `/atelier` navigation, Project switching on `/tasks`, `Active | Archived | All` scope switching, live SSE sync, and localized labels.

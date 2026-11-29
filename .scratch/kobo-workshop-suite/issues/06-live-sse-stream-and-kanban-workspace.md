# 06 — Live SSE Workshop Event Stream & Kanban Workspace

**What to build:** Stream live workshop activity from the backend to connected dashboards via Server-Sent Events (`Workshop Event Stream`) and provide an interactive multi-column Kanban Board alongside the Table View so Foremen see MCP agent creations, claims, status posts, review requests, and completions happen instantaneously without refreshing or polling.

**Blocked by:** 04 — Atomic Task Claiming, Status Activity Logs & Self-Healing Claim Leases

**Status:** ready-for-agent

- [ ] Connecting to the backend SSE stream delivers typed `Workshop Event Stream` envelopes (`task.created`, `task.updated`, `task.ready`, `task.claimed`, `task.status_posted`, `task.awaiting_review`, `task.completed`, `task.failed`, `task.cancelled`, and `artisan.presence`) with optional Project filtering and periodic keep-alive heartbeats.
- [ ] Every Task or Artisan mutation triggered via MCP or HTTP immediately emits the corresponding live SSE event to connected dashboard clients.
- [ ] The dashboard `EventSource` client updates visible Task cards, counts, activity timelines, and Artisan presence badges in real time without full-page reloads, displays a live connection indicator, and automatically reconciles state upon reconnecting after a dropped stream.
- [ ] Foremen can switch seamlessly between the **Kanban Board** (columns mapped to `pending`, `ready`, `in_progress`, `awaiting_review`, `completed`, and `failed`/`cancelled`, with quick-action controls and review badges) and the filterable **Table View**.
- [ ] Workshop System Seam tests assert live SSE event delivery in response to MCP actions, and Dashboard Seam tests verify real-time Kanban/Table updates and reconnection reconciliation.

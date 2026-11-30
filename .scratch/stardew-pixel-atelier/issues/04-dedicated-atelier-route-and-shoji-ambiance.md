# 04 — Dedicated `/atelier` (`大工房`) Route, Reactive Room Diorama & Shoji Window Ambiance

**Kobo MCP Task:** `6b0d9c11c8a2439cd2bbc402` (Parent Epic: `6b0d9be6c8a2439cd2bbc3c9`, Project: `kobo-dev`)

**What to build:** Deliver the dedicated full-room **Atelier (`大工房`)** page at `/atelier` (compatible with direct browser loads via backend SPA fallback) connected seamlessly to `/` via header and **Workshop Stage** controls while sharing live SSE state, Project selection, and the Task inspection/review modal. Expand the Atelier interior with task-count-reactive scroll and completed-artifact props, back-wall shoji windows with Morning / Dusk / Night / Rain light shafts and atmospheric particles, camera follow-Artisan lock, and a *Stardew Valley*-style character/station HUD card with an animated `48×48` portrait.

**Blocked by:** 02 — Unified 2D Pixel-Grid Workshop Stage Tracer Bullet (`6b0d9bfec8a2439cd2bbc3e2`)

**Status:** ready-for-agent

- [ ] Navigating between `/` (preserving **Split | Stage | Kanban | Table**) and `/atelier` via header buttons, **Workshop Stage** controls, or browser history retains the active SSE stream, Project context, and shared Task inspection/review modal.
- [ ] The full-room **Atelier (`大工房`)** diorama renders expanded architectural detail where pinned scroll density on the **Scroll Board (`依頼板`)** and stacked crafted artifacts on the **Completed Shelf (`完成棚`)** scale dynamically with live Task counts.
- [ ] Back-wall shoji lattice windows cast selectable Auto, Morning, Golden Dusk, Warm Night Lantern, and Gentle Rain light shafts and ambient dust/rain/ember particles across the workshop floor.
- [ ] Clicking an Artisan or station in the Atelier opens an interactive HUD inspector card featuring the animated `48×48` pixel portrait, current state/task summary, camera follow-lock toggle, and direct access to the Task detail/review drawer across all 4 locales (`en`, `ja`, `zh-CN`, `zh-TW`).
- [ ] Dashboard & Atelier Seam tests verify `/` ↔ `/atelier` routing, shared SSE/modal continuity, reactive prop counts, ambiance switching, and 4-locale translations.

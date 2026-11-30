# 03 — 4-Direction Grid Pathfinding, Specialized Craft Alcoves & Lifecycle Story Choreography

**Kobo MCP Task:** `6b0d9c0fc8a2439cd2bbc3fa` (Parent Epic: `6b0d9be6c8a2439cd2bbc3c9`, Project: `kobo-dev`)

**What to build:** Bring *Stardew Valley*-grade life and motion to the workshop floor: Artisans walk along obstacle-aware 4-directional grid paths around furniture, rest at the **Tea Hearth (`囲炉裏`)** when `idle`, pluck scrolls from the **Scroll Board (`依頼板`)** when claiming Tasks, perform trade-specific multi-frame tool animations and particles at the four **Craft Alcoves**, carry artifacts to the **Review Counter (`検品台`)** or **Completed Shelf (`完成棚`)**, react with a flustered smoke-puff emote on `task.failed`, and display crisp overhead pixel speech and emote bubbles inside the canvas.

**Blocked by:** 02 — Unified 2D Pixel-Grid Workshop Stage Tracer Bullet (`6b0d9bfec8a2439cd2bbc3e2`)

**Status:** ready-for-agent

- [ ] Artisans navigate between stations via obstacle-aware 4-direction (`up`, `down`, `left`, `right`) grid waypoints with 4-frame directional walk cycles instead of sliding diagonally through furniture.
- [ ] **Workbenches (`作業台`)** feature four specialized **Craft Alcoves** with distinct multi-frame tool animations and ambient particles: Blacksmith stone forge & embers/sparks, Scribe scriptorium desk & washi/brush, Carpenter timber bench & wood shavings, and Alchemist alembic retort & rising vapor.
- [ ] Lifecycle transitions drive physical errands and reactions: plucking a scroll at the **Scroll Board** on claim, carrying materials/artifacts between stations, lighting the **Review Counter** lantern with `?`/`...` emotes on `awaiting_review`, celebrating with star/music emotes on `completed`, showing a flustered smoke-puff reaction on `failed`, and resting/sipping tea/reading scrolls at the **Tea Hearth (`囲炉裏`)** when `idle`.
- [ ] Live status posts and emotes render as crisp overhead pixel speech/emote bubbles directly above Artisans in the canvas alongside accessible status summaries.
- [ ] Deterministic scene & choreography projection tests verify obstacle-avoiding waypoint paths, **Craft Alcove** & **Tea Hearth** assignments, errand transitions, failure reactions, and timed overhead bubbles.

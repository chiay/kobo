# 07 — Interactive 2.5D Three.js Pixel-Art Kobo Workshop Stage

**What to build:** Bring the `Kobo` (`工房`) spatial metaphor to life with a deterministic scene-projection module and an interactive 2.5D orthographic Three.js pixel-art Japanese workshop stage—integrated in Split View and Workshop Stage Focus modes—where Artisan sprites walk between stations, craft at Workbenches with live status speech bubbles, light the Review Counter lantern when awaiting human input, and open inspection drawers when clicked.

**Blocked by:** 05 — Human-in-the-Loop Review Gate & Signed Lifecycle Webhooks; 06 — Live SSE Workshop Event Stream & Kanban Workspace

**Status:** ready-for-agent

- [ ] A pure scene-projection interface deterministically maps Projects' `Tasks`, `Artisans`, and incoming `Workshop Event Stream` events onto the four workshop stations—**Scroll Board** (`pending`/`ready`), **Workbenches** (`in_progress`), **Review Counter** (`awaiting_review`), and **Completed Shelf** (`completed`)—computing scroll/item badges, Review Counter lantern alert state, Artisan target coordinates, sprite animation states (`idle`, `walking`, `crafting`, `waiting_review`, `celebrating`), and timed status speech bubbles.
- [ ] The Three.js orthographic renderer draws the Japanese `Kobo` workshop floor, stations, warm lantern lighting, subtle Workbench crafting sparks, and customizable pixel-art Artisan sprites using crisp nearest-neighbor procedural pixel textures (`NearestFilter`) with zero external binary asset dependencies and proper WebGL resource disposal on unmount.
- [ ] Live SSE events animate Artisans smoothly across stations (walking from the Scroll Board to a Workbench on `task.claimed`, displaying transient pixel speech bubbles on `task.status_posted`, moving to the glowing Review Counter on `task.awaiting_review`, and delivering to the Completed Shelf on `task.completed`).
- [ ] Clicking an Artisan sprite or workshop station inside the Three.js canvas opens the corresponding React Task/Station/Artisan drawer (including one-click access to Review Counter approvals/replies).
- [ ] Foremen can switch cleanly between **Split View** (Workshop Stage paired with Kanban/Table), **Workshop Stage Focus**, **Kanban Board**, and **Table View**.
- [ ] Dashboard & Workshop Stage Seam tests verify deterministic station occupancy, lantern lighting, Artisan coordinate/animation transitions, speech bubble lifecycle, and canvas-selection-to-drawer interactions.

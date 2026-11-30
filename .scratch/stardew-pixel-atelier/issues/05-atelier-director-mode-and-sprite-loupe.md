# 05 — Atelier Director Mode Choreography Bar, Playback Controls & Sprite Loupe

**Kobo MCP Task:** `6b0d9c1dc8a2439cd2bbc414` (Parent Epic: `6b0d9be6c8a2439cd2bbc3c9`, Project: `kobo-dev`)

**What to build:** Complete the **Atelier (`大工房`)** experience with interactive **Director Mode** rehearsal controls and the close-up **Sprite Loupe**. Foremen can spawn a 4-archetype demo cast or pick any Artisan to trigger one-click choreography beats (`Claim Scroll`, `Craft`, `Speech`, `Review`, `Complete`, `Fail`, `Rest at Tea Hearth`) without mutating real backend Tasks, adjust simulation playback (`0.25×` slow-motion, `1×`, `2×`, pause, single-frame `◀`/`▶` stepping), and inspect the selected Artisan's `16×32` animation strip and `48×48` portrait expressions pixel-by-pixel.

**Blocked by:** 03 — 4-Direction Grid Pathfinding, Specialized Craft Alcoves & Lifecycle Story Choreography (`6b0d9c0fc8a2439cd2bbc3fa`); 04 — Dedicated `/atelier` (`大工房`) Route, Reactive Room Diorama & Shoji Window Ambiance (`6b0d9c11c8a2439cd2bbc402`)

**Status:** ready-for-agent

- [ ] Toggling **Director Mode** inside `/atelier` activates an isolated client-side rehearsal state capable of spawning a 4-archetype demo cast and triggering `Claim Scroll`, `Craft`, `Speech`, `Review`, `Complete`, `Fail`, and `Rest at Tea Hearth` beats without sending task mutations to the backend transport.
- [ ] Exiting **Director Mode** cleanly restores the live SSE-driven workshop state without side effects.
- [ ] Playback controls support `0.25×`, `1×`, and `2×` speeds, pause/resume, and deterministic single-frame backward/forward (`◀`/`▶`) stepping.
- [ ] Toggling the **Sprite Loupe** displays a crisp magnified view of the selected Artisan's active `16×32` animation frame strip (highlighting the current frame) alongside their `48×48` portrait expressions, localized across `en`, `ja`, `zh-CN`, and `zh-TW`.
- [ ] Dashboard & Atelier Seam tests verify **Director Mode** non-mutation guarantees, scenario beat triggers, playback speed/step controls, **Sprite Loupe** rendering, and 4-locale labels.

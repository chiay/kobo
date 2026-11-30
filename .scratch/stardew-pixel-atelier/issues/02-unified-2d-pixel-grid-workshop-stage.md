# 02 — Unified 2D Pixel-Grid Workshop Stage Tracer Bullet (Replacing Three.js 3D Boxes)

**Kobo MCP Task:** `6b0d9bfec8a2439cd2bbc3e2` (Parent Epic: `6b0d9be6c8a2439cd2bbc3c9`, Project: `kobo-dev`)

**What to build:** Replace the Three.js 3D box-mesh renderer on the Dashboard's **Split** and **Stage** views with the unified 2D 3/4 top-down oblique Canvas2D pixel-grid engine (`16×16` world tiles, hand-shaded `32×32`–`48×48` stations, Y-depth-sorted `16×32` tall layered Artisan sprites, warm Review Counter lantern glow, crisp zoom/pan/reset, and click-to-inspect hit-testing), retiring the `three` runtime dependency while keeping every existing Dashboard workflow green.

**Blocked by:** 01 — Layered Artisan Appearance, `@handle` Trait Seeding & Live `48×48` Pixel Portrait Preview (`6b0d9bf2c8a2439cd2bbc3d6`)

**Status:** ready-for-agent

- [ ] Both **Split** and **Stage** views on the Dashboard render via the 2D 3/4 top-down oblique pixel-grid engine (`imageSmoothingEnabled = false`) with `16×16` floor/wall tiles and hand-shaded **Scroll Board (`依頼板`)**, **Workbenches (`作業台`)**, **Review Counter (`検品台`)** (with pulsing paper lantern), **Completed Shelf (`完成棚`)**, and **Tea Hearth (`囲炉裏`)**.
- [ ] Artisans render as `16×32` tall layered paper-doll sprites Y-depth-sorted cleanly behind and in front of workshop stations.
- [ ] Touch-friendly zoom in, zoom out, camera reset, drag-to-pan, and click/tap hit-testing on Artisans and stations open the corresponding Task or station inspection controls.
- [ ] The Three.js runtime dependency is cleanly removed with zero regressions across all existing Dashboard & Workshop Stage Seam tests and all 4 locales (`en`, `ja`, `zh-CN`, `zh-TW`).

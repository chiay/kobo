# ADR 0015: Unified 2D Pixel-Grid Renderer and Dedicated Atelier Space

- **Status:** Accepted (supersedes Three.js 2.5D scene rendering in [ADR 0011](./0011-vite-react-tailwind-threejs-frontend.md) and [ADR 0012](./0012-workshop-stage-and-kanban-layout.md))
- **Date:** 2026-11-30

## Context

ADR 0011 and ADR 0012 originally paired 3D Three.js `BoxGeometry` stations with `16×16` billboard sprites. While sufficient for a minimal spatial indicator, untextured 3D polygons angled under an orthographic 3D camera cannot achieve a cohesive _Stardew Valley_-style pixel-art aesthetic: 3D cube edges clash with 2D sprite texels ("mixels"), stations lack hand-shaded front/top oblique pixel detail, and Kobo now requires a dedicated full-room **Atelier (`大工房`)** page alongside the compact dashboard **Workshop Stage**.

## Decision

We will replace the Three.js 3D mesh stage with a **single unified 2D 3/4 top-down oblique pixel-grid engine** (HTML5 Canvas2D layered tilemap, multi-tile pixel furniture, Y-depth-sorted sprite sheets, and 2D ambient lighting/particles) shared across two views:

1. **Workshop Stage (Dashboard):** Compact live overview embedded in the operational workspace.
2. **Atelier (`大工房`):** Dedicated full-room animated workshop page served at the `/atelier` client-side route alongside `/` (`Split | Stage | Kanban | Table`), sharing the live `WorkshopProvider` SSE stream, active Project context, and `TaskInspectorModal`. Driven by live workshop state by default, with an interactive **Director Mode** for rehearsing, triggering, and inspecting Artisan and station animations on demand without mutating real Tasks.

We explicitly rejected keeping Three.js 2.5D planes (due to sub-pixel/rotated-texel artifacts) and rejected maintaining separate 3D and 2D engines across the two pages.

## Consequences

- **Pixel-Grid Cohesion:** Floors, walls, stations, shadows, particles, and Artisans share an exact pixel grid (`imageSmoothingEnabled = false`) with clean Y-sorted occlusion behind and in front of workbenches and counters.
- **Single Shared Engine, Two Scales:** Both the compact `WorkshopStage` and the expansive `Atelier` reuse the same sprite-sheet and tilemap pipeline while removing the `three` runtime dependency once migrated.

## Update (2026-12-02)

- **Workshop-First Home (`/`) & Reactive Completed Shelf:** Home (`/`) was streamlined to `Split | Stage` while `Tree | Kanban | Table` and the `Task Archive` live on `/tasks` (`ADR 0017`). Both `Workshop Stage` (`/`) and live `Atelier` (`/atelier`) project only non-archived `Tasks`, turning the `Completed Shelf` (`完成棚`) into a reactive cabinet paired with one-click `Clear Shelf`.

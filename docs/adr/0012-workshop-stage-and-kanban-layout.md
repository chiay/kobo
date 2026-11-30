# ADR 0012: Interactive 2.5D Japanese Workshop Stage + Kanban/List Workspace

- **Status:** Accepted (Three.js 2.5D stage superseded and expanded with Atelier by [ADR 0015](./0015-unified-2d-pixel-grid-renderer-and-atelier.md))
- **Date:** 2026-11-29

## Context

Kobo (`工房`) needs both an expressive Three.js pixel-art visualization of human-agent workshop activity and fast, practical task management controls for creating, filtering, and reviewing tasks.

## Decision

The dashboard will feature a **dual/split workspace** combining:

1. **Interactive 2.5D Orthographic Three.js Workshop Stage:**
   - Crisp `NearestFilter` procedural pixel-art Japanese workshop (`工房`) with warm lantern lighting and subtle crafting particles.
   - Four spatial stations mapped directly to task states:
     - **Scroll Board** (`pending` / `ready`)
     - **Workbenches** (`in_progress`)
     - **Review Counter** (`awaiting_review`)
     - **Completed Shelf** (`completed`)
   - Registered **Artisan** sprites walk between stations as SSE events arrive, display live status speech bubbles on `task.status_posted`, and open the React inspection drawer when clicked.
2. **Docked / Switchable Kanban & Table Workspace:**
   - Full Tailwind CSS Kanban board and filterable list view, task creation modal (with priority, `scheduledAt`, `blockedBy`, `parentTaskId`, `requiredCapabilities`, `requireReview`), human review approval/reply controls, and Artisan/Webhook management panels.

## Consequences

- **Self-Contained Visuals:** Procedural offscreen-canvas sprite sheets guarantee sharp, cohesive pixel art without relying on external binary asset packs.
- **Zero Usability Compromise:** Operators get ambient spatial situational awareness alongside high-density Kanban/table controls.

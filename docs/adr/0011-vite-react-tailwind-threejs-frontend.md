# ADR 0011: Vite + React + TypeScript + Tailwind CSS + Three.js Frontend Stack

- **Status:** Accepted (Three.js 3D stage rendering superseded by [ADR 0015](./0015-unified-2d-pixel-grid-renderer-and-atelier.md))
- **Date:** 2026-11-29

## Context

The Kobo dashboard combines rich interactive forms/drawers (creating tasks, dependency pickers, reviewing `awaiting_review` items, managing Artisans and webhooks) with real-time pixel-art animations driven by Three.js and SSE events.

## Decision

We will build the frontend with **Vite + React + TypeScript + Tailwind CSS**, integrating a dedicated **Three.js** orthographic/2.5D pixel-art renderer (`THREE.NearestFilter` crisp pixel textures, procedural sprite-sheet/tile generation, and lightweight particle/lighting effects) synchronized with React state via a clean scene controller bridge.

## Consequences

- **Crisp Pixel Art at 60fps:** Decoupling the Three.js render loop from React component re-renders avoids React reconciliation overhead on per-frame sprite animations while letting clicks in the canvas open React drawers seamlessly.

# ADR 0016: Palette-Indexed Paper-Doll Pixel Atlases and Handle-Seeded Artisan Traits

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

To reach _Stardew Valley_-grade visual detail (`16×16` world tiles, multi-tile `32×32`–`48×48` stations, `16×32` character sheets, and `48×48` close-up portraits), Kobo needs rich multi-tone pixel shading while still letting users pick arbitrary hex colors (`primaryColor`, `accentColor`) and letting headless MCP agents auto-register without specifying appearance fields. Pre-baked static PNGs with runtime multiply-tinting produce muddy shadows or inconsistent texel grids, while requiring new mandatory fields in `SpriteConfig` would break existing persisted Artisans and minimal MCP registrations.

## Decision

1. **Deterministic Palette-Indexed Pixel Compiler:** We will author environment tiles, multi-tile stations, `16×32` layered character sprite sheets, and `48×48` portraits as palette-indexed pixel templates in TypeScript, compiled once into cached offscreen Canvas atlases. Custom hex colors automatically expand into 4-tone hue-shifted pixel-art shading ramps (warm highlight, midtone, cool shadow, deep outline) rather than flat fills or grayscale multiply-blending.
2. **Backward-Compatible Layered `SpriteConfig` with `@handle` Seeding:** `@kobo/shared`'s `SpriteConfig` will retain `archetype`, `primaryColor`, and `accentColor` while adding optional _Stardew Valley_-style traits (`skinTone`, `hairStyle`, `hairColor`, `accessory`). Any omitted trait is deterministically seeded from a hash of `artisan.handle` so two Artisans of the same Craft Archetype automatically appear as distinct individuals without requiring schema migrations or extra MCP parameters.

## Consequences

- **Zero Mixels & Synchronous Testing:** Every frame and tile aligns to an exact integer pixel grid with zero network asset race conditions in browser or Vitest environments.
- **Expressive Individuality:** Foremen get live `48×48` portrait previews when customizing Artisans in `ArtisansModal` and `Atelier`, while auto-registered AI Artisans remain effortless and visually unique.

# 01 — Layered Artisan Appearance, `@handle` Trait Seeding & Live `48×48` Pixel Portrait Preview

**Kobo MCP Task:** `6b0d9bf2c8a2439cd2bbc3d6` (Parent Epic: `6b0d9be6c8a2439cd2bbc3c9`, Project: `kobo-dev`)

**What to build:** Enable rich *Stardew Valley*-style Artisan individuality end-to-end across contracts, MCP, backend persistence, and the Artisans modal. Foremen can customize optional appearance traits (`skinTone`, `hairStyle`, `hairColor`, `accessory`) alongside **Craft Archetype**, `primaryColor`, and `accentColor` (shaded via automatic 4-tone hue-shifted pixel ramps) while previewing a live animated `48×48` pixel portrait. Omitted traits seed deterministically from `@handle` so existing Artisans and minimal MCP registrations automatically look distinct.

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] Shared Artisan appearance contracts, REST endpoints, MongoDB persistence, and MCP `upsert_artisan_profile` accept optional `skinTone`, `hairStyle`, `hairColor`, and `accessory` traits while keeping minimal `{ archetype, primaryColor, accentColor }` registrations 100% backward-compatible.
- [ ] Omitted optional appearance traits resolve deterministically from the Artisan's `@handle` so two Artisans sharing the same **Craft Archetype** render as visually distinct individuals.
- [ ] Custom `primaryColor`, `accentColor`, `hairColor`, and `skinTone` expand into 4-tone hue-shifted pixel-art shading ramps (warm highlight, midtone, cool shadow, deep outline) with zero mixels.
- [ ] The Artisans management modal and stage Artisan badges replace flat color squares with crisp `48×48` pixel-art portraits, live customization controls, and full 4-locale translations (`en`, `ja`, `zh-CN`, `zh-TW`).
- [ ] Workshop System Seam and Dashboard Seam tests verify both minimal and full layered Artisan profile round-tripping, deterministic `@handle` seeding, and localized UI controls.

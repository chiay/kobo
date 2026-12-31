# ADR 0025: Kajiya Art Scale-Up on Canvas2D (No Three.js Return)

## Status

Accepted — implemented on `feat/kajiya-pixel-art`.

## Context

The kajiya redraw (hachimaki/tasuki/maekake workwear; clay hodo trench, fuigo
bellows, rectangular anvil block) still read too small and sparse at the
default stage scale: 16x32 artisans and 40x32 alcoves on a 16px tile grid,
integer-snapped fit scaling, and a 260px split-stage viewport. The concept
sheets call for readable faces, clothing detail, trade tools, and a dense
workshop interior. The Foreman explicitly permitted switching renderers
(e.g. Three.js) if Canvas2D could not meet the design.

## Decision

- **Stay on Canvas2D.** The limitation was texel resolution and viewport
  height, not the renderer: Canvas2D renders larger authored sprites with
  nearest-neighbor sampling, and the existing choreography, Y-depth
  hit-testing, replay, and identity recoloring all operate in world
  coordinates that scale cleanly. Three.js (removed in ADR 0015/0016) would
  add a 3D rewrite risk for a fundamentally 2D pixel-art look.
- **Double texel geometry:** 32px tiles, 32x64 artisans (12 animation rows x
  4 frames unchanged), 120x96 craft alcoves (1.5x prop scale, see addenda), 96x96 portraits. Archetype enum values and i18n labels are
  unchanged; world coordinates and hit targets doubled.
- **Exact-fit scaling** replaces integer snapping, which had shrunk the room
  back to its old display size; stage/atelier viewports are taller
  (split 480px, expanded 600px, atelier 660px at `sm`+).
- **Denser room:** noren curtain, kamidana shrine and tool rack placed in
  window gaps, floor props (charcoal baskets, crates, blade rack, indigo
  runner).

## Consequences

- Sprite sheets compile at 4x pixels per artisan (128x768); atlases remain
  cached per identity, per-frame work is unchanged in structure.
- Fractional fit scales can produce uneven texel widths on DPR=1 displays;
  nearest-neighbor keeps edges crisp and DPR>=2 lands on whole device
  pixels at common scales.
- ADR 0015/0016 remain in force; their 16px geometry figures are superseded
  by this ADR.

## Addendum (prop scale)

Playtest feedback: 80x64 alcoves were the same height as the 32x64 artisans,
so stoves/desks read smaller than the humans. Alcoves are now 160x128
(5x artisan width, 2x height) with full-resolution detail overlays, stations
(scroll board, review counter, completed shelf, tea hearth) compile at 3x
their authored grid (144px wide), and floor props/lanterns/bonsai scaled to
match. The stage world grew to 22x15 tiles and the atelier to 28x17, with taller back walls (stage 96px = 1.5x artisan height, atelier 128px = 2x), 102x72 shoji windows, and scaled-up noren/kamidana/tool rack so the room itself is sized for the larger humans and forge and choreography/blocked
footprints were reworked around the larger furniture; characters are
unchanged. Sprite Loupe labels corrected to 32x64 strip / 96x96 portraits.

## Addendum (1.5x prop scale, irori hearth, aisle routing)

Further playtest feedback: 2x alcoves dwarfed the artisans and artisans ran
over desks/benches. Prop scale is now 1.5x the original geometry: alcoves
120x96 (compiled at 160x128, drawn nearest-neighbor at 120x96), stations
144px wide, 102x72 shoji. The stage world is 21x14 tiles and the atelier
27x16, with aisle rows between furniture rows. The tea hearth was redesigned
as an irori (wooden frame, ash bed, jizaikagi hook with tetsubin kettle,
zabuton cushions, 144x80). Movement now routes from the artisan's actual
tile through BFS aisle tiles to the stance: furniture footprints block tiles
whose feet (sprite center, top+60) would land inside a desk/bench/alcove, a
regression test steps an artisan through craft/review/shelf/tea/carry phases
asserting feet never enter a furniture footprint, and stationary phase
changes no longer re-walk the errand route.

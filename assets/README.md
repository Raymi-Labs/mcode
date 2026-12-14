# Mcode brand assets

Run `vp run icons:export` at the repository root after changing the artwork. Commit
the generated assets together. `vp run icons:check` compares the tracked output
byte for byte without writing files. The Composer and Android export aliases run
the same generator so a platform export always uses the current design.

`scripts/lib/mcode-icon.ts` defines the four facets, palettes and optical sizes.
`packages/shared/src/mcodeBrand.ts` defines the single-color silhouette used in
the app and in native templates. Keep the two DMG header marks in sync with it.
`scripts/lib/brand-assets.ts` maps the existing filenames to their consumers.

- Production uses graphite and silver, Nightly uses violet and Dev uses steel blue.
- Favicons and Windows icons use a pixel-aligned 16 px mark, flat facets at
  24–48 px and the full artwork from 64 px. The checked-in web public folder is
  Dev. Release builds copy their own channel assets into the build output.
- macOS uses an 824 px tile in a 1024 px canvas. The 16 and 32 px sources preserve
  the optical simplifications when building the ICNS file.
- iOS and Apple Touch use a full-bleed background. Icon Composer projects are
  generated with separate background and foreground layers.
- Android uses adaptive foreground and background layers. Its themed, notification
  and widget icons use monochrome artwork on transparency.

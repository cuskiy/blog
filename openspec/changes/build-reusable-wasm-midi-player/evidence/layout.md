# Music page and output (6.5)

Firefox 161.0.1, BiDi viewport 320 × 850 and 1280 × 850 CSS pixels,
device scale 1. Measured getBoundingClientRect, computed grid tracks,
root size and computed colors converted via a canvas to sRGB. Used the
initial active tab for layout and a newly foregrounded tab for keyboard
tests: the initial blank tab could change activeElement while
document.hasFocus() was false. Only focused runs count below.

- [Light](light.txt), [dark + reduced motion](dark.txt): exactly 1 and
  4 columns at 320 and 1280. Document width equaled viewport width.
  Shortest button heights 32.33 / 33.40 px; minimum widths 288 /
  222.40 px. Art insets 41.6 / 448 px per side. Root 16 px. Body
  contrast 18.10:1 light and 12.43:1 dark, minimum music button
  contrast 11.28 and 7.85 at rest. One h1, two banks, 49 tracks and
  no volume input.
- BiDi Tab reached skip, navigation, both banks and first song in order;
  :focus-visible and 2 px solid outline confirmed. Enter played yuetu,
  Space paused, Tab + Enter switched to mysteryoflove, pointer to
  glassmoon. Light playback ran two wave animations and the overflowing
  title scrolled. Under reduced motion there were zero running animations
  and no scrolling marker.
- [Delayed scripts](delay-ui.txt): while JS responses were held, all
  51 buttons were disabled with progress cursor, then all enabled.
  [JS disabled](nojs.txt): a separate javascript.enabled=false profile
  retained 49 readable songs, visible no-script note and disabled controls.
  A synchronous inspection sandbox was needed; awaiting a page Promise
  with scripting disabled did not resolve.
- [Tree comparison](site-delta.txt): 94 files before, 102 after. 82
  non-script files byte-identical, including styles and artwork. Compared
  the three other non-script files separately: all credit lines unchanged
  in catalog order; HTML identical after normalizing hashed script URLs
  and the player credit block. Search output changed only by minifier
  identifiers (unminified bundles identical). The other changes are the
  music runtime, its release material and service worker. The download,
  illustration and other independent JS entries retain their original
  bytes. All 51 source and published media digests and all ordered titles
  and track identifiers match the working-tree baseline.

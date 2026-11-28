/**
 * GeoCode's own icons for the sprite, drawn to sit beside Remix's line icons: as large in the 24x24 box as theirs, in
 * currentColor, with round caps and joins. generate-icon-sprite.mjs takes them in among its custom marks.
 */
export const geocodeGlyphs = [
  // The Work environment settings page: a globe on its stand, the outline as heavy as Remix's lines. The meridians are
  // a step lighter, so the globe stays open at 16px.
  [
    "geocode-globe",
    `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11.6" cy="9.4" r="6.6"/><path d="M18.18 2.82A9.3 9.3 0 0 1 5.02 15.98"/><path d="M11.6 18.7v2.55M7.8 21.25h7.6"/><path d="M11.6 2.8c-1.57 1.8-2.35 4-2.35 6.6s.78 4.8 2.35 6.6c1.57-1.8 2.35-4 2.35-6.6S13.17 4.6 11.6 2.8z" stroke-width="1.5"/></g>`,
  ],
]

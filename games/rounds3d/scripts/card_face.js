// Card faces — MTG-flavoured inline SVG art for every card in the pool (player ask).
// Pure strings, no assets, no deps: the draft overlay and the sandbox panel inject these so a card
// reads as a picture first and text second. Same module in every tab — cards are pure data, the art
// is derived locally from the id (render-only, invariant 5: nothing here ever crosses the wire).

/** Category hues — the pool's families read at a glance by frame colour. */
export const HUES = {
  bullet: '#ffb648',   // projectile lifecycle cards: warm amber
  body: '#5ad48f',     // body/mobility/utility: teal-green
  block: '#9fd8ff',    // the shield family: shield-blue (matches the bubble FX)
  reload: '#7ce3a0',   // reload-tied synergy: fresh green
  special: '#c07cff',  // extremes with a cost: violet
};

/** id -> { icon, hue }. Unknown ids fall back to a rune so a future card never renders empty. */
export const ART = {
  fastball: { icon: 'bullet', hue: HUES.bullet },
  bigbullet: { icon: 'bulletBig', hue: HUES.bullet },
  ricochet: { icon: 'bounce', hue: HUES.bullet },
  targetbounce: { icon: 'homing', hue: HUES.bullet },
  explosive: { icon: 'flame', hue: HUES.bullet },
  poison: { icon: 'drip', hue: HUES.bullet },
  barrage: { icon: 'triple', hue: HUES.bullet },
  heavyrounds: { icon: 'anvil', hue: HUES.bullet },
  unstoppable: { icon: 'burst', hue: HUES.special },
  longrange: { icon: 'arrow', hue: HUES.bullet },
  glass: { icon: 'crack', hue: HUES.special },
  extrahealth: { icon: 'heart', hue: HUES.body },
  swiftfeet: { icon: 'boot', hue: HUES.body },
  leaping: { icon: 'spring', hue: HUES.body },
  lifetap: { icon: 'dropHeart', hue: HUES.body },
  beetle: { icon: 'beetle', hue: HUES.body },
  killer: { icon: 'star', hue: HUES.special },
  immovable: { icon: 'anchor', hue: HUES.body },
  secondwind: { icon: 'wind', hue: HUES.body },
  deadeye: { icon: 'scope', hue: HUES.bullet },
  moonboots: { icon: 'moon', hue: HUES.body },
  battery: { icon: 'battery', hue: HUES.reload },
  mending: { icon: 'cross', hue: HUES.reload },
  vengeance: { icon: 'return', hue: HUES.block },
  bigshield: { icon: 'shieldOut', hue: HUES.block },
  quickcharge: { icon: 'boltCircle', hue: HUES.block },
  backupcell: { icon: 'stack', hue: HUES.block },
};

/** Hand-tuned 24×24 glyphs — stroke drawings, single colour, rounded joins. Deliberately simple:
 *  readable at 40px in the sandbox chips and 150px in the draft window alike. Exported so the unit
 *  lane can prove every ART entry names a real glyph (a typo silently falls back to the rune —
 *  two cards that render identical is exactly the dead-coverage bug this repo guards against). */
export const ICONS = {
  bullet: 'M9 3h6l2 6-2 12h-6L7 9z',                       // standing cartridge silhouette
  bulletBig: 'M7 3h10l3 7-3 11H7L4 10z',
  bounce: 'M3 20L9 8l6 8 6-12',                            // zigzag off walls
  homing: 'M4 20C10 20 8 8 20 4M20 4l-6 1M20 4l-1 6',      // curve then arrowhead
  flame: 'M12 2c3 5 6 6 6 11a6 6 0 1 1-12 0c0-3 2-4 2-7 1 2 2 2 4 2-1-3-1-4 0-6z',
  drip: 'M12 3s6 8 6 12a6 6 0 1 1-12 0c0-4 6-12 6-12z',    // poison drop
  triple: 'M4 12h5M4 7h9M4 17h9M15 12l5-3v6z',             // spread fan + arrowhead
  anvil: 'M4 9h16l-3 4H7zM8 13l-1 6h10l-1-6M6 19h12',
  burst: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5L19 19M19 5l-3.5 3.5M8.5 15.5L5 19',
  arrow: 'M2 12h14M16 12l-4-4M16 12l-4 4M20 5v14',         // long shot + range line
  crack: 'M12 2l7 5-3 8-7 7-5-9 4-4zM10 6l3 4-2 3',        // fractured gem
  heart: 'M12 20s-8-4.5-8-11a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6.5-8 11-8 11z',
  dropHeart: 'M12 21s-6-3.5-6-8a6 6 0 0 1 12 0c0 4.5-6 8-6 8zM12 9v4M10 11h4',
  boot: 'M7 3v10l-3 3v5h17v-4l-6-1V3z',
  spring: 'M6 21h12M7 18c10-2 0-4 10-6M7 12c10-2 0-4 10-6M9 3h6v3H9z',
  beetle: 'M12 6a5 6 0 0 1 5 6c0 4-2.5 7-5 7s-5-3-5-7a5 6 0 0 1 5-6zM12 6V3M7 9L3 7M17 9l4-2M7 14H3M17 14h4',
  star: 'M12 2l2.5 6.5L21 9l-5 4.5L17.5 21 12 17l-5.5 4L8 13.5 3 9l6.5-.5z',
  anchor: 'M12 3a2.5 2.5 0 1 0 .01 0M12 8v11M12 19c-5 0-8-3-8-7h3M12 19c5 0 8-3 8-7h-3M8 11h8',
  wind: 'M3 8h11a3 3 0 1 0-3-3M3 13h14a3 3 0 1 1-3 3M3 18h7',
  scope: 'M12 4a8 8 0 1 0 .01 0M12 1v6M12 17v6M1 12h6M17 12h6',
  moon: 'M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z',
  battery: 'M4 8h13v8H4zM17 10h3v4h-3M10 9l-2 3h4l-2 3',   // cell + bolt inside
  cross: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
  return: 'M7 4L3 8l4 4M3 8h11a6 6 0 0 1 0 12H8',          // U-turn arrow: your round comes back
  shieldOut: 'M12 2l8 3v6c0 5-3.5 8.5-8 11-4.5-2.5-8-6-8-11V5zM2 2l2 2M22 2l-2 2M2 22l2-2M22 22l-2-2',
  boltCircle: 'M12 3a9 9 0 1 0 .01 0M13 7l-4 6h6l-4 5',
  stack: 'M4 13h16v7H4zM6 4h12v6H6z',                      // stacked cells: bank capacity
  rune: 'M12 3l8 9-8 9-8-9z',                              // fallback: a plain diamond
};

/** The inline SVG for one card's art window. Hue-tinted glyph over a soft radial glow, thin double
 *  frame like a trading-card border. `size` is the rendered width in px (height follows). */
export function cardArt(id, size = 150) {
  const a = ART[id] ?? { icon: 'rune', hue: HUES.special };
  const glyph = ICONS[a.icon] ?? ICONS.rune;
  const gid = `cg-${id}`; // gradient id is unique per card — several cards share a DOM tree
  return `<svg viewBox="0 0 240 150" width="${size}" role="img" aria-label="${id}">
  <defs>
    <radialGradient id="${gid}" cx="50%" cy="42%" r="75%">
      <stop offset="0%" stop-color="${a.hue}" stop-opacity="0.5"/>
      <stop offset="55%" stop-color="${a.hue}" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#0c0e12" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="3" y="3" width="234" height="144" rx="10" fill="#12141a" stroke="${a.hue}" stroke-opacity="0.55" stroke-width="2"/>
  <rect x="9" y="9" width="222" height="132" rx="7" fill="none" stroke="#2c313a" stroke-width="1"/>
  <rect x="9" y="9" width="222" height="132" rx="7" fill="url(#${gid})"/>
  <g transform="translate(84,39) scale(3)" fill="none" stroke="${a.hue}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="${glyph}"/>
  </g>
</svg>`;
}

/** Small square chip for list buttons (sandbox panel): frame + glyph only, no glow rect. */
export function cardChip(id, size = 18) {
  const a = ART[id] ?? { icon: 'rune', hue: HUES.special };
  const glyph = ICONS[a.icon] ?? ICONS.rune;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${a.hue}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${glyph}"/></svg>`;
}
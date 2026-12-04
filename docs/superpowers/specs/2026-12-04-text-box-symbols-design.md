# Maths symbols and non-Latin letters in text boxes (#315)

## Why

Text boxes are saved in Helvetica with WinAnsi encoding. Every other character
(`∫`, `≤`, `α`, `→`, Cyrillic …) is saved as `?`, although it looks right on
screen, because the system substitutes a font there.

## Goals

- Extended Latin, Greek, Cyrillic, maths symbols and arrows look the same in
  the editor, in the committed box and in every PDF viewer.
- The saved text can be searched and copied.
- Line breaks and alignment are the same on screen and in the PDF.

## Non-goals

- Arabic, Hebrew and other scripts that need shaping, Chinese, Japanese,
  Korean, emoji, and combining accents. They are still saved as `?`.
- Repairing boxes saved earlier: their `?` goes away the next time the box is
  changed and saved.

## Anti-goals

- Any change to the saved appearance of text that fits WinAnsi.
- Font work at startup, while drawing or while rendering pages.

## Approaches considered

- **A. Bundled, trimmed DejaVu Sans with our own subsetter.** Picked by the
  agent; the maintainer picked the character coverage and left the technical
  choice open. More code, but no dependency and the same result everywhere.
- **B. The same font with a subsetting crate.** Less code, one more
  dependency, mostly for font formats we don't use.
- **C. System fonts.** Nothing to bundle, but the result depends on the
  computer and many fonts lack maths symbols.

## Design

**Font.** DejaVu Sans and DejaVu Sans Bold, trimmed to the characters above
(219 and 217 KB; 123 and 121 KB compressed), committed with their licence and
the script that trims them. Italic text is the upright font, slanted.

**Which font draws a character.** Characters in WinAnsi: Helvetica, as today.
Others the bundled font has: the bundled font. Anything else: `?`, as today.

**Saving (Rust).** A line that mixes both switches fonts within the line. A box
that needs the bundled font gets its own embedded font with only the glyphs it
uses, and a `/ToUnicode` map. One font per box keeps a box self-contained when
it is flattened, merged or saved again.

**On screen (TypeScript).** An `@font-face` limited by `unicode-range` to the
characters the bundled font draws, so the browser loads it only when a box
needs it. It comes before Arial in the font stack, because Arial has its own
Greek and Cyrillic letters. Widths come from a small generated table, so
measuring stays synchronous and never waits for the font.

**Size.** The font is in the app twice (screen and saving): about 0.5 MB more
to download.

## Tests

- Rust: subsetting, widths, mixed lines, and a roundtrip of a box with symbols
  (fonts, `/ToUnicode`, text). WinAnsi-only boxes are written as before.
- TypeScript: measuring and wrapping; the width table matches the font.
- By eye: the saved PDF in pdf.js and Edge, next to the app.

## Left to the builder

The slant of italic text, the layout of the width table, and the structure of
the subsetter.

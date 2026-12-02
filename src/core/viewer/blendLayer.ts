import type { Annotation } from '../session/model'

/**
 * Whether `a` is drawn in the overlay's blend layer: marks that multiply with
 * the page (the marker's Highlighter look), under every other annotation.
 *
 * The layer blends as a whole (`mix-blend-mode` on its `<svg>`), not each mark
 * on its own: the WebKit in apps on macOS blends an SVG element only with the
 * SVG's own content, so a mark set to multiply came out opaque over the page
 * canvas and hid its text (#268). Blending the layer works in every engine.
 * The cost: these marks sit under shapes, text boxes and pen strokes, whatever
 * the drawing order.
 *
 * `covered`: a highlight covering its text in memory mode, drawn opaque.
 */
export function inBlendLayer(a: Annotation, covered: boolean): boolean {
  if (a.kind === 'highlight') return !covered && a.blend !== 'normal'
  if (a.kind === 'ink') return a.blend === 'multiply'
  return false
}

// Identical JSON shape to Rust AnnotationDto.
export type RGB = [number, number, number];           // 0..1
export type Point = [number, number];                 // PDF user space
export type Rect = [number, number, number, number];  // x1, y1, x2, y2 (PDF, y up)
export type Quad = [number, number, number, number, number, number, number, number]; // PDF QuadPoints order: TL, TR, BL, BR

/**
 * `flattened`: to be burned into the page content on the next save (drawn
 * there by its appearance, the annotation object removed). Until then it is
 * still shown but no longer editable, and undo brings it back. Absent when
 * not flattened (the reader never sets it).
 */
interface Base { id: string; page: number; sourceRef: string | null; modifiedAt: string; author: string; flattened?: true }
/**
 * `blend`: how the stripe blends with the page. Absent = multiply (bright
 * paper: crisp text, bright stripe). 'normal' for marks made on a dark
 * background, where multiply would vanish (see tools/marker/background.ts).
 * `hostId`: id of the text box (`FreeTextAnnotation`) the mark was made on;
 * absent for marks on the PDF page's own text.
 */
export interface HighlightAnnotation extends Base { kind: 'highlight'; quads: Quad[]; color: RGB; opacity: number; blend?: 'normal' | 'multiply'; hostId?: string }
/**
 * Underlined or struck-through text: `quads` are the text's line boxes (as for
 * highlights); the line is drawn inside each quad (see geometry/textLines.ts).
 * Saved as /Underline or /StrikeOut. `hostId`: id of the host text box, if any.
 */
/** `opacity`: only text lines made elsewhere have one (`/CA`); absent: opaque, as JuliePDF draws them. */
export interface TextLineAnnotation extends Base { kind: 'underline' | 'strikeout'; quads: Quad[]; color: RGB; hostId?: string; opacity?: number }
/** Annotations made from selected text (their quads are the text's line boxes). */
export type TextMarkupAnnotation = HighlightAnnotation | TextLineAnnotation
/**
 * `pressure`: pen pressure (0..1) per point, one array per stroke, recorded
 * only for pen tool strokes drawn with a pen. Absent: every stroke has the
 * constant `width`. Present: each point's width follows its pressure (see
 * geometry/pressure.ts) and the strokes are drawn and saved as filled outlines.
 */
export interface InkAnnotation extends Base { kind: 'ink'; strokes: Point[][]; color: RGB; width: number; opacity: number; blend: 'normal' | 'multiply'; role: 'pen' | 'marker'; pressure?: number[][] }
/** Horizontal alignment of a text box's lines; saved as /Q (0, 1, 2). */
export type TextAlign = 'left' | 'center' | 'right'
/**
 * Turn of a box-shaped annotation (text box, shape, image): degrees,
 * counter-clockwise (in PDF space and on screen), in (-180, 180]. The
 * annotation is its `rect` drawn as without a turn, then turned around the
 * rect's centre; `rect` itself stays axis-aligned. Absent: not turned (the
 * reader leaves it out then). Saved as a turned appearance (`/Matrix`), with
 * `/Rect` the turned box's bounds; see core/geometry/rotation.ts.
 */
export interface Rotatable { rotation?: number }
/**
 * A text box. `bold` and `italic` style the whole box (Helvetica-Bold /
 * -Oblique / -BoldOblique in the PDF); absent: regular (the reader leaves
 * them out then).
 */
export interface FreeTextAnnotation extends Base, Rotatable { kind: 'freetext'; rect: Rect; text: string; lines: string[]; fontSize: number; textColor: RGB; background: { color: RGB; opacity: number } | null; align: TextAlign; bold?: boolean; italic?: boolean }
/**
 * The stroke of a shape's border or of a line. `dash`: the dash pattern
 * (on, off, …) in multiples of `width`, so it scales with the width, drawn
 * with flat ends (saved as `/BS /S /D`); absent: solid.
 */
export interface StrokeStyle { color: RGB; width: number; opacity: number; dash?: number[] }
/**
 * Rectangle or circle. `rect` is the geometric outline (centre of the border
 * stroke, x1 < x2, y1 < y2), for circles the circle's bounding box (an
 * ellipse once resized). At least one of border and fill is set.
 */
export interface ShapeAnnotation extends Base, Rotatable {
  kind: 'shape'
  shape: 'rect' | 'circle'
  rect: Rect
  border: StrokeStyle | null
  fill: { color: RGB; opacity: number } | null
}
/**
 * A straight line (two points), a polyline (more) or either with an arrowhead
 * at its last point. `points` are the centre line of the stroke. Saved as
 * /Line (two points) or /PolyLine, the arrowhead as line ending /OpenArrow.
 */
export interface LineAnnotation extends Base {
  kind: 'line'
  points: Point[]
  arrow: boolean
  border: StrokeStyle
}
/**
 * A pasted image, drawn upright on screen and stretched to fill `rect`
 * (x1 < x2, y1 < y2). `image` is the PNG (base64, no `data:` prefix) and its
 * pixel size. Saved as a /Stamp annotation.
 */
export interface ImageAnnotation extends Base, Rotatable {
  kind: 'image'
  rect: Rect
  image: { width: number; height: number; png: string }
}
export type Annotation = HighlightAnnotation | TextLineAnnotation | InkAnnotation | FreeTextAnnotation | ShapeAnnotation | LineAnnotation | ImageAnnotation;

/**
 * A page's explanation: a few sentences on what the page says, generated by
 * an AI model (`model`) or written by hand (`model` null). Per-page document
 * data, not an annotation: saved as JuliePDF page-piece data that other
 * viewers ignore. Same JSON shape as the Rust ExplanationDto.
 */
export interface Explanation {
  text: string
  model: string | null
  /** ISO time it was generated or last edited. */
  createdAt: string
}

/** Whether tools may select, move, merge or erase `a` (a flattened annotation is page content to be). */
export function isEditable(a: Annotation): boolean {
  return !a.flattened
}

/** `page` is 0-based here (session.currentPage / goToPage are 1-based). */
export function newId(): string {
  return crypto.randomUUID()
}

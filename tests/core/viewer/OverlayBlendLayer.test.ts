// @vitest-environment jsdom
import { render } from '@testing-library/svelte'
import { flushSync } from 'svelte'
import type { PageViewport } from 'pdfjs-dist'
import { beforeEach, describe, expect, it } from 'vitest'
import '../../../src/annotations'
import type {
  HighlightAnnotation,
  InkAnnotation,
  ShapeAnnotation,
} from '../../../src/core/session/model'
import { AnnotationStore } from '../../../src/core/session/store.svelte'
import { annotationView } from '../../../src/core/viewer/annotationView.svelte'
import { inBlendLayer } from '../../../src/core/viewer/blendLayer'
import Overlay from '../../../src/core/viewer/Overlay.svelte'

/**
 * Marks that multiply with the page are drawn in a layer of their own that
 * blends as a whole: WebKit on macOS blends an SVG element only within its
 * SVG, so a multiplied highlight hid its text there (#268).
 */

// Page 100pt tall at scale 2.
const vp = {
  scale: 2,
  rotation: 0,
  width: 200,
  height: 200,
  convertToViewportPoint: (x: number, y: number) => [x * 2, (100 - y) * 2],
  convertToPdfPoint: (x: number, y: number) => [x / 2, 100 - y / 2],
} as unknown as PageViewport

const base = { page: 0, sourceRef: null, modifiedAt: '', author: '' }
const highlight = (id: string, blend?: 'normal' | 'multiply'): HighlightAnnotation => ({
  ...base,
  id,
  kind: 'highlight',
  quads: [[10, 90, 50, 90, 10, 80, 50, 80]],
  color: [1, 1, 0],
  opacity: 1,
  ...(blend && { blend }),
})
const ink = (id: string, blend: 'normal' | 'multiply', role: 'pen' | 'marker'): InkAnnotation => ({
  ...base,
  id,
  kind: 'ink',
  strokes: [
    [
      [10, 10],
      [20, 20],
    ],
  ],
  color: [0, 0, 0],
  opacity: 1,
  width: 2,
  blend,
  role,
})
const shape: ShapeAnnotation = {
  ...base,
  id: 's',
  kind: 'shape',
  shape: 'rect',
  rect: [10, 10, 40, 40],
  color: [1, 0, 0],
  width: 1,
  opacity: 1,
} as ShapeAnnotation

function mount(
  annotations: (HighlightAnnotation | InkAnnotation | ShapeAnnotation)[],
  props: Record<string, unknown> = {},
) {
  const store = new AnnotationStore()
  for (const a of annotations) store.add(a)
  const r = render(Overlay, { props: { pageNumber: 1, scale: 2, store, viewport: vp, ...props } })
  return {
    ...r,
    layer: () => r.container.querySelector<SVGSVGElement>('svg.blend-layer'),
    overlay: () => r.container.querySelector<SVGSVGElement>('svg.overlay')!,
  }
}

beforeEach(() => {
  if (annotationView.memory) annotationView.toggleMemory()
  if (annotationView.hidden) annotationView.toggleHidden()
})

describe('inBlendLayer', () => {
  it('takes multiplied highlights and marker strokes, nothing else', () => {
    expect(inBlendLayer(highlight('a'), false)).toBe(true) // absent blend = multiply
    expect(inBlendLayer(highlight('a', 'multiply'), false)).toBe(true)
    expect(inBlendLayer(highlight('a', 'normal'), false)).toBe(false) // see-through
    expect(inBlendLayer(highlight('a'), true)).toBe(false) // covered: opaque
    expect(inBlendLayer(ink('i', 'multiply', 'marker'), false)).toBe(true)
    expect(inBlendLayer(ink('i', 'normal', 'pen'), false)).toBe(false)
    expect(inBlendLayer(shape, false)).toBe(false)
  })
})

describe('Overlay: blend layer', () => {
  it('draws multiplied marks in the layer, under the overlay, and the rest in the overlay', () => {
    const { container, layer, overlay } = mount([
      highlight('h'),
      ink('m', 'multiply', 'marker'),
      highlight('see', 'normal'),
      ink('p', 'normal', 'pen'),
      shape,
    ])
    const l = layer()!
    expect(l).not.toBeNull()
    expect(l.compareDocumentPosition(overlay()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(l.querySelectorAll('polygon')).toHaveLength(1)
    expect(l.querySelectorAll('path')).toHaveLength(1)
    // The see-through highlight, the pen stroke and the shape stay in the overlay.
    expect(overlay().querySelectorAll('polygon')).toHaveLength(1)
    expect(container.querySelectorAll('svg')).toHaveLength(2)
  })

  it('has the overlay viewBox and no input handlers of its own', () => {
    const { layer, overlay } = mount([highlight('h')])
    expect(layer()!.getAttribute('viewBox')).toBe(overlay().getAttribute('viewBox'))
    expect(layer()!.getAttribute('role')).toBeNull()
    expect(layer()!.getAttribute('aria-hidden')).toBe('true')
  })

  it('is not there on pages without multiplied marks', () => {
    const { layer } = mount([highlight('see', 'normal'), ink('p', 'normal', 'pen')])
    expect(layer()).toBeNull()
  })

  it('draws a multiplied tool preview in the layer', () => {
    const { layer } = mount([], { preview: highlight('live') })
    expect(layer()!.querySelectorAll('polygon')).toHaveLength(1)
  })

  it('moves covered highlights (memory mode) to the overlay, and back once revealed', () => {
    const { layer, overlay } = mount([highlight('h')])
    annotationView.toggleMemory()
    flushSync()
    expect(layer()).toBeNull()
    expect(overlay().querySelector('[data-reveal="h"]')).not.toBeNull()
    annotationView.reveal('h')
    flushSync()
    expect(layer()!.querySelectorAll('polygon')).toHaveLength(1)
  })

  it('hides with the other annotations (H)', () => {
    const { layer } = mount([highlight('h')])
    annotationView.toggleHidden()
    flushSync()
    expect(layer()!.classList.contains('annotations-hidden')).toBe(true)
  })
})

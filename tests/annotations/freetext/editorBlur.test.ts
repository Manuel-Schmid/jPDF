// @vitest-environment jsdom
import { render } from '@testing-library/svelte'
import { flushSync } from 'svelte'
import type { PageViewport } from 'pdfjs-dist'
import { describe, expect, it, vi } from 'vitest'
import type { TextEdit } from '../../../src/core/registry/tools'
import type { FreeTextAnnotation } from '../../../src/core/session/model'
import EditorHost from './EditorHost.svelte'

const vp = {
  scale: 1,
  rotation: 0,
  width: 200,
  height: 100,
  convertToViewportPoint: (x: number, y: number) => [x, 100 - y],
  convertToPdfPoint: (x: number, y: number) => [x, 100 - y],
} as unknown as PageViewport

const draft: FreeTextAnnotation = {
  id: 'a', page: 0, sourceRef: null, modifiedAt: 't', author: 'A', kind: 'freetext',
  rect: [10, 10, 80, 30], text: 'hi', lines: ['hi'], fontSize: 10, textColor: [0, 0, 0], background: null,
}

/**
 * Browsers blur a focused element the moment it is taken out of the page
 * (jsdom does not): removing it dispatches `blur` on it, as Chromium does.
 */
function blurOnRemove(): () => void {
  const remove = Element.prototype.remove
  const removeChild = Node.prototype.removeChild
  const blurIfFocused = (node: Node, detach: () => void) => {
    const focused = document.activeElement
    const had = focused instanceof HTMLElement && node.contains(focused) ? focused : null
    detach()
    had?.dispatchEvent(new FocusEvent('blur'))
  }
  Element.prototype.remove = function (this: Element) {
    blurIfFocused(this, () => remove.call(this))
  }
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    blurIfFocused(child, () => removeChild.call(this, child))
    return child
  }
  return () => {
    Element.prototype.remove = remove
    Node.prototype.removeChild = removeChild
  }
}

function setup() {
  let host: { close(): void } | undefined
  const commit = vi.fn(() => host?.close())
  const edit: TextEdit = { draft, rotation: 0, sizing: false, setText: () => {}, commit }
  const r = render(EditorHost, { props: { initial: edit, vp } })
  host = r.component as unknown as { close(): void }
  flushSync()
  const textarea = r.container.querySelector('textarea')!
  return { host, commit, textarea }
}

describe('text box editor', () => {
  it('commits on blur', () => {
    const t = setup()
    expect(document.activeElement).toBe(t.textarea)
    t.textarea.blur()
    flushSync()
    expect(t.commit).toHaveBeenCalled()
  })

  // #378: unmounting the focused textarea blurs it after `edit` is gone.
  it('ends an edit while focused without throwing from the blur', () => {
    const t = setup()
    expect(document.activeElement).toBe(t.textarea)
    const errors: unknown[] = []
    const onError = (e: ErrorEvent) => {
      errors.push(e.error)
      e.preventDefault()
    }
    window.addEventListener('error', onError)
    const restore = blurOnRemove()
    try {
      t.host.close()
      flushSync()
    } finally {
      restore()
      window.removeEventListener('error', onError)
    }
    expect(t.textarea.isConnected).toBe(false)
    expect(errors).toEqual([])
  })
})

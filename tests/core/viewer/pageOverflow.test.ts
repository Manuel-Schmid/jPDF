import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// jsdom neither lays out nor scrolls, so the rule itself is checked. With
// `hidden` the browser can still scroll the page's content to show the caret
// of a text box that reaches past the page, and the document then moved with
// every key (#324).
it('a page cuts off what sticks out without being scrollable', () => {
  const source = readFileSync('src/core/viewer/PageView.svelte', 'utf8')
  const rule = /\n {2}\.page \{([^}]*)\}/.exec(source)?.[1].replace(/\/\*[\s\S]*?\*\//g, '')
  expect(rule).toMatch(/overflow: clip;/)
  expect(rule).not.toMatch(/overflow: (hidden|auto|scroll)/)
})

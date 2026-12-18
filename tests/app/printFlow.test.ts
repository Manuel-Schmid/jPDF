// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ printCopy: vi.fn() }))
vi.mock('../../src/core/ipc/api', async (orig) => ({
  ...(await orig<typeof import('../../src/core/ipc/api')>()),
  printCopy: h.printCopy,
}))

import {
  clearPrintPages,
  defaultPrintDeps,
  PRINT_ROOT_ID,
  printRoot,
  printScale,
  printSession,
  registerPrintCommands,
  type PrintDeps,
  type PrintPage,
} from '../../src/app/printFlow'
import { CommandRegistry } from '../../src/core/registry/commands'
import { KeybindingRegistry } from '../../src/core/registry/keybindings'
import { addAnnotations } from '../../src/core/session/commands'
import { History } from '../../src/core/session/history.svelte'
import type { InkAnnotation } from '../../src/core/session/model'
import { identityPages, type PageSpec } from '../../src/core/session/pages'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import { AnnotationStore } from '../../src/core/session/store.svelte'
import { toasts } from '../../src/ui/toasts.svelte'

function ink(id: string, author = ''): InkAnnotation {
  return {
    kind: 'ink', id, page: 0, sourceRef: null, modifiedAt: '2026-12-01T10:00:00Z', author,
    strokes: [[[0, 0], [10, 10]]], color: [1, 0, 0], width: 2, opacity: 1, blend: 'normal', role: 'pen',
  }
}

function fakeSession() {
  const store = new AnnotationStore()
  const history = new History(store)
  const s = {
    id: 'session-1',
    path: 'C:\\docs\\a.pdf',
    fileName: 'a.pdf',
    store,
    history,
    broken: false,
    plan: null as PageSpec[] | null,
    pagePlan: vi.fn((): Promise<PageSpec[]> | null => (s.plan ? Promise.resolve(s.plan) : null)),
    pages: identityPages(1),
    pendingEdit: null as (() => void) | null,
    commitPendingEdit() {
      const commit = s.pendingEdit
      s.pendingEdit = null
      commit?.()
    },
  }
  return s as typeof s & DocumentSession
}

const A4: PrintPage = { url: 'blob:a', width: 595.276, height: 841.89 }
const LANDSCAPE: PrintPage = { url: 'blob:b', width: 841.89, height: 595.276 }

function deps(pages: PrintPage[] = [A4]) {
  return {
    copy: vi.fn(async () => new ArrayBuffer(4)),
    draw: vi.fn(async () => pages),
    print: vi.fn(async () => {}),
    release: vi.fn(),
  } satisfies PrintDeps
}

const root = () => document.getElementById(PRINT_ROOT_ID)

beforeEach(() => {
  h.printCopy.mockReset()
  toasts.items.splice(0)
})

afterEach(() => {
  clearPrintPages()
})

describe('printScale', () => {
  it('draws at 200 dpi, and large pages with fewer pixels', () => {
    expect(printScale(595, 842)).toBeCloseTo(200 / 72)
    const poster = printScale(2384, 3370) // A0
    expect(poster).toBeLessThan(200 / 72)
    expect(2384 * 3370 * poster * poster).toBeCloseTo(16_000_000, -3)
  })
})

describe('printRoot', () => {
  it('has one image per page, each sized to its page with a named sheet per page size', () => {
    const el = printRoot([A4, LANDSCAPE, { ...A4, url: 'blob:c' }])
    const imgs = [...el.querySelectorAll('img')]
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['blob:a', 'blob:b', 'blob:c'])
    expect(imgs.map((i) => i.style.width)).toEqual(['595.28pt', '841.89pt', '595.28pt'])
    expect(imgs.map((i) => i.style.getPropertyValue('page'))).toEqual(['jpdf-sheet-0', 'jpdf-sheet-1', 'jpdf-sheet-0'])
    const css = el.querySelector('style')!.textContent!
    expect(css).toContain('@page jpdf-sheet-0 { size: 595.28pt 841.89pt; margin: 0 }')
    expect(css).toContain('@page jpdf-sheet-1 { size: 841.89pt 595.28pt; margin: 0 }')
    // Hidden on screen; only the pages print.
    expect(css).toMatch(/@media screen \{ #print-pages \{ display: none/)
    expect(css).toContain('body > :not(#print-pages) { display: none !important }')
  })
})

describe('printSession', () => {
  it('prints the drawn copy, then removes the pages and frees them after printing', async () => {
    const s = fakeSession()
    const d = deps([A4, LANDSCAPE])
    d.print.mockImplementation(async () => {
      // The pages are in place when the dialog opens.
      expect(root()?.querySelectorAll('img')).toHaveLength(2)
    })
    expect(await printSession(s, d)).toBe(true)
    expect(d.copy).toHaveBeenCalledWith(s)
    expect(d.print).toHaveBeenCalledOnce()
    expect(d.release).not.toHaveBeenCalled()

    window.dispatchEvent(new Event('afterprint'))
    expect(root()).toBeNull()
    expect(d.release.mock.calls.map((c) => c[0])).toEqual(['blob:a', 'blob:b'])
  })

  it('commits an open text box before copying', async () => {
    const s = fakeSession()
    const order: string[] = []
    s.pendingEdit = () => order.push('commit')
    const d = deps()
    d.copy.mockImplementation(async () => {
      order.push('copy')
      return new ArrayBuffer(4)
    })
    await printSession(s, d)
    expect(order).toEqual(['commit', 'copy'])
  })

  it('a new print replaces the pages of the last one', async () => {
    const s = fakeSession()
    const first = deps([A4])
    await printSession(s, first)
    await printSession(s, deps([LANDSCAPE]))
    expect(first.release).toHaveBeenCalledWith('blob:a')
    expect(document.querySelectorAll(`#${PRINT_ROOT_ID}`)).toHaveLength(1)
    expect(root()!.querySelector('img')!.getAttribute('src')).toBe('blob:b')
  })

  it('reports a failure, leaves no pages behind and frees them', async () => {
    const s = fakeSession()
    const d = deps([A4])
    d.print.mockRejectedValue(new Error('no printer'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await printSession(s, d)).toBe(false)
    expect(root()).toBeNull()
    expect(d.release).toHaveBeenCalledWith('blob:a')
    expect(toasts.items.map((t) => [t.message, t.kind])).toEqual([['Could not print a.pdf', 'error']])
  })

  it('names the backend error', async () => {
    const s = fakeSession()
    const d = deps()
    d.copy.mockRejectedValue({ code: 'NotFound', message: 'a.pdf was not found' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await printSession(s, d)).toBe(false)
    expect(d.draw).not.toHaveBeenCalled()
    expect(toasts.items.at(-1)!.message).toBe('Could not print: a.pdf was not found')
  })

  it('refuses a broken session', async () => {
    const s = fakeSession()
    s.broken = true
    const d = deps()
    expect(await printSession(s, d)).toBe(false)
    expect(d.copy).not.toHaveBeenCalled()
    expect(toasts.items.at(-1)!.kind).toBe('error')
  })

  it('ignores a second print while one is being prepared', async () => {
    const s = fakeSession()
    const d = deps()
    let finish!: () => void
    d.draw.mockImplementation(() => new Promise<PrintPage[]>((r) => (finish = () => r([A4]))))
    const first = printSession(s, d)
    await vi.waitFor(() => expect(d.draw).toHaveBeenCalled())
    expect(await printSession(s, d)).toBe(false)
    finish()
    expect(await first).toBe(true)
    expect(d.print).toHaveBeenCalledOnce()
  })
})

describe('the default copy', () => {
  it('sends the changes a save would write, and the page plan', async () => {
    const s = fakeSession()
    s.history.execute(addAnnotations([ink('a')]))
    s.plan = [{ source: 0, rotation: 90 }] as unknown as PageSpec[]
    h.printCopy.mockResolvedValue(new ArrayBuffer(4))
    await defaultPrintDeps.copy(s)
    const [path, upserts, deletes, plan, orders] = h.printCopy.mock.calls[0]
    expect(path).toBe('C:\\docs\\a.pdf')
    expect(upserts.map((a: InkAnnotation) => [a.id, a.author])).toEqual([['a', 'JuliePDF']])
    expect(deletes).toEqual([])
    expect(plan).toBe(s.plan)
    expect(orders).toEqual([])
  })
})

describe('registerPrintCommands', () => {
  it('binds Ctrl+P to printing the active document, disabled without one', async () => {
    const commands = new CommandRegistry()
    const keybindings = new KeybindingRegistry(commands)
    let active: DocumentSession | null = null
    const d = deps()
    const dispose = registerPrintCommands(() => active, commands, keybindings, d)
    expect(commands.canExecute('file.print')).toBe(false)
    expect(keybindings.chordsOf('file.print')).toEqual(['Ctrl+P'])
    active = fakeSession()
    expect(keybindings.handle(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true }))).toBe(true)
    await vi.waitFor(() => expect(d.print).toHaveBeenCalledOnce())
    dispose()
    expect(commands.has('file.print')).toBe(false)
  })
})

// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/svelte'
import { describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import ContextMenu, { HOVER_DELAY, menuGroup, menuPosition, submenuPosition, type MenuItem } from '../../src/ui/ContextMenu.svelte'

function mount(items: MenuItem[]) {
  const onclose = vi.fn()
  const r = render(ContextMenu, { props: { x: 10, y: 10, items, onclose } })
  const buttons = [...r.container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  return { ...r, onclose, buttons, menu: r.container.querySelector<HTMLElement>('[role="menu"]')! }
}

describe('ContextMenu shortcut hints', () => {
  it("shows a row's shortcut at its end, also in a submenu; none without one", () => {
    const { buttons } = mount([
      { label: 'Copy', shortcut: 'edit.copy', run: vi.fn() },
      { label: 'Rotate', run: vi.fn() },
      { label: 'Nothing bound', shortcut: 'no.such.command', run: vi.fn() },
    ])
    expect(buttons[0].querySelector('kbd')?.textContent).toBe('Ctrl+C')
    expect(buttons[1].querySelector('kbd')).toBeNull()
    expect(buttons[2].querySelector('kbd')).toBeNull()
  })

  it('shows hints in a submenu too', async () => {
    const { buttons, container } = mount([
      { label: 'Group', items: [{ label: 'Cut', shortcut: 'edit.cut', run: vi.fn() }, { label: 'Other', run: vi.fn() }] },
    ])
    await fireEvent.click(buttons[0])
    await tick()
    const sub = container.querySelectorAll('[role="menu"]')[1]
    expect(sub.querySelector('kbd')?.textContent).toBe('Ctrl+X')
  })
})

describe('ContextMenu disabled items', () => {
  it('renders a disabled item that cannot be chosen', async () => {
    const run = vi.fn()
    const { buttons, onclose } = mount([{ label: 'A', run: vi.fn() }, { label: 'B', disabled: true, run }])
    expect(buttons[1].disabled).toBe(true)
    await fireEvent.click(buttons[1])
    expect(run).not.toHaveBeenCalled()
    expect(onclose).not.toHaveBeenCalled()
  })

  it('arrow keys skip disabled items', async () => {
    const { buttons, menu } = mount([
      { label: 'A', run: vi.fn() },
      { label: 'B', disabled: true, run: vi.fn() },
      { label: 'C', run: vi.fn() },
    ])
    buttons[0].focus()
    await fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(buttons[2])
    await fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(buttons[0])
    await fireEvent.keyDown(menu, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(buttons[2])
  })

  it('focuses the first enabled item on open', () => {
    const { buttons } = mount([{ label: 'A', disabled: true, run: vi.fn() }, { label: 'B', run: vi.fn() }])
    expect(document.activeElement).toBe(buttons[1])
  })
})

describe('ContextMenu placement', () => {
  it('is placed at the pointer and only then marked shown (no flash at the top-left)', () => {
    const r = render(ContextMenu, { props: { x: 120, y: 80, items: [{ label: 'A', run: vi.fn() }], onclose: vi.fn() } })
    const menu = r.container.querySelector<HTMLElement>('[role="menu"]')!
    expect(menu.style.left).toBe('120px')
    expect(menu.style.top).toBe('80px')
    expect(menu.hasAttribute('data-placed')).toBe(true)
  })

  it('menuPosition keeps the menu inside the window, opening leftwards / upwards at the right / bottom edge', () => {
    // Room on the right and below: at the pointer.
    expect(menuPosition(100, 100, 200, 150, 1000, 800)).toEqual({ left: 100, top: 100 })
    // Too close to the right edge: to the left of the pointer.
    expect(menuPosition(900, 100, 200, 150, 1000, 800)).toEqual({ left: 700, top: 100 })
    // Too close to the bottom (e.g. a toolbar at the bottom): above the pointer.
    expect(menuPosition(100, 750, 200, 150, 1000, 800)).toEqual({ left: 100, top: 600 })
    // Pointer inside the bottom margin: still fully inside the window.
    expect(menuPosition(100, 798, 200, 150, 1000, 800)).toEqual({ left: 100, top: 642 })
    // Never past the top-left margin.
    expect(menuPosition(2, 2, 200, 150, 150, 100)).toEqual({ left: 8, top: 8 })
  })
})

describe('menuGroup', () => {
  const a: MenuItem = { label: 'A', run: vi.fn() }
  const b: MenuItem = { label: 'B', run: vi.fn() }

  it('is one row holding the items, disabled only when all of them are', () => {
    expect(menuGroup('G', undefined, [a, b], { separatorBefore: true })).toEqual([
      { label: 'G', icon: undefined, items: [a, b], disabled: false, separatorBefore: true },
    ])
    expect(menuGroup('G', undefined, [{ ...a, disabled: true }, b])[0].disabled).toBe(false)
    expect(menuGroup('G', undefined, [{ ...a, disabled: true }, { ...b, disabled: true }])[0].disabled).toBe(true)
  })

  it('shows a single item as itself, taking the group\'s divider, and nothing without items', () => {
    expect(menuGroup('G', undefined, [a], { separatorBefore: true })).toEqual([{ ...a, separatorBefore: true }])
    expect(menuGroup('G', undefined, [])).toEqual([])
  })
})

describe('submenuPosition', () => {
  const row = { left: 100, right: 300, top: 200 }

  it('opens right of its row with the first item level with it', () => {
    expect(submenuPosition(row, 150, 100, 1000, 800)).toEqual({ left: 304, top: 196 })
  })

  it('opens left of its row at the right edge, and moves up to stay inside the window', () => {
    expect(submenuPosition(row, 150, 100, 400, 800)).toEqual({ left: 8, top: 196 })
    expect(submenuPosition({ left: 500, right: 700, top: 200 }, 150, 100, 800, 800)).toEqual({ left: 346, top: 196 })
    expect(submenuPosition(row, 150, 300, 1000, 400)).toEqual({ left: 304, top: 92 })
  })
})

describe('ContextMenu submenus', () => {
  function mountGroup(extra: Partial<MenuItem> = {}) {
    const run = vi.fn()
    const other = vi.fn()
    const items: MenuItem[] = [
      { label: 'Plain', run: other },
      {
        label: 'Arrange',
        items: [
          { label: 'Front', run },
          { label: 'Back', disabled: true, run: vi.fn() },
          { label: 'Forward', run: vi.fn() },
        ],
        ...extra,
      } as MenuItem,
    ]
    const r = mount(items)
    const sub = () => r.container.querySelectorAll<HTMLElement>('[role="menu"]')[1] ?? null
    const subButtons = () => [...(sub()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
    return { ...r, run, other, sub, subButtons, row: r.buttons[1] }
  }

  it('shows a group as a row with a chevron that opens its items beside it', async () => {
    const { row, sub, subButtons } = mountGroup()
    expect(row.getAttribute('aria-haspopup')).toBe('menu')
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(sub()).toBeNull()
    await fireEvent.click(row, { detail: 1 })
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(subButtons().map((b) => b.textContent!.trim())).toEqual(['Front', 'Back', 'Forward'])
    expect(sub()!.hasAttribute('data-placed')).toBe(true)
  })

  it('choosing an item of the submenu runs it and closes the menu', async () => {
    const { row, subButtons, run, onclose } = mountGroup()
    await fireEvent.click(row, { detail: 1 })
    await fireEvent.click(subButtons()[0])
    expect(onclose).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledOnce()
  })

  it('ArrowRight opens the submenu on its first enabled item; arrows move inside it; ArrowLeft goes back', async () => {
    const { row, menu, subButtons, sub } = mountGroup()
    row.focus()
    await fireEvent.keyDown(row, { key: 'ArrowRight' })
    await tick()
    expect(document.activeElement).toBe(subButtons()[0])
    await fireEvent.keyDown(subButtons()[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(subButtons()[2])
    await fireEvent.keyDown(menu, { key: 'ArrowLeft' })
    expect(sub()).toBeNull()
    expect(document.activeElement).toBe(row)
  })

  it('Enter on the row (a click without pointer position) opens it with the focus inside', async () => {
    const { row, subButtons } = mountGroup()
    row.focus()
    await fireEvent.click(row, { detail: 0 })
    await tick()
    expect(document.activeElement).toBe(subButtons()[0])
  })

  it('Escape closes only the submenu, then the menu', async () => {
    const { row, sub, onclose } = mountGroup()
    await fireEvent.click(row, { detail: 1 })
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(sub()).toBeNull()
    expect(onclose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(row)
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(onclose).toHaveBeenCalledOnce()
  })

  it('a press inside the submenu is not outside', async () => {
    const { row, sub, onclose } = mountGroup()
    await fireEvent.click(row, { detail: 1 })
    await fireEvent.pointerDown(sub()!)
    expect(onclose).not.toHaveBeenCalled()
  })

  it('opens on hover after a moment, and closes when the pointer rests on another row', async () => {
    vi.useFakeTimers()
    try {
      const { row, buttons, sub } = mountGroup()
      await fireEvent.pointerEnter(row)
      expect(sub()).toBeNull()
      vi.advanceTimersByTime(HOVER_DELAY)
      await tick()
      expect(sub()).not.toBeNull()
      // Passing over another row on the way into the submenu keeps it open.
      await fireEvent.pointerEnter(buttons[0])
      await fireEvent.pointerEnter(sub()!)
      vi.advanceTimersByTime(HOVER_DELAY)
      await tick()
      expect(sub()).not.toBeNull()
      await fireEvent.pointerEnter(buttons[0])
      vi.advanceTimersByTime(HOVER_DELAY)
      await tick()
      expect(sub()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a disabled group does not open', async () => {
    const { row, sub } = mountGroup({ disabled: true })
    expect(row.disabled).toBe(true)
    await fireEvent.click(row, { detail: 1 })
    await fireEvent.keyDown(row, { key: 'ArrowRight' })
    expect(sub()).toBeNull()
  })
})

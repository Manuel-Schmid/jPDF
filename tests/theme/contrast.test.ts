import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/theme/tokens.css', 'utf8')

/** The `--name: #rrggbb` colour tokens of the rule block starting at `selector`. */
function palette(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  expect(start).toBeGreaterThanOrEqual(0)
  const block = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]),
  )
}

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 2 contrast ratio between two `#rrggbb` colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const dark = palette(':root')
const themes = {
  dark,
  // The light block only overrides colours: anything it leaves out is the dark value.
  light: { ...dark, ...palette(":root[data-theme='light']") },
}

describe.each(Object.entries(themes))('%s palette (tokens.css)', (_, p) => {
  // Hints and secondary text in settings, menus and dialogs sit on these.
  it.each(['--bg-deep', '--bg', '--surface'])(
    'muted text is readable on %s (WCAG AA 4.5:1)',
    (bg) => {
      expect(contrast(p['--text-muted'], p[bg])).toBeGreaterThanOrEqual(4.5)
    },
  )

  it('hovering stands out from the background', () => {
    for (const bg of ['--bg-deep', '--bg', '--surface']) {
      expect(contrast(p['--surface-hover'], p[bg])).toBeGreaterThanOrEqual(1.07)
    }
  })

  it('text on accent buttons is readable', () => {
    expect(contrast(p['--on-accent'], p['--accent'])).toBeGreaterThanOrEqual(4.5)
  })

  it('muted text stays quieter than normal text', () => {
    expect(contrast(p['--text-muted'], p['--surface'])).toBeLessThan(
      contrast(p['--text'], p['--surface']),
    )
  })

  it('disabled text is dimmer than muted text, so it still reads as disabled', () => {
    expect(contrast(p['--text-disabled'], p['--surface'])).toBeLessThan(
      contrast(p['--text-muted'], p['--surface']),
    )
  })

  // Scrollable areas use these backgrounds; the track is transparent.
  it.each(['--bg-deep', '--bg', '--surface'])(
    'the scrollbar thumb is visible on %s (WCAG 1.4.11 3:1)',
    (bg) => {
      expect(contrast(p['--scrollbar-thumb'], p[bg])).toBeGreaterThanOrEqual(3)
    },
  )
})

describe.each(Object.entries(themes))('%s separators (tokens.css)', (_, p) => {
  // The lines between settings rows sit on the dialog (--surface) and on the
  // Shortcuts panels (--bg). Decorative, so no 3:1, but plainly visible.
  it.each(['--surface', '--bg'])('a separator is visible on %s (1.5:1)', (bg) => {
    expect(contrast(p['--separator'], p[bg])).toBeGreaterThanOrEqual(1.5)
  })

  it('a separator stays quieter than muted text', () => {
    expect(contrast(p['--separator'], p['--surface'])).toBeLessThan(contrast(p['--text-muted'], p['--surface']))
  })
})

describe('scrollbar (base.css)', () => {
  const base = readFileSync('src/theme/base.css', 'utf8')

  it('uses the scrollbar token, not a surface colour', () => {
    expect(base).toMatch(/scrollbar-color:\s*var\(--scrollbar-thumb\) transparent/)
    expect(base).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*var\(--scrollbar-thumb\)/)
  })
})

describe('text size', () => {
  it('no component sets text below 12px', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(svelte|css)$/.test(f))
      .map((f) => join('src', f))
    const tooSmall = files.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)]
        .filter((m) => Number(m[1]) < 12)
        .map((m) => `${f}: ${m[0]}`),
    )
    expect(tooSmall).toEqual([])
  })
})

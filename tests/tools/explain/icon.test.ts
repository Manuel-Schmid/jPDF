// @vitest-environment jsdom
import { render } from '@testing-library/svelte'
import { expect, it } from 'vitest'
import Icon from '../../../src/tools/explain/Icon.svelte'

/** The points where a path of one `M` and relative `c` curves starts and ends its curves. */
function curveEnds(d: string): [number, number][] {
  const n = [...d.matchAll(/-?(?:\d*\.\d+|\d+)/g)].map((m) => Number(m[0]))
  const points: [number, number][] = [[n[0], n[1]]]
  for (let i = 2; i < n.length; i += 6) {
    const [x, y] = points[points.length - 1]
    points.push([x + n[i + 4], y + n[i + 5]])
  }
  return points
}

it('the sparkle is centred in the frame', () => {
  const { container } = render(Icon, { props: { settings: {}, size: 20 } })
  const points = curveEnds(container.querySelector('.sparkle')!.getAttribute('d')!)
  expect(points).toHaveLength(9)
  for (const axis of [0, 1]) {
    const v = points.map((p) => p[axis])
    expect((Math.min(...v) + Math.max(...v)) / 2).toBeCloseTo(12)
  }
})

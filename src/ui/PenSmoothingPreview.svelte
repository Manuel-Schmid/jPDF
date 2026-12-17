<script lang="ts" module>
  import type { Point } from '../core/session/model'

  /** Pseudo-random numbers in [-1, 1) from a fixed seed, so the sample never changes. */
  function jitter(seed: number): () => number {
    let s = seed
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296
      return (s / 4294967296) * 2 - 1
    }
  }

  /**
   * A stroke as a pen records it, in screen px: a slanted line with a
   * digitizer's slow waves (2.5 px each way, one per 40 px), handwriting
   * loops, a zigzag and a last slanted line. Hand jitter, and positions on
   * whole pixels, as the pointer reports them.
   */
  function sample(): Point[] {
    const rnd = jitter(7)
    const out: Point[] = []
    const add = (x: number, y: number) => {
      const p: Point = [Math.round(x + 0.3 * rnd()), Math.round(y + 0.3 * rnd())]
      const last = out[out.length - 1]
      if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p)
    }
    /** A straight line from a to b, waving across its direction. */
    const wavy = (a: Point, b: Point) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      const [nx, ny] = [(a[1] - b[1]) / len, (b[0] - a[0]) / len]
      for (let d = 0; d <= len; d += 1.5) {
        const w = 2.5 * Math.sin((2 * Math.PI * d) / 40)
        add(a[0] + ((b[0] - a[0]) * d) / len + nx * w, a[1] + ((b[1] - a[1]) * d) / len + ny * w)
      }
    }
    wavy([8, 46], [92, 20])
    // Three loops, as in a cursive "e" or "l".
    for (let t = 0; t <= 6 * Math.PI; t += 0.1) add(92 + 2.6 * t - 8 * Math.sin(t), 12 + 8 * Math.cos(t))
    const zig: Point[] = [[141, 20], [152, 40], [163, 16], [174, 40], [185, 20]]
    for (let i = 1; i < zig.length; i++) {
      const [a, b] = [zig[i - 1], zig[i]]
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5)
      for (let k = 1; k <= n; k++) add(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n)
    }
    wavy([185, 20], [272, 44])
    return out
  }

  const RAW = sample()
  /** The sample's size (screen px); shown at twice that, so the difference is easy to see. */
  const WIDTH = 280
  const HEIGHT = 56
</script>

<script lang="ts">
  import { createStrokeSmoother, smoothingProfile, type PenSmoothing } from '../core/geometry/smoothing'
  import { keepCorners, simplify, smoothPath } from '../core/geometry/stroke'

  let { level }: { level: PenSmoothing } = $props()

  // As the pen tool saves a stroke drawn at 100 %: smoothed (or not), simplified, corners kept.
  const d = $derived.by(() => {
    const profile = smoothingProfile(level)
    const pts = profile ? createStrokeSmoother(RAW, 1, profile).read().points : RAW
    return smoothPath(keepCorners(simplify(pts, 0.35), 0.35).points, (p) => p)
  })
</script>

<svg
  class="pen-smoothing-preview"
  viewBox="0 0 {WIDTH} {HEIGHT}"
  role="img"
  aria-label="A sample pen line with this smoothing"
>
  <path {d} />
</svg>

<style>
  .pen-smoothing-preview {
    display: block;
    width: 100%;
    max-width: calc(2 * 280px);
    height: auto;
    margin: 0 0 16px;
    border-radius: var(--radius-sm);
    background: var(--bg-deep);
  }
  path {
    fill: none;
    stroke: var(--text-strong);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>

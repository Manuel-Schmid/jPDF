import type { RGB } from '../../core/session/model'

export interface PenSettings {
  color: RGB
  width: number
  opacity: number
  /** Holding the pen still mid-stroke straightens it (absent in older saved settings: on). */
  holdStraight: boolean
}

/** Built-in colours of the pen palette (preferences.ts); the tool options show the user's, from Settings → Colours. */
export const PEN_PRESETS: RGB[] = [
  [0, 0, 0], // #000000
  [0.98, 0.196, 0.216], // #FA3237
  [0, 0, 1], // #0000FF
  [0.024, 0.725, 0.373], // #06B95F
  [1, 0.949, 0.11], // #FFF21C
  [1, 1, 1], // #FFFFFF
]

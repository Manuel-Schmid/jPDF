import { describe, expect, it } from 'vitest'
import { updaterJson, type ReleaseAsset } from '../../scripts/updaterJson'

const API = 'https://api.github.com/repos/o/r/releases/assets'
/** The files tauri-action uploads for one release (v1.4.0's names). */
const ASSETS: ReleaseAsset[] = [
  { id: 1, name: 'JuliePDF_1.4.0_x64-setup.exe', url: `${API}/1` },
  { id: 2, name: 'JuliePDF_1.4.0_x64-setup.exe.sig', url: `${API}/2` },
  { id: 3, name: 'JuliePDF_1.4.0_universal.dmg', url: `${API}/3` },
  { id: 4, name: 'JuliePDF_1.4.0_universal.app.tar.gz', url: `${API}/4` },
  { id: 5, name: 'JuliePDF_1.4.0_universal.app.tar.gz.sig', url: `${API}/5` },
]
const SIGS = {
  'JuliePDF_1.4.0_x64-setup.exe.sig': 'd2luZG93cw==\n',
  'JuliePDF_1.4.0_universal.app.tar.gz.sig': 'bWFj',
}
const HISTORY = [{ version: '1.4.0', changes: ['Pinch zoom'] }]
const DATE = new Date('2026-11-30T15:06:29.404Z')

describe('updaterJson', () => {
  it('writes the same latest.json as tauri-action: every platform key, signature and asset URL', () => {
    const json = updaterJson('1.4.0', '• Pinch zoom\n', DATE, ASSETS, SIGS, HISTORY)
    expect(json.version).toBe('1.4.0')
    expect(json.notes).toBe('• Pinch zoom')
    expect(json.history).toEqual(HISTORY)
    expect(json.pub_date).toBe('2026-11-30T15:06:29.404Z')
    const win = { signature: 'd2luZG93cw==', url: `${API}/1` }
    const mac = { signature: 'bWFj', url: `${API}/4` }
    expect(json.platforms).toEqual({
      'windows-x86_64': win,
      'windows-x86_64-nsis': win,
      'darwin-aarch64': mac,
      'darwin-x86_64': mac,
      'darwin-universal': mac,
      'darwin-aarch64-app': mac,
      'darwin-x86_64-app': mac,
      'darwin-universal-app': mac,
    })
  })

  it('refuses a release missing a platform, a signature, or with files of another version', () => {
    const without = (name: string) => ASSETS.filter((a) => a.name !== name)
    expect(() => updaterJson('1.4.0', '', DATE, without('JuliePDF_1.4.0_x64-setup.exe'), SIGS, HISTORY)).toThrow(/x64-setup\.exe is missing/)
    expect(() => updaterJson('1.4.0', '', DATE, without('JuliePDF_1.4.0_universal.app.tar.gz'), SIGS, HISTORY)).toThrow(/universal\.app\.tar\.gz is missing/)
    expect(() => updaterJson('1.4.0', '', DATE, ASSETS, { ...SIGS, 'JuliePDF_1.4.0_universal.app.tar.gz.sig': ' \n' }, HISTORY)).toThrow(/\.sig is missing or empty/)
    const { ['JuliePDF_1.4.0_x64-setup.exe.sig']: _gone, ...macOnly } = SIGS
    expect(() => updaterJson('1.4.0', '', DATE, ASSETS, macOnly, HISTORY)).toThrow(/x64-setup\.exe\.sig/)
    // Files left over from another version don't count.
    expect(() => updaterJson('1.4.1', '', DATE, ASSETS, SIGS, HISTORY)).toThrow(/JuliePDF_1\.4\.1_x64-setup\.exe is missing/)
  })
})

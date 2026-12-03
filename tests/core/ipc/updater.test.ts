import { beforeEach, describe, expect, it, vi } from 'vitest'

const check = vi.fn()
vi.mock('@tauri-apps/plugin-updater', () => ({ check: (...args: unknown[]) => check(...args) }))
const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))

import { checkRelease, downloadProgress } from '../../../src/core/ipc/updater'
import tauriConf from '../../../src-tauri/tauri.conf.json'

beforeEach(() => {
  check.mockReset()
  invoke.mockReset()
})

describe('downloadProgress', () => {
  it('reports the received fraction of the announced size', () => {
    const report = vi.fn()
    const on = downloadProgress(report)
    on({ event: 'Started', data: { contentLength: 200 } })
    on({ event: 'Progress', data: { chunkLength: 50 } })
    on({ event: 'Progress', data: { chunkLength: 150 } })
    on({ event: 'Finished' })
    expect(report.mock.calls.map((c) => c[0])).toEqual([0, 0.25, 1, 1])
  })

  it('reports null while the size is unknown', () => {
    const report = vi.fn()
    const on = downloadProgress(report)
    on({ event: 'Started', data: {} })
    on({ event: 'Progress', data: { chunkLength: 50 } })
    on({ event: 'Finished' })
    expect(report.mock.calls.map((c) => c[0])).toEqual([null, null, 1])
  })
})

describe('checkRelease', () => {
  it('is null when there is no newer release', async () => {
    check.mockResolvedValue(null)
    expect(await checkRelease()).toBeNull()
  })

  it('maps the plugin update: version, changes since the installed one, download and install', async () => {
    const download = vi.fn(async (on: (e: unknown) => void) => {
      on({ event: 'Started', data: { contentLength: 10 } })
      on({ event: 'Finished' })
    })
    const install = vi.fn(async () => {})
    const history = [
      { version: '1.0.4', changes: ['Faster saving'] },
      { version: '1.0.3', changes: ['Tabs'] },
      { version: '1.0.2', changes: ['Lasso'] },
    ]
    check.mockResolvedValue({ version: '1.0.4', currentVersion: '1.0.2', body: '• Faster saving\n', rawJson: { history }, download, install })
    const u = (await checkRelease())!
    expect(u.version).toBe('1.0.4')
    expect(u.currentVersion).toBe('1.0.2')
    expect(u.changes).toEqual(history.slice(0, 2))
    const progress = vi.fn()
    await u.download(progress)
    expect(progress.mock.calls.map((c) => c[0])).toEqual([0, 1])
    await u.install()
    // Not restarted by the plugin, which would pass on the PDF this copy was opened with.
    expect(install).toHaveBeenCalledExactlyOnceWith({ restartAfterInstall: false })
    // macOS keeps running the old version after the install: restart into the new one.
    expect(invoke).toHaveBeenCalledWith('restart_app')
    expect(install.mock.invocationCallOrder[0]).toBeLessThan(invoke.mock.invocationCallOrder[0])
  })

  it('the Windows installer is told to start the new version (the plugin no longer does)', () => {
    expect(tauriConf.plugins.updater.windows).toEqual({ installMode: 'passive', installerArgs: ['/R'] })
  })

  it('does not restart when the install failed', async () => {
    const install = vi.fn(async () => {
      throw new Error('disk full')
    })
    check.mockResolvedValue({ version: '1.0.4', currentVersion: '1.0.3', body: '', rawJson: {}, download: vi.fn(), install })
    await expect((await checkRelease())!.install()).rejects.toThrow('disk full')
    expect(invoke).not.toHaveBeenCalled()
  })
})

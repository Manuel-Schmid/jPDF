import { describe, expect, it, vi } from 'vitest'
import { rememberView, restoreView } from '../../src/app/keepView'
import type { DocumentSession } from '../../src/core/session/session.svelte'
import { findFileEntry } from '../../src/core/settings/fileMemory'
import type { ReopenAt } from '../../src/core/settings/preferences'
import { withView, type DocumentView, type RememberedView } from '../../src/core/settings/viewMemory'

function store(reopenAt: ReopenAt = 'last', views: RememberedView[] = []) {
  const data = { preferences: { theme: 'dark', toolbarPosition: 'right', reopenAt }, views }
  return {
    data,
    rememberView: vi.fn((v: RememberedView) => (data.views = withView(data.views, v))),
    viewFor: async (path: string, fingerprint: string | undefined, exists: (p: string) => Promise<boolean>) =>
      (await findFileEntry(data.views, path, fingerprint, exists))?.entry,
  } as never as Parameters<typeof rememberView>[0] & { data: typeof data; rememberView: ReturnType<typeof vi.fn> }
}

function session(path: string, view: DocumentView | null = null, fingerprint?: string) {
  return { path, initialView: null, currentView: () => view, doc: { fingerprint } } as unknown as DocumentSession
}

const shown: DocumentView = { page: 4, offset: 0.5, scale: 1.75 }
/** No file exists anywhere. */
const gone = async () => false

describe('rememberView / restoreView', () => {
  it('records the view of a closing document under its path, with its fingerprint', () => {
    const st = store()
    rememberView(st, session('C:\\a.pdf', shown, 'f1'))
    expect(st.data.views).toEqual([{ path: 'C:\\a.pdf', fingerprint: 'f1', ...shown }])
  })

  it('records nothing for a tab never shown, or when files reopen at the first page', () => {
    const st = store()
    rememberView(st, session('C:\\a.pdf', null))
    const off = store('start')
    rememberView(off, session('C:\\a.pdf', shown))
    expect(st.rememberView).not.toHaveBeenCalled()
    expect(off.rememberView).not.toHaveBeenCalled()
  })

  it('hands a remembered view to the reopened document (paths compare case-insensitively)', async () => {
    const s = session('c:\\A.PDF')
    await restoreView(store('last', [{ path: 'C:\\a.pdf', ...shown }]), s, gone)
    expect(s.initialView).toEqual(shown)
  })

  it('hands the view of a moved file to it, found by its fingerprint', async () => {
    const s = session('D:\\moved\\a.pdf', null, 'f1')
    await restoreView(store('last', [{ path: 'C:\\a.pdf', fingerprint: 'f1', ...shown }]), s, gone)
    expect(s.initialView).toEqual(shown)
  })

  it('leaves a document without a remembered view, or with reopening at the first page, at its default', async () => {
    const unknown = session('C:\\b.pdf')
    await restoreView(store('last', [{ path: 'C:\\a.pdf', ...shown }]), unknown, gone)
    const off = session('C:\\a.pdf')
    await restoreView(store('start', [{ path: 'C:\\a.pdf', ...shown }]), off, gone)
    expect(unknown.initialView).toBeNull()
    expect(off.initialView).toBeNull()
  })
})

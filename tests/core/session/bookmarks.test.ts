import { describe, expect, it } from 'vitest'
import {
  bookmarkedPages, bookmarkSlots, hasAnyBookmark, setBookmarks, type BookmarkHost,
} from '../../../src/core/session/bookmarks'
import { History } from '../../../src/core/session/history.svelte'
import { AnnotationStore } from '../../../src/core/session/store.svelte'

describe('bookmarks', () => {
  it('bookmarkSlots takes one flag per page; missing or odd entries are off', () => {
    expect(bookmarkSlots([true, false], 4)).toEqual([true, false, false, false])
    expect(bookmarkSlots([true, null, undefined, true, true], 3)).toEqual([true, false, false])
  })

  it('hasAnyBookmark and bookmarkedPages', () => {
    expect(hasAnyBookmark([false, false])).toBe(false)
    expect(hasAnyBookmark([false, true])).toBe(true)
    expect(bookmarkedPages([true, false, true])).toEqual([0, 2])
  })

  it('setBookmarks is one undo step that puts back the exact previous list', () => {
    const host: BookmarkHost = { bookmarks: [false, true, false] }
    const before = host.bookmarks
    const history = new History(new AnnotationStore())
    history.execute(setBookmarks(host, new Map([[0, true], [1, false], [9, true]]), 'Bookmark page'))
    expect(host.bookmarks).toEqual([true, false, false])
    expect(history.isDirty).toBe(true)
    history.undo()
    expect(host.bookmarks).toBe(before)
    history.redo()
    expect(host.bookmarks).toEqual([true, false, false])
  })
})

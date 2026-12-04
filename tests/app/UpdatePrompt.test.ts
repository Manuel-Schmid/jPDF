// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/svelte'
import { tick } from 'svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'
import UpdatePrompt, { askToUpdate, showUpdateProgress } from '../../src/app/UpdatePrompt.svelte'
import type { VersionChanges } from '../../src/app/releaseChanges'

const update = (version: string, changes: VersionChanges[] = []) => ({ version, currentVersion: '1.0.3', changes })
/** The listed changes as text, each with its version tag, if any. */
const rows = () => screen.getAllByRole('listitem').map((li) => li.textContent?.replace(/\s+/g, ' ').trim())

afterEach(() => showUpdateProgress(undefined))

describe('UpdatePrompt', () => {
  it('offers the version with its changes and resolves with the clicked choice', async () => {
    render(UpdatePrompt)
    for (const [label, choice] of [['Update now', 'update'], ['Later', 'later']]) {
      const answer = askToUpdate(update('1.0.4', [{ version: '1.0.4', changes: ['Faster saving'] }]))
      await tick()
      expect(screen.getByText('1.0.3 → 1.0.4')).toBeTruthy()
      // One version: the heading already names it.
      expect(rows()).toEqual(['Faster saving'])
      await fireEvent.click(screen.getByRole('button', { name: label }))
      expect(await answer).toBe(choice)
      await tick()
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  })

  it('tags each change with its version when versions were skipped', async () => {
    render(UpdatePrompt)
    void askToUpdate(
      update('1.0.5', [
        { version: '1.0.5', changes: ['Tabs', 'Print'] },
        { version: '1.0.4', changes: ['Faster saving'] },
      ]),
    )
    await tick()
    expect(rows()).toEqual(['1.0.5 Tabs', '1.0.5 Print', '1.0.4 Faster saving'])
  })

  it('tags the changes when they all come from a skipped version', async () => {
    render(UpdatePrompt)
    void askToUpdate(update('1.0.5', [{ version: '1.0.4', changes: ['Faster saving'] }]))
    await tick()
    expect(rows()).toEqual(['1.0.4 Faster saving'])
  })

  it('starts on Update now, with the list of changes reachable by Tab to scroll it', async () => {
    render(UpdatePrompt)
    void askToUpdate(update('1.0.4', [{ version: '1.0.4', changes: ['Faster saving'] }]))
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Update now' })))
    expect(screen.getByRole('region', { name: "What's new" }).tabIndex).toBe(0)
  })

  it('Escape answers Later', async () => {
    render(UpdatePrompt)
    const answer = askToUpdate(update('1.0.4'))
    await tick()
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(await answer).toBe('later')
  })

  it('a newer prompt answers the open one with Later', async () => {
    render(UpdatePrompt)
    const first = askToUpdate(update('1.0.4'))
    const second = askToUpdate(update('1.0.5'))
    expect(await first).toBe('later')
    await tick()
    expect(screen.getByText('1.0.3 → 1.0.5')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(await second).toBe('later')
  })

  it('shows the download progress until hidden; Escape does not close it', async () => {
    render(UpdatePrompt)
    showUpdateProgress(null)
    await tick()
    expect(screen.getByText('Downloading the update…')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull()
    showUpdateProgress(0.42)
    await tick()
    expect(screen.getByText('Downloading the update… 42 %')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42')
    await fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('progressbar')).toBeTruthy()
    showUpdateProgress(undefined)
    await tick()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

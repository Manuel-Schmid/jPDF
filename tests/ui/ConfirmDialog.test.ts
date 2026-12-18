// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte'
import { tick } from 'svelte'
import { describe, expect, it } from 'vitest'
import ConfirmDialog, { confirmAction } from '../../src/ui/ConfirmDialog.svelte'

describe('confirmAction', () => {
  it('closes with false when its signal aborts (the question no longer applies)', async () => {
    render(ConfirmDialog)
    const question = new AbortController()
    const answer = confirmAction('Still saving. Keep waiting?', 'Keep waiting', question.signal)
    await tick()
    expect(screen.getByText('Still saving. Keep waiting?')).toBeTruthy()
    question.abort()
    expect(await answer).toBe(false)
    await tick()
    expect(screen.queryByText('Still saving. Keep waiting?')).toBeNull()
    expect(await confirmAction('Again?', 'Yes', question.signal)).toBe(false)
  })
})

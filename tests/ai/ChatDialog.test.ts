// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte'
import { afterEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ revealFile: vi.fn(async (_p: string) => {}) }))
vi.mock('../../src/core/ipc/api', async (orig) => ({ ...(await orig<typeof import('../../src/core/ipc/api')>()), ...api }))
const clipboard = vi.hoisted(() => ({ writeClipboardText: vi.fn(async (_t: string) => {}) }))
vi.mock('../../src/core/ipc/clipboard', () => clipboard)

import ChatDialog from '../../src/ai/ChatDialog.svelte'
import { chatDialog, type ChatAsk } from '../../src/ai/chatRequest.svelte'

const ask = (more: Partial<ChatAsk> = {}): ChatAsk => ({
  prompt: 'PROMPT',
  attach: true,
  fileName: 'Lecture 3.pdf',
  filePath: 'C:\docs\Lecture 3.pdf',
  pages: [1, 2, 3],
  part: 1,
  parts: 1,
  continued: false,
  copied: true,
  canSwitch: true,
  ...more,
})

afterEach(() => {
  chatDialog.pending?.resolve({ kind: 'cancel' })
  cleanup()
  api.revealFile.mockClear()
  clipboard.writeClipboardText.mockClear()
})

describe('ChatDialog', () => {
  it('counts the recognised pages as the answer is pasted, and Add hands it over', async () => {
    const reply = chatDialog.open(ask())
    render(ChatDialog)
    const add = screen.getByRole('button', { name: 'Add' })
    expect(add).toHaveProperty('disabled', true)
    const box = screen.getByLabelText("The chat's answer")
    const text = '{"page": 1, "text": "a"}\n{"page": 2, "text": "b"} {"page": 9, "text": "not asked"}'
    await fireEvent.input(box, { target: { value: text } })
    expect(screen.getByRole('status').textContent).toContain('2 of 3 pages recognised')
    await fireEvent.click(add)
    expect(await reply).toEqual({ kind: 'answer', text })
  })

  it("asks for the code block's Copy button, and recognises a pasted code block with escaped quotes", async () => {
    const reply = chatDialog.open(ask())
    render(ChatDialog)
    expect(screen.getByText(/Copy button of its code block/)).toBeTruthy()
    const text = [
      '```json',
      '{"page": 1, "text": "Use @JoinColumn(name = \\"post_id\\") on the owning side."}',
      '{"page": 2, "text": "Holes are \\"programming with holes\\"."}',
      '{"page": 3, "text": "Line one\\nline two."}',
      '```',
    ].join('\n')
    await fireEvent.input(screen.getByLabelText("The chat's answer"), { target: { value: text } })
    expect(screen.getByRole('status').textContent).toContain('3 of 3 pages recognised')
    await fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await reply).toEqual({ kind: 'answer', text })
  })

  it('shows the file to attach in its folder, and copies the prompt again', async () => {
    void chatDialog.open(ask())
    render(ChatDialog)
    expect(screen.getByText('Lecture 3.pdf')).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: /^Show in/ }))
    expect(api.revealFile).toHaveBeenCalledWith('C:\docs\Lecture 3.pdf')
    await fireEvent.click(screen.getByRole('button', { name: 'Copy prompt again' }))
    expect(clipboard.writeClipboardText).toHaveBeenCalledWith('PROMPT')
  })

  it('a later part continues in the same chat: no attaching, no switch', () => {
    void chatDialog.open(ask({ part: 2, parts: 3, pages: [41, 42], continued: true, canSwitch: false }))
    render(ChatDialog)
    expect(screen.getByText(/Part 2 of 3 · pages 41–42/)).toBeTruthy()
    expect(screen.getByText(/Continue in the same chat/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Show in/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Paste the page text instead/ })).toBeNull()
  })

  it('offers pasting the text instead, and Cancel', async () => {
    const switched = chatDialog.open(ask())
    render(ChatDialog)
    await fireEvent.click(screen.getByRole('button', { name: /Paste the page text instead/ }))
    expect(await switched).toEqual({ kind: 'switch' })
    const cancelled = chatDialog.open(ask({ attach: false }))
    await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await cancelled).toEqual({ kind: 'cancel' })
  })
})

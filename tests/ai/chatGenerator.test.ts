import { describe, expect, it, vi } from 'vitest'
import { CHAT_LIMITS, CHAT_TEXT_LIMITS, chatGenerator, chatLimits, type ChatOptions } from '../../src/ai/chatGenerator'
import type { ChatAsk, ChatReply } from '../../src/ai/chatRequest.svelte'
import { chatDialog } from '../../src/ai/chatRequest.svelte'
import type { GenerationRequest } from '../../src/ai/generator'
import { CHAT_REMINDER, SYSTEM_PROMPT } from '../../src/ai/prompt'

const request = (more: Partial<GenerationRequest> = {}): GenerationRequest => ({
  system: SYSTEM_PROMPT,
  user: 'Explain pages 1–2.',
  images: [],
  pages: [1, 2],
  ...more,
})

function setup(replies: ChatReply[], more: Partial<ChatOptions> = {}) {
  const asks: ChatAsk[] = []
  const copy = vi.fn(async (_t: string) => {})
  const gen = chatGenerator({
    attach: true,
    filePath: 'C:\\docs\\Lecture 3.pdf',
    fileName: 'Lecture 3.pdf',
    name: '',
    copy,
    ask: async (a) => {
      asks.push(a)
      return replies.shift() ?? { kind: 'cancel' }
    },
    ...more,
  })
  return { gen, asks, copy }
}

describe('chatGenerator', () => {
  it('copies the instructions and the request as one text, then feeds the pasted answer line by line', async () => {
    const { gen, asks, copy } = setup([{ kind: 'answer', text: '{"page": 1, "text": "a"}\r\n{"page": 2, "text": "b"}' }])
    const lines: string[] = []
    const outcome = await gen.generate(request(), (l) => lines.push(l), new AbortController().signal)
    expect(outcome).toBe('done')
    expect(lines).toEqual(['{"page": 1, "text": "a"}', '{"page": 2, "text": "b"}'])
    const prompt = copy.mock.calls[0]![0]
    expect(prompt).toContain('The document is attached as a PDF file')
    expect(prompt.endsWith('Explain pages 1–2.')).toBe(true)
    expect(asks[0]).toMatchObject({ prompt, attach: true, fileName: 'Lecture 3.pdf', pages: [1, 2], part: 1, parts: 1, continued: false, copied: true, canSwitch: true })
  })

  it('later parts continue in the same chat with only the request, and offer no switch', async () => {
    const answer: ChatReply = { kind: 'answer', text: '' }
    const { gen, asks, copy } = setup([answer, answer])
    const signal = new AbortController().signal
    await gen.generate(request({ part: { index: 1, count: 2 } }), () => {}, signal)
    await gen.generate(request({ user: 'Explain pages 3–4.', pages: [3, 4], part: { index: 2, count: 2 } }), () => {}, signal)
    expect(copy.mock.calls[1]![0]).toBe(`Explain pages 3–4.\n\n${CHAT_REMINDER}`)
    expect(asks[1]).toMatchObject({ part: 2, parts: 2, continued: true, canSwitch: false })
  })

  it('Cancel ends as cancelled; the switch is remembered', async () => {
    const cancelled = setup([{ kind: 'cancel' }])
    expect(await cancelled.gen.generate(request(), () => {}, new AbortController().signal)).toBe('cancelled')
    expect(cancelled.gen.switched).toBe(false)
    const switched = setup([{ kind: 'switch' }])
    expect(await switched.gen.generate(request(), () => {}, new AbortController().signal)).toBe('cancelled')
    expect(switched.gen.switched).toBe(true)
  })

  it('still asks when the clipboard cannot be written, saying the prompt is not copied', async () => {
    const { gen, asks } = setup([{ kind: 'cancel' }], { copy: async () => Promise.reject(new Error('busy')) })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await gen.generate(request(), () => {}, new AbortController().signal)
    expect(asks[0]!.copied).toBe(false)
  })

  it('with the PDF attached it reads the file itself and names pages by position; without, it is a text generator', () => {
    const { gen } = setup([])
    expect(gen.readsFile).toBe(true)
    expect(gen.pictures).toBe(false)
    const user = gen.userPrompt!({ explain: [{ page: 3, text: 'Slide text' }], context: null, total: 9, pictures: [], note: 'claude' })
    expect(user).toContain('page 3 of the attached PDF file "Lecture 3.pdf"')
    expect(user).not.toContain('Slide text')
    const text = setup([], { attach: false }).gen
    expect(text.readsFile).toBe(false)
    expect(text.userPrompt).toBeUndefined()
  })

  it('records the chat name, or "chat"', () => {
    expect(setup([]).gen.model).toBe('chat')
    expect(setup([], { name: ' Gemini ' }).gen.model).toBe('Gemini')
  })

  it('an aborted run asks nothing', async () => {
    const { gen, asks } = setup([])
    const c = new AbortController()
    c.abort()
    expect(await gen.generate(request(), () => {}, c.signal)).toBe('cancelled')
    expect(asks).toHaveLength(0)
  })

  it('goes in smaller parts than the CLIs', () => {
    expect(chatLimits(true)).toBe(CHAT_LIMITS)
    expect(chatLimits(false)).toBe(CHAT_TEXT_LIMITS)
    expect(CHAT_LIMITS.maxPages).toBe(40)
    expect(CHAT_TEXT_LIMITS.maxPages).toBe(30)
  })
})

describe('chatDialog', () => {
  const ask = { prompt: 'p', pages: [1] } as unknown as ChatAsk

  it('holds one request until answered', async () => {
    const reply = chatDialog.open(ask)
    expect(chatDialog.pending?.ask).toBe(ask)
    chatDialog.pending!.resolve({ kind: 'answer', text: 'x' })
    expect(await reply).toEqual({ kind: 'answer', text: 'x' })
    expect(chatDialog.pending).toBeNull()
  })

  it('closes as cancelled when the run is cancelled, or a newer request comes', async () => {
    const c = new AbortController()
    const first = chatDialog.open(ask, c.signal)
    c.abort()
    expect(await first).toEqual({ kind: 'cancel' })
    expect(chatDialog.pending).toBeNull()
    const older = chatDialog.open(ask)
    const newer = chatDialog.open(ask)
    expect(await older).toEqual({ kind: 'cancel' })
    chatDialog.pending!.resolve({ kind: 'cancel' })
    await newer
  })
})

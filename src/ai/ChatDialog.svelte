<script lang="ts">
  import { revealFile } from '../core/ipc/api'
  import { writeClipboardText } from '../core/ipc/clipboard'
  import { isMac } from '../core/platform'
  import { toasts } from '../ui/toasts.svelte'
  import Modal from '../ui/Modal.svelte'
  import { chatDialog } from './chatRequest.svelte'
  import { parseAnswerLines } from './parse'
  import { pageRanges } from './prompt'

  // The AI chat dialog (copy & paste, see chatGenerator.ts): says what to do
  // in the chat, helps attach the PDF, and takes the pasted answer, counting
  // the pages it recognises as it is pasted. Loaded only while a request is open.

  const pending = $derived(chatDialog.pending)
  const ask = $derived(pending?.ask)

  let answer = $state('')
  let copied = $state(false)
  // A new request (the next part) starts with an empty answer.
  $effect(() => {
    answer = ''
    copied = pending?.ask.copied ?? false
  })

  /** The asked pages the pasted answer explains. */
  const recognised = $derived.by(() => {
    if (!ask) return 0
    const wanted = new Set(ask.pages)
    const found = new Set<number>()
    for (const line of answer.split(/\r?\n/)) {
      for (const p of parseAnswerLines(line)) if (wanted.has(p.page)) found.add(p.page)
    }
    return found.size
  })

  const which = $derived(ask ? (ask.pages.length === 1 ? `page ${ask.pages[0]}` : `pages ${pageRanges(ask.pages)}`) : '')
  const folder = isMac ? 'Finder' : 'Explorer'

  async function copyAgain() {
    if (!ask) return
    try {
      await writeClipboardText(ask.prompt)
      copied = true
    } catch (e) {
      console.error('Could not copy the prompt', e)
      toasts.show('Could not copy the prompt', 'error')
    }
  }

  function reveal() {
    if (!ask) return
    revealFile(ask.filePath).catch((e) => {
      console.error('Could not show the file', e)
      toasts.show(`Could not show the file in ${folder}`, 'error')
    })
  }

  const reply = (r: Parameters<NonNullable<typeof pending>['resolve']>[0]) => pending?.resolve(r)
</script>

{#if pending && ask}
  <Modal label="Explanations from your AI chat" onclose={() => reply({ kind: 'cancel' })} maxWidth={560}>
    <div class="dialog">
      <h2>
        Explanations from your AI chat
        <span class="part">{ask.parts > 1 ? `Part ${ask.part} of ${ask.parts} · ${which}` : which}</span>
      </h2>

      <ol>
        {#if ask.continued}
          <li>Continue in the same chat{ask.attach ? ' (it has the PDF already)' : ''}.</li>
        {:else}
          <li>Open your AI chat (Gemini, ChatGPT, Claude, Copilot …).</li>
          {#if ask.attach}
            <li>
              Attach this PDF{ask.part > 1 ? '' : ' (unless the chat has it already)'}:
              <span class="file" title={ask.filePath}>{ask.fileName}</span>
              <button type="button" class="link" onclick={reveal}>Show in {folder}</button>
            </li>
          {/if}
        {/if}
        <li>
          Paste the prompt and send it. {copied ? 'It is on the clipboard.' : ''}
          <button type="button" class="link" onclick={copyAgain}>Copy prompt again</button>
        </li>
        <li>Copy the chat's answer with the Copy button of its code block, and paste it here:</li>
      </ol>

      <textarea
        bind:value={answer}
        spellcheck="false"
        placeholder={'{"page": 1, "text": "…"}'}
        aria-label="The chat's answer"
      ></textarea>
      <p class="count" class:none={answer.trim() !== '' && recognised === 0} role="status">
        {#if answer.trim() === ''}
          Waiting for the answer…
        {:else}
          {recognised} of {ask.pages.length} {ask.pages.length === 1 ? 'page' : 'pages'} recognised
        {/if}
      </p>

      {#if ask.canSwitch}
        <button type="button" class="link switch" onclick={() => reply({ kind: 'switch' })}>
          {ask.attach ? "Can't attach the PDF? Paste the page text instead" : 'Attach the PDF instead (the chat then sees the pictures too)'}
        </button>
      {/if}

      <div class="buttons">
        <button type="button" class="primary" disabled={recognised === 0} onclick={() => reply({ kind: 'answer', text: answer })}>
          Add
        </button>
        <button type="button" onclick={() => reply({ kind: 'cancel' })}>Cancel</button>
      </div>
    </div>
  </Modal>
{/if}

<style>
  .dialog {
    display: grid;
    gap: 12px;
    width: min(520px, 100%);
    color: var(--text-strong);
    line-height: 1.45;
  }
  h2 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    margin: 0;
    font-size: 1.05em;
    font-weight: 600;
  }
  .part {
    color: var(--text-muted);
    font-size: var(--font-size-dialog-hint);
    font-weight: normal;
    font-variant-numeric: tabular-nums;
  }
  ol {
    display: grid;
    gap: 6px;
    margin: 0;
    padding-left: 20px;
  }
  .file {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-text);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .switch {
    justify-self: start;
    font-size: var(--font-size-dialog-hint);
  }
  textarea {
    box-sizing: border-box;
    width: 100%;
    height: 160px;
    padding: 8px 10px;
    resize: vertical;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-strong);
    font: 12px/1.4 ui-monospace, Consolas, monospace;
  }
  textarea:focus {
    outline: none;
    border-color: var(--accent);
  }
  .count {
    margin: -4px 0 0;
    color: var(--text-muted);
    font-size: var(--font-size-dialog-hint);
    font-variant-numeric: tabular-nums;
  }
  .count.none {
    color: var(--danger);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .buttons button {
    min-width: 88px;
    height: 32px;
    padding: 0 14px;
    font: inherit;
    color: var(--text-strong);
    background: var(--surface-hover);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .buttons button:hover:not(:disabled) {
    border-color: var(--text-muted);
  }
  .buttons button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .buttons .primary {
    color: var(--on-accent);
    background: var(--accent);
    border-color: var(--accent);
  }
  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
</style>

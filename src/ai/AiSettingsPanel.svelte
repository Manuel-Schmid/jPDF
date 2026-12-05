<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { isMac } from '../core/platform'
  import type { Preferences } from '../core/settings/preferences'
  import type { SettingsStore } from '../core/settings/settings.svelte'
  import Segmented from '../ui/Segmented.svelte'
  import { open as openDialog } from '@tauri-apps/plugin-dialog'
  import { forgetCli, lookupInfo, lookupModels, rememberTokenCheck, tokenCheckOf } from './cliCache'
  import { isAuthError, TERMINAL, TOKEN_REJECTED } from './cliSetup'
  import CliSetupGuide from './CliSetupGuide.svelte'
  import { setAiEnabled } from '../toolbar/aiTools'
  import TokenInput from './TokenInput.svelte'
  import { cliConfigOf } from './config'
  import type { CliInfo, CliKind, CliModel } from './cliIpc'
  import { FALLBACK, effortsFor, groupModels, optionText, picturesFor, withStored } from './modelOptions'
  import { parseAnswerLine } from './parse'
  import { SYSTEM_PROMPT, userPrompt } from './prompt'

  // Settings → AI (Beta): off by default. Turning it on shows which CLI runs
  // the explanations, whether it was found, its models and what is sent where.
  // The model list is the CLI's own, so new models appear without an update.
  // "Any AI chat" needs none of that: the user copies and pastes (see chatGenerator.ts).
  let { store }: { store: SettingsStore } = $props()

  const prefs = $derived(store.data.preferences)
  const chat = $derived(prefs.aiCli === 'chat')
  const cli = $derived<CliKind>(prefs.aiCli === 'codex' ? 'codex' : 'claude')
  const name = $derived(cli === 'codex' ? 'Codex' : 'Claude Code')
  /** The executable's file name: no extension on macOS. */
  const exe = $derived(`${cli === 'codex' ? 'codex' : 'claude'}${isMac ? '' : '.exe'}`)
  /** An example path for the field, in the platform's form. */
  const pathExample = $derived(isMac ? `/…/${exe}` : `C:\\…\\${exe}`)
  const path = $derived(cli === 'codex' ? prefs.aiCodexPath : prefs.aiClaudePath)
  const model = $derived(cli === 'codex' ? prefs.aiCodexModel : prefs.aiClaudeModel)
  const effort = $derived(cli === 'codex' ? prefs.aiCodexEffort : prefs.aiClaudeEffort)
  /** Claude's saved sign-in token (`claude setup-token`); never shown, only whether there is one. */
  const token = $derived(cli === 'claude' ? prefs.aiClaudeToken : '')

  const onOff: { value: 'on' | 'off'; label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'on', label: 'On' },
  ]
  const pictureModes: { value: 'useful' | 'all'; label: string }[] = [
    { value: 'useful', label: 'Where useful' },
    { value: 'all', label: 'Every page' },
  ]
  const clis: { value: Preferences['aiCli']; label: string }[] = [
    { value: 'claude', label: 'Claude Code' },
    { value: 'codex', label: 'Codex' },
    { value: 'chat', label: 'Any AI chat' },
  ]

  let info = $state<CliInfo | null>(null)
  /** The CLI's models; null while loading, and stays null when `failed`. */
  let models = $state<CliModel[] | null>(null)
  let failed = $state(false)

  /** Bumped by "Check again": the lookups below run again. */
  let recheck = $state(0)
  /** The other CLI, when the chosen one is missing and that one was found (offered instead). */
  let other = $state<{ cli: CliKind; name: string } | null>(null)
  const otherOf = (c: CliKind): { cli: CliKind; name: string; path: string } =>
    c === 'codex' ? { cli: 'claude', name: 'Claude Code', path: prefs.aiClaudePath } : { cli: 'codex', name: 'Codex', path: prefs.aiCodexPath }
  $effect(() => {
    if (!prefs.aiEnabled || chat) return
    const [c, p, t] = [cli, path, token]
    void recheck
    info = null
    models = null
    failed = false
    other = null
    let stale = false
    lookupInfo(c, p, t)
      .then((v) => {
        if (stale) return
        info = v
        if (v.found) return
        // Offered only once the chosen one is known to be missing.
        const o = otherOf(c)
        lookupInfo(o.cli, o.path, o.cli === 'claude' ? prefs.aiClaudeToken : '')
          .then((w) => !stale && w.found && (other = { cli: o.cli, name: o.name }))
          .catch(() => {})
      })
      .catch(() => !stale && (info = { found: false, path: null, version: null, signedIn: null, authMethod: null, desktop: false }))
    lookupModels(c, p, t)
      .then((v) => !stale && (models = v))
      .catch(() => !stale && (failed = true))
    return () => (stale = true)
  })

  /** What the model list offers: the CLI's (or common choices when it failed), plus a stored model it no longer lists. */
  const groups = $derived(withStored(groupModels(failed ? FALLBACK[cli] : (models ?? []), cli), model))
  const all = $derived([...groups.main, ...groups.more])
  const efforts = $derived(effortsFor(all, model))
  /** Only Codex has text-only models; Claude's pictures always go through. */
  const textOnly = $derived(cli === 'codex' && !picturesFor(all, model))

  /** The effort a model change cleared because the new model offers none; restored by the next model that has it. */
  let cleared: string | null = null
  // The memory belongs to the CLI whose effort was cleared: the other CLI's
  // models must not pick it up.
  $effect(() => {
    void cli
    cleared = null
  })

  function setModel(value: string) {
    store.setPreference(cli === 'codex' ? 'aiCodexModel' : 'aiClaudeModel', value)
    // Only a model from the CLI's real list says what it supports; a hand-typed
    // id or the fallback list leaves the effort alone.
    const known = !failed && (models?.some((x) => x.value === value) || (cli === 'codex' && value === ''))
    if (!known) return
    const offered = effortsFor(all, value)
    if (offered.length === 0) {
      // Nothing to show or pass (e.g. Haiku): clear it, but remember it for the way back.
      if (effort !== '') {
        cleared = effort
        setEffort('', true)
      }
    } else if (effort === '' && cleared !== null && offered.includes(cleared)) {
      setEffort(cleared, true)
      cleared = null
    } else if (effort !== '' && !offered.includes(effort)) {
      // An effort the model does not offer would make the CLI refuse the run.
      setEffort(offered.includes('medium') ? 'medium' : '', true)
    }
  }
  function setEffort(value: string, auto = false) {
    if (!auto) cleared = null
    store.setPreference(cli === 'codex' ? 'aiCodexEffort' : 'aiClaudeEffort', value)
  }
  const setPath = (value: string) => store.setPreference(cli === 'codex' ? 'aiCodexPath' : 'aiClaudePath', value.trim())

  /** Asks the CLI again (after installing or signing in), without reopening Settings. */
  function checkAgain() {
    forgetCli(cli, path)
    recheck++
  }

  /**
   * Saves (or with '' removes) Claude's sign-in token and asks the CLI
   * again. `auth status` counts any token as signed in without checking it,
   * so Test is what shows that it works.
   */
  function setToken(value: string) {
    store.setPreference('aiClaudeToken', value)
    forgetCli('claude', prefs.aiClaudePath)
    recheck++
  }

  /**
   * Whether Claude accepted the saved token: 'checking' while the check
   * (Test's request) runs, null before it ran. Checked automatically once
   * per token and app session, since `auth status` accepts any token.
   */
  let tokenCheck = $state<'checking' | 'ok' | 'failed' | null>(null)
  $effect(() => {
    const known = token ? tokenCheckOf(token) : undefined
    tokenCheck = known === undefined ? null : known ? 'ok' : 'failed'
  })

  async function browse() {
    try {
      const picked = await openDialog({
        title: `Choose ${exe}`,
        multiple: false,
        directory: false,
        // A Mac CLI has no extension, so a filter would hide it.
        ...(isMac ? {} : { filters: [{ name: name, extensions: ['exe', 'cmd'] }] }),
      })
      if (typeof picked === 'string') setPath(picked)
    } catch (e) {
      console.error('Could not open the file dialog', e)
    }
  }

  /** Usable as it is: found, not known to be signed out, and not with a token Claude rejected. */
  const ready = $derived(info !== null && info.found && info.signedIn !== false && !(token && tokenCheck === 'failed'))
  /** Tokens this panel already checked on its own: a check that fails for another reason (offline) is not repeated. */
  const autoChecked = new Set<string>()
  // A saved token not checked yet this session is checked right away (once).
  $effect(() => {
    if (chat || !ready || !token || tokenCheck !== null || testing || autoChecked.has(token)) return
    autoChecked.add(token)
    untrack(() => void test())
  })
  /**
   * Signed in with a long-lived token JuliePDF did not save: one set as
   * CLAUDE_CODE_OAUTH_TOKEN in the user's environment (read when
   * JuliePDF started). Nothing to paste then.
   */
  const envToken = $derived(ready && !token && info?.authMethod === 'oauth_token')
  /** Where such a token comes from, as the user knows it. */
  const envName = isMac ? 'your environment' : 'your Windows environment'

  // Test: one tiny request through the same path as a real generation.
  let testing = $state(false)
  let result = $state<{ ok: boolean; text: string } | null>(null)
  let abort: AbortController | null = null

  onDestroy(() => abort?.abort())

  // A result belongs to the configuration it was run with.
  $effect(() => {
    void [cli, model, effort, path, token]
    result = null
  })

  async function test() {
    testing = true
    result = null
    abort = new AbortController()
    // The token this test runs with: its verdict is remembered for it.
    const checked = token
    if (checked) tokenCheck = 'checking'
    try {
      const { cliGenerator } = await import('./cliGenerator')
      let works = false
      const outcome = await cliGenerator(cliConfigOf(prefs)).generate(
        { system: SYSTEM_PROMPT, user: userPrompt({ explain: [{ page: 1, text: 'Test page: the water cycle.' }], context: null, total: 1, pictures: [], note: 'claude' }), images: [] },
        (line) => {
          if (parseAnswerLine(line)) works = true
        },
        abort.signal,
      )
      if (outcome !== 'cancelled') {
        result = works
          ? { ok: true, text: 'Works' }
          : { ok: false, text: `${name} answered, but not in the expected form. Try another model.` }
        // An answer of any form means the token got through.
        if (checked) settleTokenCheck(checked, true)
      }
    } catch (e) {
      const message =
        typeof e === 'object' && e !== null && 'message' in e ? String((e as { message: unknown }).message) : String(e)
      const rejected = checked !== '' && isAuthError(message)
      result = { ok: false, text: rejected ? TOKEN_REJECTED : message }
      // Another failure (offline, a model the plan lacks) says nothing about the token.
      if (checked && rejected) settleTokenCheck(checked, false)
    } finally {
      testing = false
      if (checked && tokenCheck === 'checking' && checked === token) tokenCheck = null
    }
  }

  function settleTokenCheck(checked: string, accepted: boolean) {
    rememberTokenCheck(checked, accepted)
    if (checked === token) tokenCheck = accepted ? 'ok' : 'failed'
  }
</script>

<!--
  Layout: the switch, then the tool, then one section per step of setting it
  up. Each section shows only what the chosen tool needs; what most people
  never touch (custom path, token) waits under Advanced.
-->
<div class="row">
  <div class="text">
    <span class="label">Page explanations <span class="beta">Beta</span></span>
    <span class="hint">A few sentences under each page, generated when you ask.</span>
  </div>
  <Segmented
    label="Page explanations"
    options={onOff}
    value={prefs.aiEnabled ? 'on' : 'off'}
    onchange={(v) => setAiEnabled(store, v === 'on')}
  />
</div>

{#if prefs.aiEnabled}
  <div class="row">
    <div class="text">
      <span class="label">Tool</span>
      <span class="hint">What writes the explanations: a command-line tool, or the AI chat you use.</span>
    </div>
    <Segmented label="Tool" options={clis} value={prefs.aiCli} onchange={(v) => store.setPreference('aiCli', v)} />
  </div>

  {#if chat}
    <section aria-labelledby="ai-how">
      <h4 id="ai-how">How it works</h4>
      <ol class="steps">
        <li><b>Add explanations</b> copies a prompt to the clipboard.</li>
        <li>Open your AI chat (Gemini, ChatGPT, Claude, Copilot …), attach this PDF and paste the prompt.</li>
        <li>Paste the chat's answer into JuliePDF and choose <b>Add</b>. Long documents go in a few parts.</li>
      </ol>
    </section>

    <section aria-labelledby="ai-chat-options">
      <h4 id="ai-chat-options">Options</h4>
      <div class="row">
        <div class="text">
          <span class="label">Attach the PDF</span>
          <span class="hint">The chat reads the file, pictures included. Off: the page text is pasted instead, and pages without text are skipped.</span>
        </div>
        <Segmented
          label="Attach the PDF"
          options={onOff}
          value={prefs.aiChatAttach ? 'on' : 'off'}
          onchange={(v) => store.setPreference('aiChatAttach', v === 'on')}
        />
      </div>
      <div class="row">
        <div class="text">
          <label class="label" for="ai-chat-name">Chat name</label>
          <span class="hint">Optional. Saved with each explanation as the model, e.g. Gemini.</span>
        </div>
        <input
          id="ai-chat-name"
          class="control"
          type="text"
          spellcheck="false"
          maxlength="40"
          placeholder="chat"
          value={prefs.aiChatName}
          onchange={(e) => store.setPreference('aiChatName', e.currentTarget.value.trim())}
        />
      </div>
    </section>

    <p class="note" role="note">
      Works with any AI chat subscription, under its own terms. JuliePDF sends nothing itself: you attach the PDF (or
      paste its text) in your chat.
    </p>
  {:else}
    <section aria-labelledby="ai-setup">
      <h4 id="ai-setup">Setup</h4>
      <div
        class="status"
        class:ok={info !== null && ready}
        class:missing={info !== null && !info.found}
        class:warning={info !== null && info.found && !ready}
        role="status"
      >
        <span class="icon" aria-hidden="true">{info === null ? '…' : info.found ? (ready ? '✓' : '!') : '✗'}</span>
        <div class="status-text">
          {#if info === null}
            Looking for {name}…
          {:else if info.found}
            <span>
              {name}{info.version ? ` ${info.version}` : ''} found{info.desktop ? ' in the Claude desktop app' : ''}{ready
                ? token
                  ? tokenCheck === 'checking' || tokenCheck === null
                    ? ', checking your saved token…'
                    : ', signed in with your saved token'
                  : envToken
                    ? `, signed in with a token from ${envName}`
                    : ''
                : token && tokenCheck === 'failed'
                  ? ', but Claude rejected the saved token'
                  : ', but not signed in'}
            </span>
            {#if info.path}<span class="hint path">{info.path}</span>{/if}
          {:else}
            <span>{name} was not found</span>
          {/if}
        </div>
      </div>

      {#if info !== null && !ready}
        <CliSetupGuide
          {cli}
          {name}
          info={token && tokenCheck === 'failed' ? { ...info, signedIn: false } : info}
          other={other ? { name: other.name } : null}
          onrecheck={checkAgain}
          onuseother={() => other && store.setPreference('aiCli', other.cli)}
          onsavetoken={setToken}
        />
      {/if}
    </section>

    <section aria-labelledby="ai-model-heading">
      <h4 id="ai-model-heading">Model and pictures</h4>
      <div class="row">
        <div class="text">
          <label class="label" for="ai-model">Model</label>
          {#if failed}
            <span class="hint">Could not load the model list from the CLI; showing common choices.</span>
          {/if}
          {#if textOnly}
            <span class="hint" role="note">This model can't read pictures; only page text is sent.</span>
          {/if}
        </div>
        <select
          id="ai-model"
          class="control"
          value={model}
          disabled={models === null && !failed}
          onchange={(e) => setModel(e.currentTarget.value)}
        >
          {#each groups.main as m (m.value)}
            <option value={m.value}>{optionText(m)}</option>
          {/each}
          {#if groups.more.length > 0}
            <optgroup label="More versions">
              {#each groups.more as m (m.value)}
                <option value={m.value}>{optionText(m)}</option>
              {/each}
            </optgroup>
          {/if}
        </select>
      </div>
      {#if failed}
        <div class="row">
          <div class="text">
            <label class="label" for="ai-model-id">Model ID</label>
            <span class="hint">Any model {name} accepts, when it is not in the list.</span>
          </div>
          <input
            id="ai-model-id"
            class="control"
            type="text"
            spellcheck="false"
            value={model}
            onchange={(e) => setModel(e.currentTarget.value.trim())}
          />
        </div>
      {/if}
      {#if efforts.length > 0}
        <div class="row">
          <div class="text">
            <label class="label" for="ai-effort">Effort</label>
            <span class="hint">How long the model thinks before it answers.</span>
          </div>
          <select
            id="ai-effort"
            class="control"
            value={efforts.includes(effort) ? effort : ''}
            onchange={(e) => setEffort(e.currentTarget.value)}
          >
            <option value="">CLI default</option>
            {#each efforts as level (level)}
              <option value={level}>{level}</option>
            {/each}
          </select>
        </div>
      {/if}
      <div class="row">
        <div class="text">
          <span class="label">Page pictures</span>
          <span class="hint">Pictures help with diagrams, screenshots and scanned pages, and use more of your plan.</span>
        </div>
        <Segmented
          label="Page pictures"
          options={pictureModes}
          value={prefs.aiPictures}
          onchange={(v) => store.setPreference('aiPictures', v)}
        />
      </div>
      <div class="row">
        <div class="text">
          <span class="label">Try it</span>
          {#if result}
            <span class="result" class:error={!result.ok} role="status">{result.text}</span>
          {:else}
            <span class="hint" role="status">One short request with these settings.</span>
          {/if}
        </div>
        <button type="button" class="button" disabled={testing || (info !== null && !ready)} onclick={test}>
          {testing ? 'Testing…' : 'Test'}
        </button>
      </div>
    </section>

    <!-- Rarely needed: open by itself only while something in it is set. -->
    <details class="advanced" open={path !== ''}>
      <summary>Advanced</summary>
      {#if cli === 'claude' && ready}
        <!-- Signed in already: a token can still replace a sign-in that expires. -->
        <div class="row">
          <div class="text">
            <span class="label">Sign-in token</span>
            <span class="hint">
              {#if envToken}
                From {envName} (CLAUDE_CODE_OAUTH_TOKEN): nothing to set up here.
              {:else if token}
                Saved. It keeps Claude Code signed in for a year from when you created it.
              {:else}
                Optional. Run claude setup-token in {TERMINAL} and paste the token it prints, so you don't have to sign in
                again for a year.
              {/if}
            </span>
          </div>
          {#if envToken}
            <!-- Nothing to do here. -->
          {:else if token}
            <button type="button" class="button" onclick={() => setToken('')}>Remove</button>
          {:else}
            <div class="control"><TokenInput onsave={setToken} /></div>
          {/if}
        </div>
      {/if}
      <div class="row">
        <div class="text">
          <label class="label" for="ai-path">Path to {exe}</label>
          <span class="hint">Only if {name} is installed somewhere JuliePDF doesn't look. Empty: JuliePDF searches for it.</span>
        </div>
        <div class="control path-row">
          <input
            id="ai-path"
            type="text"
            spellcheck="false"
            placeholder={pathExample}
            value={path}
            onchange={(e) => setPath(e.currentTarget.value)}
          />
          <button type="button" class="button" onclick={browse}>Browse…</button>
        </div>
      </div>
    </details>

    <p class="note" role="note">
      Uses your own Claude or ChatGPT subscription through its command-line tool. Use at your own risk: the provider may
      not allow this, and may limit or stop it. The document's text and page pictures are sent to the provider when you generate.
    </p>
  {/if}
{/if}

<style>
  /* One setting: label and hint on the left, its control on the right (as the other tabs). */
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    padding: 16px 0;
  }
  .row + .row,
  h4 + .row {
    border-top: 1px solid var(--separator);
  }
  .row > :global(:last-child) {
    flex-shrink: 0;
  }
  .row :global([role='radio']) {
    white-space: nowrap;
  }
  .text {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  .label {
    color: var(--text-strong);
  }
  .hint {
    color: var(--text-muted);
    font-size: var(--font-size-dialog-hint);
    line-height: 1.4;
  }
  .beta {
    margin-left: 4px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: var(--font-size-dialog-hint);
    font-weight: 600;
  }
  /* A section per step: a small heading over its rows. */
  section,
  .advanced {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    margin-top: 20px;
  }
  h4,
  summary {
    margin: 0;
    padding: 0 0 8px;
    color: var(--text-muted);
    font-size: var(--font-size-dialog-hint);
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  summary {
    cursor: pointer;
  }
  summary:hover {
    color: var(--text);
  }
  .advanced[open] summary {
    border-bottom: 1px solid var(--separator);
  }
  /* Ready, missing or needs sign-in: an icon and colour say which at a glance. */
  .status {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text);
  }
  .status .icon {
    flex-shrink: 0;
    width: 1.2em;
    text-align: center;
    font-weight: 600;
  }
  .status.ok .icon {
    color: var(--success);
  }
  .status.missing .icon {
    color: var(--danger);
  }
  .status.warning .icon {
    color: var(--accent-text);
  }
  .status-text {
    display: grid;
    gap: 2px;
    min-width: 0;
    color: var(--text-strong);
  }
  /* Long paths (the desktop app's copy) wrap cleanly. */
  .path {
    overflow-wrap: anywhere;
    user-select: all;
  }
  /* The setup guide sits right under the status it explains. */
  section :global(.guide) {
    margin: 10px 0 0;
  }
  /* Fields on the right share one width, so they line up. */
  .control {
    box-sizing: border-box;
    width: 300px;
    min-width: 0;
  }
  .path-row {
    display: flex;
    gap: 8px;
  }
  input,
  select {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-strong);
    font: inherit;
  }
  .path-row input {
    flex: 1;
  }
  input:focus,
  select:focus {
    outline: none;
    border-color: var(--accent);
  }
  .button {
    padding: 6px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-hover);
    color: var(--text-strong);
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
  }
  .button:hover:not(:disabled) {
    border-color: var(--text-muted);
  }
  .button:disabled {
    color: var(--text-disabled);
    cursor: default;
  }
  .result {
    color: var(--success);
    font-size: var(--font-size-dialog-hint);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .result.error {
    color: var(--danger);
  }
  .steps {
    display: grid;
    gap: 4px;
    margin: 0;
    padding-left: 20px;
    color: var(--text);
    line-height: 1.45;
  }
  .note {
    margin: 24px 0 0;
    padding: 10px 12px;
    border-left: 3px solid var(--accent);
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--text-strong);
    font-size: var(--font-size-dialog-hint);
    line-height: 1.45;
  }
</style>

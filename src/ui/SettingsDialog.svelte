<script lang="ts" module>
  /** The Updates section's link to the updater: the running version and "Check now". */
  export interface UpdateControls {
    /** The running version; null until known. */
    version: string | null
    checking: boolean
    check(): void
  }

  export type SettingsCategory = 'appearance' | 'files' | 'toolbar' | 'pen' | 'colours' | 'shortcuts' | 'ai' | 'updates'

  // The category shown last, so reopening the dialog in the same session lands
  // where the user was. Not saved: a fresh start opens on Appearance.
  let lastCategory: SettingsCategory = 'appearance'
</script>

<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import Keyboard from '@lucide/svelte/icons/keyboard'
  import Palette from '@lucide/svelte/icons/palette'
  import PenLine from '@lucide/svelte/icons/pen-line'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import SwatchBook from '@lucide/svelte/icons/swatch-book'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import Wrench from '@lucide/svelte/icons/wrench'
  import { isMac } from '../core/platform'
  import X from '@lucide/svelte/icons/x'
  import type { Component } from 'svelte'
  import type { MarkerLook, PageColors, ReopenAt, Theme, ToolbarPosition } from '../core/settings/preferences'
  import { DEFAULT_AUTHOR, type PaletteKey, type SettingsStore } from '../core/settings/settings.svelte'
  import { defaultPreferences } from '../core/settings/preferences'
  import PaletteEditor from './PaletteEditor.svelte'
  import ToolbarCode from './ToolbarCode.svelte'
  import ToolIcons from './ToolIcons.svelte'
  import { matchesPreset, type ToolPreset } from '../core/settings/toolPresets'
  import { presetsFor, shownTools } from '../toolbar/aiTools'
  import { toasts } from './toasts.svelte'
  import Modal from './Modal.svelte'
  import './settings.css'
  import Segmented from './Segmented.svelte'
  import PenSmoothingPreview from './PenSmoothingPreview.svelte'
  import type { PenSmoothing } from '../core/geometry/smoothing'
  import type { PenButtonAction, PenOnText } from '../tools/rightClick'

  // App-wide preferences, grouped into categories (a list on the left, one
  // panel on the right). Each change applies at once and is saved by the store
  // (debounced); there is no OK/Cancel.
  let {
    store,
    onclose,
    updates,
    category = $bindable(lastCategory),
  }: { store: SettingsStore; onclose(): void; updates?: UpdateControls; category?: SettingsCategory } = $props()

  $effect(() => {
    lastCategory = category
  })

  const categories: { id: SettingsCategory; label: string; icon: Component<{ size?: number }> }[] = [
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'files', label: 'Files', icon: FolderOpen },
    { id: 'toolbar', label: 'Toolbar', icon: Wrench },
    { id: 'pen', label: 'Pen and touch', icon: PenLine },
    { id: 'colours', label: 'Colours', icon: SwatchBook },
    { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
    { id: 'ai', label: 'AI (Beta)', icon: Sparkles },
    { id: 'updates', label: 'Updates', icon: RefreshCw },
  ]

  const updateModes: { value: 'auto' | 'manual'; label: string }[] = [
    { value: 'auto', label: 'Automatically' },
    { value: 'manual', label: 'When I ask' },
  ]

  const themes: { value: Theme; label: string }[] = [
    { value: 'dark', label: 'Dark' },
    { value: 'light', label: 'Light' },
    { value: 'system', label: 'System' },
  ]

  const pageColorOptions: { value: PageColors; label: string }[] = [
    { value: 'original', label: 'Original' },
    { value: 'dark', label: 'Dark' },
    { value: 'theme', label: 'Match theme' },
  ]

  const toolbarPositions: { value: ToolbarPosition; label: string }[] = [
    { value: 'right', label: 'Right' },
    { value: 'left', label: 'Left' },
    { value: 'top', label: 'Top' },
    { value: 'bottom', label: 'Bottom' },
  ]

  const reopenOptions: { value: ReopenAt; label: string }[] = [
    { value: 'last', label: 'Where I left off' },
    { value: 'start', label: 'First page' },
  ]

  const onOffOptions: { value: 'off' | 'on'; label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'on', label: 'On' },
  ]

  // Pen buttons: hold the button to erase or lasso with any tool. The side
  // button's Auto acts like the right mouse button; the eraser end has no
  // Auto of its own (it erases).
  const penEraserButtonOptions: { value: PenButtonAction; label: string }[] = [
    { value: 'eraser', label: 'Eraser' },
    { value: 'lasso', label: 'Lasso' },
    { value: 'none', label: 'Nothing' },
  ]
  const penSideButtonOptions: { value: PenButtonAction; label: string }[] = [{ value: 'auto', label: 'Auto' }, ...penEraserButtonOptions]
  const penEraserButton = $derived(store.data.preferences.penEraserButton === 'auto' ? 'eraser' : store.data.preferences.penEraserButton)
  // What an erasing pen button does with the marker (text mode), underline and strike-out.
  const penOnTextOptions: { value: PenOnText; label: string }[] = [
    { value: 'erase', label: 'Erase marks' },
    { value: 'unmark', label: 'Unmark text' },
  ]
  // How strongly pen strokes are smoothed; the preview under the row shows it.
  const penSmoothingOptions: { value: PenSmoothing; label: string }[] = [
    { value: 'off', label: 'Off' },
    { value: 'light', label: 'Light' },
    { value: 'normal', label: 'Normal' },
    { value: 'strong', label: 'Strong' },
  ]

  // With the AI tools while AI is on.
  const presets = $derived(presetsFor(store.data.preferences))
  /** The preset the toolbar is exactly (unchanged since it was applied), if any. */
  const current = $derived.by(() => {
    const shown = shownTools(store.data)
    return presets.find((p) => matchesPreset(shown, p))?.id
  })

  // Replaces the toolbar at once; the toast's Undo puts the old one back, so
  // a customised toolbar is never lost to a stray click.
  function apply(preset: ToolPreset) {
    if (preset.id === current) return
    const previous = store.applyPreset(preset)
    toasts.show(`Toolbar set to “${preset.name}”`, 'info', {
      label: 'Undo',
      run: () => store.restoreToolbar(previous),
    })
  }

  // Settings → Colours: the palettes the tool options show (each six colours).
  const palettes: { key: PaletteKey; label: string; hint: string }[] = [
    { key: 'penPalette', label: 'Pen colours', hint: 'Pen, text boxes, underline, strike-out, shapes and lines.' },
    { key: 'markerPalette', label: 'Marker colours', hint: 'The marker, in text and freehand mode.' },
  ]
  const builtIn = defaultPreferences()

  // Settings → Colours: how marks sit on the page, in plain words (the blend
  // mode only in brackets). The hint describes the selected look.
  const markerLooks: { value: MarkerLook; label: string; hint: string }[] = [
    {
      value: 'highlighter',
      label: 'Highlighter',
      hint: 'Like a real highlighter: the text stays crisp (multiply). On dark pages, marks turn see-through so they stay visible.',
    },
    {
      value: 'seeThrough',
      label: 'See-through',
      hint: 'Visible on light and dark pages alike, but the text under a mark is tinted (normal blend, reduced opacity).',
    },
  ]
  const markerLookHint = $derived(markerLooks.find((l) => l.value === store.data.preferences.markerLook)?.hint ?? '')

  // Like a toolbar preset: the toast's Undo brings the user's colours back.
  function resetPalette(key: PaletteKey, label: string) {
    const previous = store.data.preferences[key].map((c) => [...c] as typeof c)
    store.resetPalette(key)
    toasts.show(`${label} reset`, 'info', {
      label: 'Undo',
      run: () => store.setPreference(key, previous),
    })
  }

  // Vertical tab list: Up/Down (and Home/End) move between categories and
  // show them, as Windows settings lists do.
  function onTabKeydown(e: KeyboardEvent) {
    const i = categories.findIndex((c) => c.id === category)
    const next =
      e.key === 'ArrowDown' ? (i + 1) % categories.length
      : e.key === 'ArrowUp' ? (i - 1 + categories.length) % categories.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? categories.length - 1
      : -1
    if (next < 0) return
    e.preventDefault()
    category = categories[next].id
    const list = e.currentTarget as HTMLElement
    queueMicrotask(() => list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
  }
</script>

<!-- 920 × 640: wider than other modals (640px), room for the bigger text and the AI setup guide. -->
<Modal label="Settings" {onclose} maxWidth={920} padding={0}>
  <div class="settings">
    <nav aria-label="Settings categories">
      <h2>Settings</h2>
      <div class="tabs" role="tablist" aria-orientation="vertical" tabindex="-1" onkeydown={onTabKeydown}>
        {#each categories as c (c.id)}
          <button
            type="button"
            role="tab"
            id="settings-tab-{c.id}"
            aria-selected={c.id === category}
            aria-controls="settings-panel"
            tabindex={c.id === category ? 0 : -1}
            onclick={() => (category = c.id)}
          >
            <c.icon size={18} />
            {c.label}
          </button>
        {/each}
      </div>
    </nav>

    <div class="panel" role="tabpanel" id="settings-panel" aria-labelledby="settings-tab-{category}">
      <header>
        <h3>{categories.find((c) => c.id === category)?.label}</h3>
        <button type="button" class="close" aria-label="Close" title="Close" onclick={onclose}>
          <X size={18} />
        </button>
      </header>

      {#if category === 'appearance'}
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Theme</span>
            <span class="setting-hint">System follows the {isMac ? 'macOS' : 'Windows'} setting.</span>
          </div>
          <Segmented
            label="Theme"
            options={themes}
            value={store.data.preferences.theme}
            onchange={(v) => store.setPreference('theme', v)}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Page colours</span>
            <span class="setting-hint">Inverts pages for night reading. The PDF isn't changed.</span>
          </div>
          <Segmented
            label="Page colours"
            options={pageColorOptions}
            value={store.data.preferences.pageColors}
            onchange={(v) => store.setPreference('pageColors', v)}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Toolbar position</span>
            <span class="setting-hint">Where the tools sit around the page.</span>
          </div>
          <Segmented
            label="Toolbar position"
            options={toolbarPositions}
            value={store.data.preferences.toolbarPosition}
            onchange={(v) => store.setPreference('toolbarPosition', v)}
          />
        </div>
      {:else if category === 'files'}
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Restore tabs on start</span>
            <span class="setting-hint">Reopens the files that were open when JuliePDF closed. After an update they always reopen.</span>
          </div>
          <Segmented
            label="Restore tabs on start"
            options={onOffOptions}
            value={store.data.preferences.restoreTabs ? 'on' : 'off'}
            onchange={(v) => store.setPreference('restoreTabs', v === 'on')}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Open files at</span>
            <span class="setting-hint">The page a file opens on.</span>
          </div>
          <Segmented
            label="Open files at"
            options={reopenOptions}
            value={store.data.preferences.reopenAt}
            onchange={(v) => store.setPreference('reopenAt', v)}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <label class="setting-label" for="settings-author">Author name</label>
            <span class="setting-hint">Shown as the author of new comments and markings in other PDF viewers.</span>
          </div>
          <input
            id="settings-author"
            class="settings-field author"
            type="text"
            spellcheck="false"
            maxlength="80"
            placeholder={DEFAULT_AUTHOR}
            value={store.data.author}
            onchange={(e) => {
              store.setAuthor(e.currentTarget.value)
              // A blank name falls back to the default: show it.
              e.currentTarget.value = store.data.author
            }}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Recent files</span>
            <span class="setting-hint">
              {store.data.recent.length === 0
                ? 'The list is empty.'
                : `${store.data.recent.length} ${store.data.recent.length === 1 ? 'file' : 'files'} in the list.`}
            </span>
          </div>
          <button
            type="button"
            class="settings-button"
            disabled={store.data.recent.length === 0}
            onclick={() => store.clearRecentFiles()}
          >
            Clear list
          </button>
        </div>
      {:else if category === 'toolbar'}
        <h4 class="settings-heading" id="presets-label">Tool presets</h4>
        <p class="settings-heading-hint">Applying a preset replaces your toolbar. The notification lets you undo it.</p>
        <div class="presets" role="group" aria-labelledby="presets-label">
          {#each presets as p (p.id)}
            <button type="button" class="preset" aria-pressed={p.id === current} onclick={() => apply(p)}>
              <span class="name">{p.name}</span>
              <!-- At the end, so the names line up with the labels above whether or not one is marked. -->
              <span class="mark" aria-hidden="true">
                {#if p.id === current}<Check size={16} />{/if}
              </span>
              <span class="description">{p.description}</span>
              <span class="tools">
                <ToolIcons tools={p.toolbar} prefs={store.data.preferences} label="Tools" />
              </span>
            </button>
          {/each}
        </div>
        <ToolbarCode {store} />
      {:else if category === 'pen'}
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Draw with finger</span>
            <span class="setting-hint">Use one finger like a pen on a touchscreen. Two fingers still scroll and zoom.</span>
          </div>
          <Segmented
            label="Draw with finger"
            options={onOffOptions}
            value={store.data.preferences.drawWithFinger ? 'on' : 'off'}
            onchange={(v) => store.setPreference('drawWithFinger', v === 'on')}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Pen side button</span>
            <span class="setting-hint">Hold it to erase or lasso with any tool. Auto works like the right mouse button.</span>
          </div>
          <Segmented
            label="Pen side button"
            options={penSideButtonOptions}
            value={store.data.preferences.penSideButton}
            onchange={(v) => store.setPreference('penSideButton', v)}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Pen eraser button</span>
            <span class="setting-hint">The eraser end, or a second button your pen reports as one.</span>
          </div>
          <Segmented
            label="Pen eraser button"
            options={penEraserButtonOptions}
            value={penEraserButton}
            onchange={(v) => store.setPreference('penEraserButton', v)}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Eraser on text</span>
            <span class="setting-hint">
              What a pen button set to erase does with the marker, underline and strike-out. Unmark text works like a right-click drag
              with the mouse.
            </span>
          </div>
          <Segmented
            label="Eraser on text"
            options={penOnTextOptions}
            value={store.data.preferences.penOnText}
            onchange={(v) => store.setPreference('penOnText', v)}
          />
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Pen smoothing</span>
            <span class="setting-hint">How much pen lines are evened out, from the next stroke on. Strokes already drawn stay as they are.</span>
          </div>
          <Segmented
            label="Pen smoothing"
            options={penSmoothingOptions}
            value={store.data.preferences.penSmoothing}
            onchange={(v) => store.setPreference('penSmoothing', v)}
          />
        </div>
        <PenSmoothingPreview level={store.data.preferences.penSmoothing} />
      {:else if category === 'colours'}
        <p class="settings-intro">The preset colours in the tool options. Click a colour to change it.</p>
        {#each palettes as p (p.key)}
          <PaletteEditor
            id="palette-{p.key}"
            label={p.label}
            hint={p.hint}
            colors={store.data.preferences[p.key]}
            defaults={builtIn[p.key]}
            onset={(i, c) => store.setPaletteColor(p.key, i, c)}
            onreset={() => resetPalette(p.key, p.label)}
          />
        {/each}
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Marker look</span>
            <span class="setting-hint">{markerLookHint}</span>
          </div>
          <Segmented
            label="Marker look"
            options={markerLooks}
            value={store.data.preferences.markerLook}
            onchange={(v) => store.setPreference('markerLook', v)}
          />
        </div>
      {:else if category === 'shortcuts'}
        <!-- Loaded on first visit only, like the AI page. -->
        {#await import('./ShortcutsSettings.svelte') then { default: ShortcutsSettings }}
          <ShortcutsSettings {store} />
        {/await}
      {:else if category === 'ai'}
        <!-- Loaded on first visit only: the AI code and the CLI lookups stay out of startup. -->
        {#await import('../ai/AiSettingsPanel.svelte') then { default: AiSettingsPanel }}
          <AiSettingsPanel {store} />
        {/await}
      {:else}
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Version</span>
            <span class="setting-hint">{updates?.version ? `JuliePDF ${updates.version}` : 'JuliePDF'}</span>
          </div>
          {#if updates}
            <button type="button" class="settings-button" disabled={updates.checking} onclick={() => updates.check()}>
              {updates.checking ? 'Checking…' : 'Check now'}
            </button>
          {/if}
        </div>
        <div class="setting">
          <div class="setting-text">
            <span class="setting-label">Check for updates</span>
            <span class="setting-hint">New versions come from GitHub and install only when you agree.</span>
          </div>
          <Segmented
            label="Check for updates"
            options={updateModes}
            value={store.data.preferences.checkUpdates ? 'auto' : 'manual'}
            onchange={(v) => store.setPreference('checkUpdates', v === 'auto')}
          />
        </div>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .author {
    width: 220px;
  }
  .settings {
    display: grid;
    grid-template-columns: 168px 1fr;
    /* Fills the Modal card edge to edge (its padding is 0 here); the panels pad
       themselves. Not with a negative margin over the card's padding: WebKit
       (macOS) can count that as overflow and show a horizontal scrollbar. */
    width: 920px;
    max-width: 100%;
    /* Fixed height: switching categories never resizes the dialog. In a short
       window it shrinks to fit (the backdrop's 24px padding and the card's
       border on each side), so only the panel scrolls and the list stays put.
       Not max-height: 100%: the Modal card's height is indefinite, so a
       percentage never applies and the whole card scrolled instead. */
    height: min(640px, calc(100vh - 50px));
    font-size: var(--font-size-dialog);
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 20px 10px;
    /* Only a very short window makes the list itself scroll. */
    overflow-y: auto;
    background: var(--bg-deep);
    border-right: 1px solid var(--border);
    border-radius: var(--radius-md) 0 0 var(--radius-md);
  }
  h2 {
    margin: 0;
    padding: 0 12px;
    font-size: var(--font-size-dialog);
    font-weight: 600;
    color: var(--text-strong);
  }
  .tabs {
    display: grid;
    gap: 2px;
  }
  .tabs:focus {
    outline: none;
  }
  [role='tab'] {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: background var(--transition), color var(--transition);
  }
  [role='tab']:hover {
    color: var(--text-strong);
  }
  [role='tab'][aria-selected='true'] {
    background: var(--surface-hover);
    color: var(--text-strong);
  }
  /* A short accent bar marks the open category, as in Windows settings. */
  [role='tab'][aria-selected='true']::before {
    content: '';
    position: absolute;
    left: 0;
    top: 10px;
    bottom: 10px;
    width: 3px;
    border-radius: 2px;
    background: var(--accent);
  }
  .panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 18px 24px 24px;
    overflow-y: auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 0 0 6px;
  }
  h3 {
    margin: 0;
    font-size: var(--font-size-dialog-title);
    font-weight: 600;
    color: var(--text-strong);
  }
  /* 14px from the card's top and right edges: 10px into the panel's right
     padding and 4px up into its top padding (only drawn there: `top` doesn't
     move the title). The button sticks out, not the header: WebKit (macOS)
     adds a scroll container's end padding after its children's boxes, so a
     header reaching into the padding scrolled the panel sideways. */
  .close {
    position: relative;
    top: -4px;
    margin-right: -10px;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    color: var(--text);
    cursor: pointer;
    transition: background var(--transition);
  }
  .close:hover {
    background: var(--surface-hover);
    color: var(--text-strong);
  }
  /* In a panel of their own, as the Shortcuts tab's groups. */
  .presets {
    display: grid;
    gap: 2px;
    margin-top: 12px;
    padding: 4px;
    border-radius: var(--radius-md);
    background: var(--bg);
  }
  .preset {
    display: grid;
    grid-template-columns: 1fr 16px;
    gap: 2px 12px;
    align-items: center;
    padding: 10px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: background var(--transition);
  }
  .preset:hover {
    background: var(--surface-hover);
  }
  .preset[aria-pressed='true'] {
    background: var(--surface-hover);
    cursor: default;
  }
  .mark {
    grid-column: 2;
    grid-row: 1 / span 3;
    display: grid;
    place-items: center;
    color: var(--accent-text);
  }
  .name {
    color: var(--text-strong);
  }
  .description {
    grid-column: 1;
    font-size: var(--font-size-dialog-hint);
    line-height: 1.4;
  }
  .tools {
    grid-column: 1;
    /* The icons are centred in wider cells: the first one lines up with the text. */
    margin: 2px 0 0 -6px;
  }
</style>

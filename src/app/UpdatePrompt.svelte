<script lang="ts" module>
  import { tick } from 'svelte'
  import type { UpdateChoice, UpdateInfo } from './updates.svelte'

  interface Pending {
    update: UpdateInfo
    resolve(choice: UpdateChoice): void
  }

  let pending: Pending | null = $state.raw(null)
  /** The download progress while one runs: a fraction 0..1, or null when the size is unknown. */
  let progress: number | null | undefined = $state(undefined)

  /**
   * Offers the update. Escape or a click outside counts as
   * Later (offered again next start); a newer prompt answers an older one
   * still open with Later.
   */
  export function askToUpdate(update: UpdateInfo): Promise<UpdateChoice> {
    pending?.resolve('later')
    return new Promise((resolve) => {
      const p: Pending = {
        update,
        resolve: (choice) => {
          if (pending === p) pending = null
          resolve(choice)
        },
      }
      pending = p
    })
  }

  /** Shows the download progress (a fraction, or null when unknown); undefined hides it. */
  export function showUpdateProgress(fraction: number | null | undefined): void {
    progress = fraction
  }
</script>

<script lang="ts">
  import Modal from '../ui/Modal.svelte'

  /** Starts on this button: the modal would focus the list above it, so Enter wouldn't update. */
  function initialFocus(button: HTMLButtonElement) {
    void tick().then(() => button.focus())
  }
</script>

{#if pending}
  {@const p = pending}
  {@const { version, currentVersion, changes } = p.update}
  <!-- With one version's changes the heading already says where they're from. -->
  {@const tagged = changes.some((v) => v.version !== version)}
  <Modal label="Update available" onclose={() => p.resolve('later')}>
    <div class="content">
      <div class="heading">
        <h2>Update available</h2>
        <span class="versions">{currentVersion} → {version}</span>
      </div>
      {#if changes.length > 0}
        <!-- Focusable so the keyboard can scroll it. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="notes" role="region" aria-label="What's new" tabindex="0">
          <ul class:tagged>
            {#each changes as v (v.version)}
              {#each v.changes as change, i (i)}
                <li>
                  {#if tagged}<span class="tag">{v.version}</span>{/if}
                  <span>{change}</span>
                </li>
              {/each}
            {/each}
          </ul>
        </div>
      {/if}
      <p class="hint">Open files are closed first; you're asked to save any changes. JuliePDF restarts when it's done.</p>
      <div class="buttons">
        <button type="button" class="primary" use:initialFocus onclick={() => p.resolve('update')}>Update now</button>
        <button type="button" onclick={() => p.resolve('later')}>Later</button>
      </div>
    </div>
  </Modal>
{:else if progress !== undefined}
  <!-- Not dismissable: the download finishes (or fails with a toast) on its own. -->
  <Modal label="Downloading update" onclose={() => {}}>
    <p class="message">Downloading the update…{progress === null ? '' : ` ${Math.round(progress * 100)} %`}</p>
    <div
      class="bar"
      role="progressbar"
      aria-label="Download progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
    >
      <div class="fill" class:indeterminate={progress === null} style:width={progress === null ? '30%' : `${progress * 100}%`}></div>
    </div>
  </Modal>
{/if}

<style>
  .message {
    margin: 0 0 16px;
    color: var(--text-strong);
    font-size: var(--font-size-dialog);
  }
  .content {
    width: 598px;
    max-width: 100%;
  }
  .heading {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 16px;
    margin: 0 0 16px;
  }
  h2 {
    margin: 0;
    color: var(--text-strong);
    font-size: var(--font-size-dialog-title);
    font-weight: 600;
  }
  .versions {
    color: var(--text-strong);
    font-size: var(--font-size-dialog);
    font-variant-numeric: tabular-nums;
  }
  /* As tall as its changes need, up to what the window leaves next to the rest of the dialog. */
  .notes {
    max-height: clamp(120px, 100vh - 260px, 560px);
    overflow: auto;
    margin: 0 0 16px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text);
    font-size: var(--font-size-dialog-hint);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .notes:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0 0 0 16px;
  }
  /* The tags form a column in place of the bullets. */
  ul.tagged {
    grid-template-columns: auto 1fr;
    gap: 8px 12px;
    padding: 0;
    list-style: none;
  }
  .tagged li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: baseline;
  }
  .tag {
    padding: 0 6px;
    border-radius: var(--radius-sm);
    color: var(--text-strong);
    background: var(--surface-hover);
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .hint {
    margin: 0 0 20px;
    color: var(--text-muted);
    font-size: var(--font-size-dialog-hint);
    line-height: 1.4;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  button {
    min-width: 96px;
    height: 34px;
    padding: 0 14px;
    font: inherit;
    font-size: var(--font-size-dialog);
    color: var(--text-strong);
    background: var(--surface-hover);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: background var(--transition), border-color var(--transition);
  }
  button:hover {
    border-color: var(--text-muted);
  }
  button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .primary {
    color: var(--on-accent);
    background: var(--accent);
    border-color: var(--accent);
  }
  .primary:hover {
    border-color: var(--text-strong);
  }
  .bar {
    width: 320px;
    max-width: 100%;
    height: 6px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--surface-hover);
  }
  .fill {
    height: 100%;
    background: var(--accent);
    transition: width 120ms linear;
  }
  .fill.indeterminate {
    animation: slide 1.2s ease-in-out infinite;
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(340%);
    }
  }
</style>

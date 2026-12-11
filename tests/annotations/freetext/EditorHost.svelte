<script lang="ts">
  import type { PageViewport } from 'pdfjs-dist'
  import type { TextEdit } from '../../../src/core/registry/tools'
  import Editor from '../../../src/annotations/freetext/Editor.svelte'

  /** Mounts the editor while `edit` is set, as the overlay does. */
  let { initial, vp }: { initial: TextEdit; vp: PageViewport } = $props()
  // svelte-ignore state_referenced_locally
  let edit = $state<TextEdit | null>(initial)

  /** Ends the edit: the editor unmounts, as after a commit. */
  export function close(): void {
    edit = null
  }
</script>

{#if edit}
  <Editor {edit} {vp} />
{/if}

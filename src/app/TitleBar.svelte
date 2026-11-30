<script lang="ts">
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { isMac } from '../core/platform'
  import { find } from './find.svelte'
  import Logo from './Logo.svelte'
  import SearchBox from './SearchBox.svelte'
  import { tabs } from './tabs.svelte'
  import TabBar from './TabBar.svelte'
  import WindowControls from './WindowControls.svelte'

  // macOS: the native traffic lights sit over the left end of this bar
  // (tauri.macos.conf.json: Overlay title bar), so it draws no buttons of
  // its own. Tauri's drag region also zooms on double-click there, so a
  // second toggle here would undo it.
  const onDoubleClick = isMac ? undefined : () => getCurrentWindow().toggleMaximize()
</script>

<header class="titlebar">
  {#if isMac}<div class="traffic-lights" data-tauri-drag-region role="presentation"></div>{/if}
  <div class="logo-slot"><Logo size="sm" /></div>
  <TabBar />
  <div class="drag" data-tauri-drag-region role="presentation" ondblclick={onDoubleClick}></div>
  <div class="end" class:mac={isMac}>
    {#if tabs.active}<SearchBox {find} />{/if}
    {#if !isMac}<WindowControls />{/if}
  </div>
</header>

<style>
  .titlebar {
    display: flex;
    align-items: center;
    height: 100%;
    background: var(--bg-deep);
    border-bottom: 1px solid var(--border);
    user-select: none;
  }
  /* Room for the three traffic lights (trafficLightPosition x 14, 20 apart),
     and still a place to grab the window. */
  .traffic-lights {
    flex: none;
    width: 72px;
    height: 100%;
  }
  .logo-slot {
    flex: none;
    padding: 0 12px;
    display: flex;
    align-items: center;
  }
  /* Grows into the free space but never below 48px, so the window can
     always be moved and double-clicked however many tabs are open. */
  .drag {
    flex: 1 0 48px;
    height: 100%;
  }
  /* The search box and window controls never shrink; the tabs give way. */
  .end {
    display: flex;
    align-items: center;
    flex: none;
    height: 100%;
  }
  /* No window buttons on the right on macOS: keep the search box off the edge. */
  .end.mac {
    padding-right: 8px;
  }
</style>

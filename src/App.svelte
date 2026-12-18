<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { initFileOpening, openFiles, openRecentFile, pickAndOpen } from './app/fileOpening'
  import { guardPageZoom } from './app/pageZoomGuard'
  import { guardBrowserBehavior } from './app/browserGuard'
  import { trackLongPress } from './ui/longPress'
  import { penNear } from './core/viewer/Overlay.svelte'
  import ConfirmClose from './app/ConfirmClose.svelte'
  import ConfirmDialog from './ui/ConfirmDialog.svelte'
  import { chatDialog } from './ai/chatRequest.svelte'
  import RestorePrompt, { askToRestore } from './app/RestorePrompt.svelte'
  import { recovery, restoreRecovered, trackPointerDown } from './app/recovery.svelte'
  import {
    createBlankPdf, deleteRecovery, fileStamp, listRecovery, pathExists, readRecoveryImage, removeBlankPdf, sweepBlankPdfs,
  } from './core/ipc/api'
  import { registerPrintCommands } from './app/printFlow'
  import { confirmCloseAll, registerSaveCommands, savesSettled } from './app/saveFlow'
  import { commands } from './core/registry/commands'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { DocumentSession, fileNameOf } from './core/session/session.svelte'
  import { tabs } from './app/tabs.svelte'
  import { closedTabs } from './app/closedTabs'
  import { openErrorMessage } from './app/openErrors'
  import EmptyState from './app/EmptyState.svelte'
  import StatusBar from './app/StatusBar.svelte'
  import TitleBar from './app/TitleBar.svelte'
  import { keybindings } from './core/registry/keybindings'
  import { bindShortcut, useShortcutOverrides } from './core/registry/shortcuts'
  import Viewer from './core/viewer/Viewer.svelte'
  import { registerEditCommands } from './core/session/editCommands'
  import { registerViewCommands } from './core/viewer/viewCommands'
  import { annotationView, registerAnnotationViewCommands } from './core/viewer/annotationView.svelte'
  import { find, registerFindCommands } from './app/find.svelte'
  import { ToolRouter } from './core/viewer/toolRouting.svelte'
  import { settings } from './core/settings/settings.svelte'
  import { createThemeSync } from './theme/theme'
  import SettingsDialog, { type SettingsCategory, type UpdateControls } from './ui/SettingsDialog.svelte'
  import { registerAppCommands } from './app/appCommands'
  import { registerRecentFilesCommand } from './app/recentMenu.svelte'
  import UpdatePrompt, { askToUpdate, showUpdateProgress } from './app/UpdatePrompt.svelte'
  import { Updater } from './app/updates.svelte'
  import { checkRelease } from './core/ipc/updater'
  import { getVersion } from '@tauri-apps/api/app'
  import { toasts } from './ui/toasts.svelte'
  import { handleAppKey } from './app/appKeys'
  import { fullscreen, registerFullscreenCommands } from './app/fullscreen.svelte'
  import { fullscreenToolbar } from './app/fullscreenToolbar.svelte'
  import FullscreenExit from './app/FullscreenExit.svelte'
  import { rememberWindowState } from './app/windowState'
  import { rememberView, restoreAfterResize, restoreView } from './app/keepView'
  import { restoreTabs, shouldRestore, tabsToSave } from './core/settings/openTabs'
  import type { ToolbarPosition } from './core/settings/preferences'
  import { shellLayout, sidebarSide } from './toolbar/placement'
  import ThumbnailSidebar from './core/viewer/ThumbnailSidebar.svelte'
  import Toolbar from './toolbar/Toolbar.svelte'
  import { activeTool } from './toolbar/activeTool.svelte'
  import { registerToolShortcuts } from './toolbar/toolShortcuts'
  import { addAiToolsOnce } from './toolbar/aiTools'
  import { activateSelectTool, afterToolUse } from './toolbar/toolLock'
  import { editAnnotations, registerSelectionCommands, Z_ORDER_COMMANDS } from './tools/select/commands'
  import { registerNudgeCommands } from './tools/select/nudge'
  import type { ZOrder } from './core/session/commands'
  import { createEraserHandler, eraserSettingsOf, type EraserScope } from './tools/eraser'
  import { createLassoHandler } from './tools/lasso'
  import type { Annotation, Point } from './core/session/model'
  import Toast from './ui/Toast.svelte'
  import ContextMenu from './ui/ContextMenu.svelte'
  import { rightClickErases } from './tools/rightClick'
  import {
    pageFlatten, pageMenuItems, type PageMenuAi, type PageMenuClipboard, type PageMenuPaste, type PageMenuSelection,
  } from './app/pageMenu'
  import { pageClipboard } from './app/pageClipboard.svelte'
  import { startPageRegeneration } from './ai/pageRegeneration'
  import { startSelectionExplanation } from './ai/explainSelection'
  import { selectedPageText } from './core/viewer/pageSelection'
  import { generationRuns } from './ai/runs.svelte'
  import { insertImage } from './app/insertImage'
  import { readClipboardImage, readClipboardText, writeClipboardText, type ClipboardImage } from './core/ipc/clipboard'
  import {
    AnnotationClipboard, pageRectOf, pasteAnnotations, registerClipboardCommands, spotAt, type ClipboardTarget, type SystemClipboard,
  } from './tools/select/clipboard'
  import type { PageMenuPoint } from './core/viewer/viewerMath'
  import DocumentBuilder from './builder/DocumentBuilder.svelte'
  import MergePage from './builder/merge/MergePage.svelte'
  import { MergeFiles } from './builder/merge/mergeFiles.svelte'

  // Hold the right mouse button to erase with the drawing tools; the others
  // (select, lasso, text-selection marker) open the page menu on right-click.
  // Unlocked tools hand over to the select tool after each use.
  const router = new ToolRouter(
    () => activeTool.current,
    () => tabs.active,
    {
      // The eraser's options (whole stroke or partial, diameter) apply to these erasers too.
      create: (ctx, scope) => createEraserHandler(ctx, scope as EraserScope | undefined, () => eraserSettingsOf(settings.data.toolbar)),
      enabledFor: (a) => rightClickErases(a?.def.type, a?.instance.settings),
    },
    {
      afterUse: () => afterToolUse(activeTool.current, settings),
      exit: () => activateSelectTool(settings),
    },
    // Hold-to-lasso with a pen button mapped to it (Settings → Pen and touch).
    createLassoHandler,
  )

  /** Open page context menu: position (client), 1-based page number and the point clicked on the page. */
  let pageMenu = $state<{ x: number; y: number; page: number; at: PageMenuPoint | null } | null>(null)
  /** The clipboard image read when the page menu opened (enables "Insert image"). */
  let menuImage = $state.raw<ClipboardImage | null>(null)
  /** Annotations on the app's clipboard when the page menu opened and still current (enables "Paste annotation"). */
  let menuAnnotations = $state(0)
  let menuToken = 0
  /** Text selected on a page when the page menu opened ("Explain selected text"); '' for none. */
  let menuText = ''
  function openPageMenu(page: number, x: number, y: number, at?: PageMenuPoint) {
    menuText = selectedPageText()
    pageMenu = { x, y, page: page + 1, at: at ?? null }
    menuImage = null
    menuAnnotations = 0
    const token = ++menuToken
    if (!at) return
    void readClipboardImage().then((img) => {
      if (token === menuToken && pageMenu) menuImage = img
    })
    void annotationClipboard.current(systemClipboard).then((current) => {
      if (token === menuToken && pageMenu && current) menuAnnotations = annotationClipboard.count
    })
  }
  function closePageMenu() {
    pageMenu = null
    menuImage = null
    menuAnnotations = 0
    menuToken++
  }

  /**
   * The selection actions of the page menu, when the right-click was on the
   * selection (the tool selected what was under the pointer): the selection
   * commands, which act on the active session.
   */
  function menuSelection(session: DocumentSession, page: number, at: PageMenuPoint | null): PageMenuSelection | undefined {
    if (!at?.onSelection) return undefined
    const count = pageFlatten(session, router.stateOf(session).selection, page).selected
    if (count === 0) return undefined
    return {
      count,
      duplicate: () => commands.execute('edit.duplicate'),
      copy: () => commands.execute('edit.copy'),
      cut: () => commands.execute('edit.cut'),
      restack: (how) => commands.execute(zOrderCommand(how)),
      canRestack: (how) => commands.canExecute(zOrderCommand(how)),
      flatten: () => commands.execute('edit.flatten'),
      delete: () => commands.execute('edit.delete'),
    }
  }

  /** "Generate explanation" in the page menu, while AI features are on. */
  function menuAi(session: DocumentSession): PageMenuAi | undefined {
    const prefs = settings.data.preferences
    if (!prefs.aiEnabled) return undefined
    const text = menuText
    return {
      busy: generationRuns.isActive(session.id),
      generate: (i) => startPageRegeneration(session, prefs, i),
      explainText: text ? (i) => startSelectionExplanation(session, prefs, { page: i, text }) : undefined,
    }
  }

  /** "Copy page" / "Paste page" of the page menu (the app's page clipboard, shared by all tabs). */
  function menuClipboard(session: DocumentSession): PageMenuClipboard {
    return {
      count: pageClipboard.count,
      copy: (i) => pageClipboard.copy(session, [i]),
      paste: (i) => pageClipboard.paste(session, i),
    }
  }

  /** The selection command that restacks `how`. */
  function zOrderCommand(how: ZOrder): string {
    return Z_ORDER_COMMANDS.find((c) => c.how === how)!.id
  }

  /**
   * "Insert image" and "Paste annotation" of the page menu: the image and the
   * annotations found at menu open (captured; closing the menu clears them),
   * pasted where the page was right-clicked.
   */
  function menuPaste(session: DocumentSession, page: number, at: PageMenuPoint | null): PageMenuPaste {
    const image = at ? menuImage : null
    return {
      image,
      insert: (img) => (at ? pasteImage(session, page, at, img) : undefined),
      annotations: at ? menuAnnotations : 0,
      pasteAnnotations: () => {
        if (at) pasteAnnotations(clipboardTarget(session), annotationClipboard, page - 1, at.vp, at.pdf)
      },
    }
  }

  /** "Insert image": pastes `img` where the page was right-clicked; selected if the select tool is active. */
  async function pasteImage(session: DocumentSession, page: number, at: PageMenuPoint, img: ClipboardImage) {
    const a = await insertImage(session, page - 1, at.pdf, at.vp, img, settings.data.author)
    if (activeTool.current?.def.type === 'select' && tabs.active === session) {
      router.stateOf(session).selection = [a.id]
    }
  }
  /** The system clipboard, and the copied annotations shared by Ctrl+C / X / V and the page menu. */
  const systemClipboard: SystemClipboard = {
    writeText: writeClipboardText,
    readText: readClipboardText,
    readImage: readClipboardImage,
  }
  const annotationClipboard = new AnnotationClipboard()

  /** A click on a page with the select tool: where Ctrl+V pastes next (see AnnotationClipboard.clickedAt). */
  function onPageClick(page: number, at: PageMenuPoint) {
    const session = tabs.active
    if (!session || activeTool.current?.def.type !== 'select') return
    annotationClipboard.clickedAt(session.id, page, at.pdf, pageRectOf(at.vp))
  }

  /** The pointer's last client position in the window (null once it left): where Ctrl+V pastes. Not reactive. */
  let pointerClient: Point | null = null
  function trackPointer(): () => void {
    const move = (e: PointerEvent) => (pointerClient = [e.clientX, e.clientY])
    const leave = () => (pointerClient = null)
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }

  /** Copy / cut / paste on the active tab: pastes land on the page under the pointer, else the visible page. */
  function clipboardTarget(session: DocumentSession): ClipboardTarget {
    const state = router.stateOf(session)
    return {
      session,
      state,
      pasteSpot: () => spotAt(state.frames, pointerClient, session.currentPage - 1),
      select: (ids) => {
        if (activeTool.current?.def.type === 'select') state.selection = ids
      },
      pasteImage: (spot, img) => {
        const at = spot.at ?? spot.vp.convertToPdfPoint(spot.vp.width / 2, spot.vp.height / 2)
        return pasteImage(session, spot.page + 1, { pdf: [at[0], at[1]], vp: spot.vp }, img)
      },
    }
  }

  /** The Document Builder replaces the viewer and toolbar while open (for the active tab). */
  let builderOpen = $state(false)
  $effect(() => {
    if (!tabs.active) builderOpen = false
  })

  function toggleBuilder() {
    if (builderOpen) return closeBuilder()
    tabs.active?.commitPendingEdit()
    closePageMenu()
    builderOpen = true
  }

  /** Back to the viewer, at `page` (1-based) if given. */
  function closeBuilder(page?: number) {
    builderOpen = false
    if (page !== undefined) tabs.active?.goToPage(page)
  }

  /** The merge page opened from the start screen (no document open); null when not shown. */
  let startMerge = $state.raw<MergeFiles | null>(null)
  function openStartMerge() {
    startMerge = new MergeFiles()
  }
  function closeStartMerge() {
    startMerge?.dispose()
    startMerge = null
  }
  // A document opened meanwhile (Ctrl+O) takes over the window.
  $effect(() => {
    if (tabs.active && startMerge) closeStartMerge()
  })

  /** A merge wrote `path`: open it in a tab (the builder or merge page closes). */
  function onMerged(path: string) {
    closeBuilder()
    closeStartMerge()
    void openFiles([path])
  }

  /** The toolbar shows once the persisted layout is loaded (no flash of defaults). */
  let settingsLoaded = $state(false)
  /** The settings dialog (gear button in the status bar, Ctrl+,). */
  // The user's changed shortcuts: read at each key press and by every tooltip.
  useShortcutOverrides(() => settings.data.preferences.shortcutOverrides)

  let settingsOpen = $state(false)
  /** The category Settings opens on; undefined: where the user left it. */
  let settingsCategory = $state<SettingsCategory | undefined>(undefined)

  /** Opens Settings, on `category` if given (F1 opens it on Shortcuts). */
  function openSettings(category?: SettingsCategory) {
    closePageMenu()
    settingsCategory = category
    settingsOpen = true
  }

  // Dark until the stored theme is loaded (the default); a change applies at once.
  const themeSync = createThemeSync(document.documentElement, () => settings.data.preferences.theme)
  $effect(() => themeSync.apply())
  // Page colours (Settings → Appearance): CSS on this attribute (with
  // data-theme for 'theme') filters the pages; nothing re-renders.
  $effect(() => {
    document.documentElement.dataset.pageColors = settings.data.preferences.pageColors
  })

  // Memory mode: a revealed highlight is covered again once the page or tab changes.
  $effect(() => {
    void tabs.active?.id
    void tabs.active?.currentPage
    untrack(() => annotationView.coverAll())
  })

  /** Where the toolbar sits (Settings → Toolbar position); the shell grid follows. */
  const toolbarPosition = $derived(settings.data.preferences.toolbarPosition)
  const building = $derived(!!((builderOpen && tabs.active) || (startMerge && !tabs.active)))
  /** The page thumbnail sidebar (F4, status bar): shown beside the viewer, never in fullscreen or the builder. */
  const thumbnailsOpen = $derived(settings.data.preferences.thumbnails)
  const sidebarShown = $derived(settingsLoaded && thumbnailsOpen && !!tabs.active && !building && !fullscreen.active)
  /** In fullscreen the toolbar is pinned beside the page, or shows over it at its edge (never in the builder). */
  const toolbarPinned = $derived(settings.data.preferences.fullscreenToolbar)
  const layout = $derived(
    shellLayout(toolbarPosition, { fullscreen: fullscreen.active, toolbar: toolbarPinned, building, sidebar: sidebarShown }),
  )
  let toolbarRegion = $state<HTMLElement>()
  $effect(() => {
    if (!fullscreen.active || toolbarPinned || building) return
    return fullscreenToolbar.start({ position: () => toolbarPosition, region: () => toolbarRegion })
  })

  /** The edge of the page area the revealed toolbar covers, if its scrollbar is there (see Viewer). */
  const toolbarCovers = $derived(
    fullscreenToolbar.revealed && !toolbarPinned && (toolbarPosition === 'right' || toolbarPosition === 'bottom')
      ? toolbarPosition
      : null,
  )

  /** Pins or unpins the toolbar in fullscreen; the page keeps its place in the resized page area. */
  function toggleToolbarPin() {
    const anchor = tabs.active?.anchorView()
    const pinned = !settings.data.preferences.fullscreenToolbar
    settings.setPreference('fullscreenToolbar', pinned)
    // The pointer is still on the pin: the toolbar goes once it leaves.
    if (!pinned) fullscreenToolbar.reveal()
    if (anchor) void restoreAfterResize(anchor)
  }

  // Moving the toolbar or opening/closing the sidebar resizes the page area
  // once, like resizing the window: keep the current page and zoom in place
  // across it. Runs before the DOM update, so the anchor is taken at the old size.
  let shownPosition: ToolbarPosition | undefined
  let shownThumbnails: boolean | undefined
  $effect.pre(() => {
    const position = toolbarPosition
    const open = thumbnailsOpen
    // Only a toggle that changes the page area (not in fullscreen or the builder, where it is hidden).
    const toggled =
      shownThumbnails !== undefined && open !== shownThumbnails && untrack(() => !building && !fullscreen.active)
    if ((shownPosition !== undefined && position !== shownPosition) || toggled) {
      const anchor = untrack(() => tabs.active?.anchorView())
      if (anchor) void restoreAfterResize(anchor)
    }
    shownPosition = position
    shownThumbnails = open
  })

  /** The sidebar's width while its edge is dragged (saved as a preference on release); null otherwise. */
  let sidebarDragWidth = $state<number | null>(null)
  const sidebarWidth = $derived(sidebarDragWidth ?? settings.data.preferences.thumbnailWidth)

  function resizeSidebar(width: number, done: boolean) {
    if (!done) {
      sidebarDragWidth = width
      return
    }
    sidebarDragWidth = null
    if (width !== settings.data.preferences.thumbnailWidth) settings.setPreference('thumbnailWidth', width)
  }

  function toggleThumbnails() {
    settings.setPreference('thumbnails', !settings.data.preferences.thumbnails)
  }

  /** A style edit from the selection bar's Style card, on the active tab. */
  function editStyle(afters: Annotation[]) {
    if (tabs.active) void editAnnotations(tabs.active, afters)
  }

  function closeActive() {
    if (tabs.activeId) return tabs.close(tabs.activeId)
  }

  /**
   * Reopens the most recently closed tab where it was in the strip, at the
   * page and zoom it was left at. Pressed again, the one closed before.
   */
  async function reopenClosedTab() {
    const t = closedTabs.take()
    if (!t) return
    const existing = tabs.findByPath(t.path)
    if (existing) {
      tabs.activeId = existing.id
      return
    }
    try {
      const s = await DocumentSession.open(t.path)
      if (t.view) s.initialView = t.view
      tabs.add(s, t.index)
      settings.addRecentFile(t.path)
    } catch (e) {
      console.error(`Failed to reopen ${t.path}`, e)
      toasts.show(openErrorMessage(e, t.path), 'error')
    }
  }

  $effect(() => {
    const title = tabs.active ? `${tabs.active.fileName} — JuliePDF` : 'JuliePDF'
    getCurrentWindow().setTitle(title).catch(console.error)
  })

  function onKeydown(e: KeyboardEvent) {
    handleAppKey(e, { tool: () => router.handler, keybindings, toSelect: () => activateSelectTool(settings) })
  }

  /**
   * Gets ready for the app to exit (window close, or installing the update
   * to version `updatingTo`): Save / Don't save / Cancel for the dirty tabs
   * (one prompt for all of them, confirmCloseAll, which waits for saves
   * still running), then the tabs to reopen next time, the window state and
   * settings are saved. False when the user cancelled (also when they
   * stopped waiting for a save that did not finish).
   */
  async function prepareToQuit(updatingTo?: string): Promise<boolean> {
    if (!(await confirmCloseAll(tabs.sessions))) return false
    // No write may still be running when the window goes (a tab closed earlier may have one).
    if (!(await savesSettled())) return false
    // Every tab was saved or its changes discarded: no snapshot is needed.
    await recovery.forgetAll()
    for (const s of tabs.sessions) rememberView(settings, s)
    settings.setOpenTabs(
      tabsToSave(tabs.sessions, tabs.activeId, settings.data.preferences.restoreTabs, updatingTo, settings.data.openTabs),
    )
    await rememberWindowState(settings)
    await settings.flush()
    return true
  }

  // New versions from GitHub (Settings → Check for updates).
  const updater = new Updater({
    check: checkRelease,
    ask: askToUpdate,
    progress: showUpdateProgress,
    quit: (version) => prepareToQuit(version),
    notify: (message, kind, action) => void toasts.show(message, kind, action),
  })
  /** The running version, for the settings dialog. */
  let appVersion = $state<string | null>(null)
  const updateControls: UpdateControls = {
    get version() {
      return appVersion
    },
    get checking() {
      return updater.checking
    },
    check: () => void updater.checkNow(),
  }

  /** Window close: closes the tabs and saves state (prepareToQuit), then the window. */
  function guardWindowClose(): () => void {
    const win = getCurrentWindow()
    let closing = false
    let disposed = false
    let unlisten: (() => void) | null = null
    void win
      .onCloseRequested(async (e) => {
        e.preventDefault()
        if (closing) return
        closing = true
        try {
          if (!(await prepareToQuit())) return
          await win.destroy()
        } finally {
          closing = false
        }
      })
      .then((un) => (disposed ? un() : (unlisten = un)))
    return () => {
      disposed = true
      unlisten?.()
    }
  }

  onMount(() => {
    // A file opened at launch waits for the settings: they hold its remembered view.
    const settingsReady = settings
      .load()
      // AI tools for a user who had AI on before they existed (once).
      .then(() => addAiToolsOnce(settings))
      .finally(() => (settingsLoaded = true))
    const disposeCloseGuard = guardWindowClose()
    const stopRouter = router.start()
    // Tool modules register at import time (before App mounts).
    const disposeToolShortcuts = registerToolShortcuts()
    const disposePageZoomGuard = guardPageZoom(window)
    const disposeBrowserGuard = guardBrowserBehavior(window)
    // A finger long-press opens the right-click menu under it, anywhere in the app.
    const disposeLongPress = trackLongPress(window, { penNear: () => penNear() })
    const openTab = async (path: string) => {
      const existing = tabs.findByPath(path)
      if (existing) tabs.activeId = existing.id
      else {
        const [s] = await Promise.all([DocumentSession.open(path), settingsReady])
        await restoreView(settings, s, pathExists)
        tabs.add(s)
      }
      // After the load, which would replace the list.
      await settingsReady
      settings.addRecentFile(path)
      return tabs.findByPath(path)
    }
    const versionReady = getVersion()
    // The tabs open at the last quit (Settings → Files → Restore tabs on
    // start, and always right after an update): the active one first, then
    // the rest in the background. Files opened at launch wait for the first.
    const firstRestored = Promise.all([settingsReady, versionReady])
      .then(([, version]) => {
        const saved = settings.takeOpenTabs()
        if (!saved || !shouldRestore(saved, settings.data.preferences.restoreTabs, version)) return
        // After an update each tab is back where it was; on a plain start
        // "Open files at" decides, as for any file opened again.
        const keepView = saved.afterUpdate === version || settings.data.preferences.reopenAt === 'last'
        return restoreTabs(saved, {
          open: async (tab, at, activate) => {
            if (tabs.findByPath(tab.path)) return false
            const s = await DocumentSession.open(tab.path)
            if (keepView && tab.view) s.initialView = tab.view
            return tabs.add(s, at, activate)
          },
          paths: () => tabs.sessions.map((s) => s.path),
          failed: (paths) => {
            const names = paths.map(fileNameOf).join(', ')
            toasts.show(paths.length === 1 ? `${names} could not be reopened` : `These files could not be reopened: ${names}`, 'warning')
          },
        }).firstShown
      })
      .catch((e) => console.error('Could not reopen the last tabs', e))
    const openUntitledTab = async (title?: string): Promise<DocumentSession> => {
      const path = await createBlankPdf()
      try {
        const s = await DocumentSession.open(path, { untitled: true, title: title ?? tabs.nextUntitledTitle() })
        tabs.add(s)
        return s
      } catch (e) {
        void removeBlankPdf(path).catch(() => {})
        throw e
      }
    }
    const disposeOpening = initFileOpening(async (path) => void (await openTab(path)), firstRestored)
    // Crash recovery: snapshots of dirty tabs (written off the drawing path),
    // and the snapshots a crashed run left, offered back.
    const pointer = trackPointerDown(window)
    recovery.busy = pointer.down
    const stopRecovery = recovery.watch(() => tabs.sessions)
    void restoreRecovered({
      list: listRecovery,
      stamp: fileStamp,
      readImage: readRecoveryImage,
      remove: deleteRecovery,
      ask: askToRestore,
      open: async (path) => {
        const s = await openTab(path)
        if (!s) throw new Error(`Could not open ${path}`)
        return s
      },
      openUntitled: (title) => openUntitledTab(title),
      removeTemp: removeBlankPdf,
      sweepTemp: sweepBlankPdfs,
      flush: (s) => recovery.flush(s),
    })
    // A few seconds in, off the startup path; not while developing (tauri dev).
    const cancelUpdateCheck = updater.scheduleStartupCheck(
      () => !import.meta.env.DEV && settingsLoaded && settings.data.preferences.checkUpdates,
    )
    versionReady
      .then((v) => (appVersion = v))
      .catch(console.error)
    let creatingBlank = false
    const newPdf = async () => {
      const empty = tabs.findEmptyUntitled()
      if (empty) {
        tabs.activeId = empty.id
        return
      }
      if (creatingBlank) return
      creatingBlank = true
      try {
        await openUntitledTab()
      } catch (e) {
        console.error('Failed to create a new PDF', e)
        toasts.show('Could not create a new PDF', 'error')
      } finally {
        creatingBlank = false
      }
    }
    const disposeAppCommands = registerAppCommands({
      newPdf: () => void newPdf(),
      open: pickAndOpen,
      settings: () => openSettings(),
      shortcuts: () => openSettings('shortcuts'),
      closeTab: () => void closeActive(),
      reopenClosedTab: () => void reopenClosedTab(),
      hasClosedTab: () => closedTabs.size > 0,
      nextTab: () => tabs.next(),
      prevTab: () => tabs.prev(),
      hasTab: () => tabs.active !== null,
      toggleThumbnails,
    })
    const disposeRecentFiles = registerRecentFilesCommand()
    // Off while the Document Builder covers the document: Home / End then
    // scroll the builder's page grid, and the hidden zoom stays as it is.
    const disposeView = registerViewCommands(() => (builderOpen ? null : tabs.active))
    const disposeAnnotationView = registerAnnotationViewCommands(() => tabs.active !== null)
    const stopFind = find.start()
    const disposeFind = registerFindCommands(find, () => tabs.active !== null)
    const disposeEdit = registerEditCommands(() => tabs.active)
    const disposeSave = registerSaveCommands(() => tabs.active)
    const disposePrint = registerPrintCommands(() => tabs.active)
    const selectionTarget = () => (tabs.active ? { session: tabs.active, state: router.stateOf(tabs.active) } : null)
    const disposeSelection = registerSelectionCommands(selectionTarget)
    // After the selection commands: Ctrl+B makes selected text boxes bold
    // and toggles the thumbnails only when no text box is selected.
    const disposeThumbnails = bindShortcut(keybindings, 'view.thumbnails')
    const disposeNudge = registerNudgeCommands(selectionTarget)
    const stopPointer = trackPointer()
    const disposeClipboard = registerClipboardCommands(
      () => (tabs.active ? clipboardTarget(tabs.active) : null),
      systemClipboard,
      annotationClipboard,
    )
    // After the selection commands: Escape deselects before it leaves fullscreen.
    const disposeFullscreen = registerFullscreenCommands()
    fullscreen.anchor = () => tabs.active?.anchorView() ?? null
    const stopFullscreenSync = fullscreen.start()
    return () => {
      cancelUpdateCheck()
      stopFullscreenSync()
      fullscreen.anchor = null
      disposeFullscreen()
      disposeClipboard()
      stopPointer()
      disposeNudge()
      disposeSelection()
      disposeSave()
      disposePrint()
      disposeCloseGuard()
      disposeToolShortcuts()
      stopRouter()
      disposeEdit()
      disposeView()
      disposeAnnotationView()
      disposeThumbnails()
      disposeFind()
      stopFind()
      themeSync.dispose()
      disposeRecentFiles()
      disposeAppCommands()
      disposeOpening()
      stopRecovery()
      pointer.dispose()
      disposePageZoomGuard()
      disposeBrowserGuard()
      disposeLongPress()
    }
  })
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet mergeTitle()}
  <h1 class="merge-title">Merge PDFs</h1>
{/snippet}

<div
  class="shell"
  class:fullscreen={fullscreen.active}
  class:building
  class:toolbar-pinned={toolbarPinned}
  class:toolbar-revealed={fullscreenToolbar.revealed}
  data-toolbar={toolbarPosition}
  style:grid-template-areas={layout.areas}
  style:grid-template-rows={layout.rows}
  style:grid-template-columns={layout.columns}
  style:--sidebar-w="{sidebarWidth}px"
>
  <div class="titlebar-region"><TitleBar /></div>
  <main class="viewer-region">
    {#if tabs.active && builderOpen}
      {#key tabs.active.id}
        <DocumentBuilder session={tabs.active} onclose={closeBuilder} onmerged={onMerged} />
      {/key}
    {:else if tabs.active}
      {#key tabs.active.id}
        <Viewer
          session={tabs.active}
          tool={router.handler}
          eraser={router.eraser}
          penEraser={router.penEraser}
          penLasso={router.penLasso}
          penGroup={router.penGroup}
          ontoolpress={() => router.dropPenSelection()}
          cursor={router.cursor}
          toolPreview={router.stateOf(tabs.active).preview}
          toolPagePreviews={router.stateOf(tabs.active).pagePreviews}
          toolLasso={router.stateOf(tabs.active).lasso}
          toolHidden={router.stateOf(tabs.active).hidden}
          toolTextEdit={router.stateOf(tabs.active).textEdit}
          toolSelection={router.stateOf(tabs.active).selection}
          crossDrag={router.stateOf(tabs.active).crossDrag}
          toolHint={router.stateOf(tabs.active).hint}
          frames={router.stateOf(tabs.active).frames}
          onpagemenu={openPageMenu}
          onpageclick={onPageClick}
          onstyle={editStyle}
          search={find.viewFor(tabs.active)}
          covered={toolbarCovers}
        />
      {/key}
    {:else if startMerge}
      <MergePage files={startMerge} heading={mergeTitle} onclose={closeStartMerge} onmerged={onMerged} />
    {:else}
      <EmptyState
        onOpen={pickAndOpen}
        onNew={() => void commands.execute('file.new')}
        onMerge={openStartMerge}
        recent={settings.data.recent}
        onOpenRecent={(path) => void openRecentFile(path, (p) => settings.removeRecentFile(p))}
        onRemoveRecent={(path) => settings.removeRecentFile(path)}
      />
    {/if}
  </main>
  {#if sidebarShown && tabs.active}
    <div class="sidebar-region">
      {#key tabs.active.id}
        <ThumbnailSidebar
          session={tabs.active}
          side={sidebarSide(toolbarPosition)}
          width={sidebarWidth}
          renderWidth={settings.data.preferences.thumbnailWidth}
          onresize={resizeSidebar}
        />
      {/key}
    </div>
  {/if}
  <aside class="toolbar-region" bind:this={toolbarRegion}>
    {#if settingsLoaded}
      <Toolbar
        pin={fullscreen.active ? { pinned: toolbarPinned, toggle: toggleToolbarPin } : undefined}
        onbusy={(busy) => (fullscreenToolbar.busy = busy)}
      />
    {/if}
  </aside>
  <div class="statusbar-region">
    <StatusBar
      session={tabs.active}
      {builderOpen}
      ontogglebuilder={toggleBuilder}
      thumbnailsOpen={sidebarShown}
      thumbnailsSide={sidebarSide(toolbarPosition)}
    />
  </div>
  <!-- Inside the shell (it is fixed-positioned) so it can sit above a bottom toolbar. -->
  <Toast />
</div>
<ConfirmClose />
<ConfirmDialog />
<!-- The AI chat dialog (copy & paste) loads only once a chat run asks something. -->
{#if chatDialog.pending}
  {#await import('./ai/ChatDialog.svelte') then { default: ChatDialog }}
    <ChatDialog />
  {/await}
{/if}
<RestorePrompt />
<UpdatePrompt />
{#if fullscreen.active}
  <FullscreenExit besideToolbar={toolbarPosition === 'right' && !building && (toolbarPinned || fullscreenToolbar.revealed)} />
{/if}
{#if settingsOpen}
  <SettingsDialog store={settings} updates={updateControls} category={settingsCategory} onclose={() => (settingsOpen = false)} />
{/if}
{#if pageMenu && tabs.active}
  <ContextMenu
    x={pageMenu.x}
    y={pageMenu.y}
    items={pageMenuItems(
      pageMenu.page,
      tabs.active,
      menuPaste(tabs.active, pageMenu.page, pageMenu.at),
      pageFlatten(tabs.active, router.stateOf(tabs.active).selection, pageMenu.page),
      menuSelection(tabs.active, pageMenu.page, pageMenu.at),
      menuAi(tabs.active),
      menuClipboard(tabs.active),
    )}
    onclose={closePageMenu}
  />
{/if}

<style>
  /* The grid's areas and tracks come from shellLayout (toolbar position, fullscreen, builder). */
  .shell {
    display: grid;
    height: 100vh;
    background: var(--bg);
  }
  /* Toasts stay clear of a toolbar at the bottom edge. */
  .shell[data-toolbar='bottom']:not(.fullscreen, .building),
  .shell[data-toolbar='bottom'].fullscreen:is(.toolbar-pinned, .toolbar-revealed):not(.building) {
    --toast-lift: var(--toolstrip-w);
  }
  /* Fullscreen: only the viewer remains, and the toolbar while pinned or revealed (the chrome stays mounted, just hidden). */
  .shell.fullscreen .titlebar-region,
  .shell.fullscreen:not(.toolbar-pinned, .toolbar-revealed) .toolbar-region,
  .shell.fullscreen .statusbar-region {
    display: none;
  }
  /*
   * Revealed, not pinned: over the page, which doesn't move. Above the
   * selection bar (20), below the "Leave fullscreen" button (22).
   */
  .shell.fullscreen.toolbar-revealed:not(.toolbar-pinned) .toolbar-region {
    position: fixed;
    z-index: 21;
    box-shadow: var(--shadow-soft);
    /* Ends without a transform: the toolbar's popups are fixed-positioned inside it. */
    animation: reveal 140ms ease-out;
  }
  .shell.toolbar-revealed[data-toolbar='right'] .toolbar-region {
    inset: 0 0 0 auto;
    width: var(--toolstrip-w);
    --from: 100%, 0;
  }
  .shell.toolbar-revealed[data-toolbar='left'] .toolbar-region {
    inset: 0 auto 0 0;
    width: var(--toolstrip-w);
    --from: -100%, 0;
  }
  .shell.toolbar-revealed[data-toolbar='top'] .toolbar-region {
    inset: 0 0 auto;
    height: var(--toolstrip-w);
    --from: 0, -100%;
  }
  .shell.toolbar-revealed[data-toolbar='bottom'] .toolbar-region {
    inset: auto 0 0;
    height: var(--toolstrip-w);
    --from: 0, 100%;
  }
  @keyframes reveal {
    from {
      transform: translate(var(--from));
    }
  }
  .titlebar-region {
    grid-area: title;
  }
  /* Document Builder: it takes the viewer's and the toolbar's place. */
  .shell.building .toolbar-region {
    display: none;
  }
  .merge-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-strong);
  }
  .viewer-region {
    grid-area: viewer;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .toolbar-region {
    grid-area: tools;
    min-width: 0;
    min-height: 0;
    background: var(--bg-deep);
  }
  /* A border on the side facing the page area. */
  .shell[data-toolbar='right'] .toolbar-region {
    border-left: 1px solid var(--border);
  }
  .shell[data-toolbar='left'] .toolbar-region {
    border-right: 1px solid var(--border);
  }
  .shell[data-toolbar='top'] .toolbar-region {
    border-bottom: 1px solid var(--border);
  }
  .shell[data-toolbar='bottom'] .toolbar-region {
    border-top: 1px solid var(--border);
  }
  .statusbar-region {
    grid-area: status;
  }
  .sidebar-region {
    grid-area: side;
    min-width: 0;
    min-height: 0;
  }
</style>

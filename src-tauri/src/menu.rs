//! The macOS menu bar, in place of Tauri's default one. Two differences
//! matter:
//!
//! - **Quit** (⌘Q) is an item of our own that closes the main window, so
//!   the app quits through the frontend's close flow (unsaved changes are
//!   asked about, the session and window placement saved), as it does when
//!   the window is closed. The default Quit ends the app without closing the
//!   window, which skips that flow.
//! - There is no **Close Window** item: its ⌘W is the app's "close tab".
//!
//! The Edit items stay: they are what makes ⌘C / ⌘V / ⌘Z work in text
//! fields. The page sees each key first, so the app's own shortcuts still
//! win where they apply.
//!
//! Quitting from the Dock or by logging out can't be stopped on macOS (tao
//! never asks); `commands::window::save_on_exit` keeps the window placement
//! then, and unsaved changes are left to the crash recovery snapshots.

use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime};

/// The id of our own Quit item.
const QUIT: &str = "quit";

/// The menu bar: the app menu, Edit and Window.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let name = app.package_info().name.clone();
    let quit = MenuItem::with_id(app, QUIT, format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    // Minimize and Zoom; no Close Window (⌘W closes the tab).
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &window])
}

/// Handles our own items (the predefined ones act by themselves).
pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    if event.id() == QUIT {
        quit(app);
    }
}

/// Closes the main window, which runs the frontend's close flow; the app
/// exits once the window is gone. Without a window there is nothing to save.
fn quit<R: Runtime>(app: &AppHandle<R>) {
    match app.get_webview_window("main") {
        Some(window) => {
            if let Err(e) = window.close() {
                eprintln!("Could not close the window to quit: {e}");
            }
        }
        None => app.exit(0),
    }
}

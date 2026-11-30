//! The main window reopens as it was last left: maximized or not, and its
//! normal (un-maximized) size and position. The frontend stores the state in
//! settings.json under `window` on close (from `window_state`); `restore`
//! applies it to the still hidden window at startup, then shows it.
//!
//! Fullscreen is never restored: while fullscreen, `window_state` reports the
//! placement the window had before it went fullscreen.
//!
//! Windows reads and sets the placement with Win32 (physical pixels). macOS
//! uses Tauri's window APIs and stores points, the unit of the Mac's global
//! screen space, which stays consistent across monitors with different
//! scale factors (physical pixels don't). The saved format is the same.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The window's placement: maximized or not, and its normal (un-maximized)
/// rectangle. On Windows as `GetWindowPlacement` reports it, in physical
/// pixels and workspace coordinates (screen coordinates offset by taskbars),
/// even while the window is maximized. On macOS the outer position and inner
/// size in points.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub maximized: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Smallest saved size taken as real; anything smaller is a broken file.
/// (The window's own minimum size is enforced by Windows anyway.)
const MIN_SIDE: i32 = 100;

impl WindowState {
    /// The `window` field of a settings.json value; `None` when absent or not
    /// a plausible state.
    pub fn from_settings(settings: &Value) -> Option<Self> {
        let s: Self = serde_json::from_value(settings.get("window")?.clone()).ok()?;
        (s.width >= MIN_SIDE && s.height >= MIN_SIDE).then_some(s)
    }
}

/// The last placement seen while not fullscreen: what `window_state` reports
/// while the window is fullscreen.
#[derive(Default)]
pub struct LastPlacement(pub Mutex<Option<WindowState>>);

/// Records the placement after the window moved or resized, unless it is
/// fullscreen (then the placement from before fullscreen is kept). One cheap
/// system call per event, nothing on the rendering path.
pub fn track(window: &tauri::Window, last: &LastPlacement) {
    if window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let mut last = last.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(s) = placement(window, *last) {
        *last = Some(s);
    }
}

/// The state to save on close: the current placement, or while fullscreen the
/// one from before fullscreen. `None` when it cannot be read.
#[tauri::command]
pub fn window_state(window: tauri::Window, last: tauri::State<'_, LastPlacement>) -> Option<WindowState> {
    track(&window, &last);
    *last.0.lock().unwrap_or_else(|e| e.into_inner())
}

/// `settings` (settings.json's content) with its `window` field set to `s`;
/// `None` when it isn't a settings object (never written by the frontend
/// yet: nothing to add a placement to).
#[cfg(any(target_os = "macos", test))]
fn settings_with_window(mut settings: Value, s: WindowState) -> Option<Value> {
    let window = serde_json::to_value(s).ok()?;
    settings.as_object_mut()?.insert("window".to_string(), window);
    Some(settings)
}

/// macOS: writes the last placement into settings.json as the app exits.
/// Quitting from the Dock or by logging out ends the app without closing
/// the window, so the frontend never saves it then (see `menu.rs`). After a
/// normal close it writes the placement the frontend just saved.
#[cfg(target_os = "macos")]
pub fn save_on_exit(app: &tauri::AppHandle) {
    use tauri::Manager;

    use super::settings::{load_from, save_to, settings_path};

    let Some(last) = *app.state::<LastPlacement>().0.lock().unwrap_or_else(|e| e.into_inner()) else {
        return;
    };
    let Ok(path) = settings_path(app) else { return };
    let Some(updated) = load_from(&path).ok().flatten().and_then(|v| settings_with_window(v, last)) else {
        return;
    };
    if let Err(e) = save_to(&path, &updated) {
        eprintln!("Could not save the window placement: {e}");
    }
}

/// Applies a saved state to the hidden window and shows it. Without one, or
/// when it is off-screen now (monitor unplugged, resolution changed), the
/// window opens at its default size, centred. Always shows the window.
pub fn restore(window: &tauri::WebviewWindow, saved: Option<WindowState>) {
    if !saved.is_some_and(|s| apply(window, s)) {
        let _ = window.center();
    }
    if let Err(e) = window.show() {
        eprintln!("Could not show the window: {e}");
    }
}

/// `_prev` (the last placement recorded) is not needed: Windows reports the
/// normal rectangle even while maximized.
#[cfg(windows)]
fn placement(window: &tauri::Window, _prev: Option<WindowState>) -> Option<WindowState> {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowPlacement, SW_SHOWMAXIMIZED, SW_SHOWMINIMIZED, WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
    };

    let hwnd = window.hwnd().ok()?;
    let mut wp = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
    // SAFETY: a valid window handle and a correctly sized struct.
    unsafe { GetWindowPlacement(hwnd, &mut wp) }.ok()?;
    let r = wp.rcNormalPosition;
    // Minimized (closed from the taskbar): what it restores to.
    let maximized = wp.showCmd == SW_SHOWMAXIMIZED.0 as u32
        || (wp.showCmd == SW_SHOWMINIMIZED.0 as u32 && wp.flags.contains(WPF_RESTORETOMAXIMIZED));
    Some(WindowState { maximized, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top })
}

/// macOS: the outer position and inner size in points. Tauri reports only
/// the current frame, so while the window is zoomed (maximized) the normal
/// rectangle is the one recorded before (see [`keep_normal_rect`]).
#[cfg(not(windows))]
fn placement(window: &tauri::Window, prev: Option<WindowState>) -> Option<WindowState> {
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    let current = WindowState {
        maximized: window.is_maximized().unwrap_or(false),
        x: pos.x.round() as i32,
        y: pos.y.round() as i32,
        width: size.width.round() as i32,
        height: size.height.round() as i32,
    };
    Some(keep_normal_rect(prev, current))
}

/// The placement to record: `current`, but while maximized with the normal
/// rectangle of `prev` (the frame of a zoomed window is the screen, not
/// what it un-zooms to). Opened maximized with nothing before: the frame.
#[cfg(any(not(windows), test))]
fn keep_normal_rect(prev: Option<WindowState>, current: WindowState) -> WindowState {
    match prev {
        Some(p) if current.maximized => WindowState { maximized: true, ..p },
        _ => current,
    }
}

/// Sets the normal rectangle while the window is still hidden, then maximizes
/// it if it was: tao keeps a hidden window hidden and shows it maximized on
/// `show`, so it never opens small first. False when off-screen or failed.
#[cfg(windows)]
fn apply(window: &tauri::WebviewWindow, s: WindowState) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{SW_HIDE, SetWindowPlacement, WINDOWPLACEMENT};

    let rect = RECT { left: s.x, top: s.y, right: s.x + s.width, bottom: s.y + s.height };
    if !on_screen(&rect) {
        return false;
    }
    let Ok(hwnd) = window.hwnd() else { return false };
    let wp = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        showCmd: SW_HIDE.0 as u32,
        rcNormalPosition: rect,
        ..Default::default()
    };
    // SAFETY: a valid window handle and a correctly sized struct.
    if let Err(e) = unsafe { SetWindowPlacement(hwnd, &wp) } {
        eprintln!("Could not restore the window placement: {e}");
        return false;
    }
    if s.maximized {
        let _ = window.maximize();
    }
    true
}

/// macOS: sets the size and position (points) while the window is still
/// hidden, then zooms it if it was maximized. False when off-screen or failed.
#[cfg(not(windows))]
fn apply(window: &tauri::WebviewWindow, s: WindowState) -> bool {
    use tauri::{LogicalPosition, LogicalSize};

    // The monitors' rectangles in points: each converted with its own scale.
    let monitors: Vec<Rect> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let pos = m.position().to_logical::<f64>(m.scale_factor());
            let size = m.size().to_logical::<f64>(m.scale_factor());
            Rect { x: pos.x, y: pos.y, width: size.width, height: size.height }
        })
        .collect();
    if !title_bar_on_a_monitor(&s, &monitors) {
        return false;
    }
    let sized = window.set_size(LogicalSize::new(f64::from(s.width), f64::from(s.height)));
    let placed = window.set_position(LogicalPosition::new(f64::from(s.x), f64::from(s.y)));
    if let Err(e) = sized.and(placed) {
        eprintln!("Could not restore the window placement: {e}");
        return false;
    }
    if s.maximized {
        let _ = window.maximize();
    }
    true
}

/// A rectangle in points (a monitor's, on macOS).
#[cfg(any(not(windows), test))]
#[derive(Debug, Clone, Copy)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Whether the top strip of the saved window (where the title bar is, to
/// grab it) overlaps one of `monitors` by a usable amount: at least 32
/// points across and some of its height.
#[cfg(any(not(windows), test))]
fn title_bar_on_a_monitor(s: &WindowState, monitors: &[Rect]) -> bool {
    const STRIP: f64 = 32.0;
    let (left, top) = (f64::from(s.x), f64::from(s.y));
    let right = left + f64::from(s.width);
    monitors.iter().any(|m| {
        let across = right.min(m.x + m.width) - left.max(m.x);
        let down = (top + STRIP).min(m.y + m.height) - top.max(m.y);
        across >= STRIP && down > 0.0
    })
}

/// Whether the top strip of the window (where the title bar is, to grab it)
/// is on a monitor. Workspace and screen coordinates differ by at most a
/// taskbar, which this check tolerates.
#[cfg(windows)]
fn on_screen(rect: &windows::Win32::Foundation::RECT) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONULL, MonitorFromRect};

    let strip = RECT { bottom: rect.top + 32, ..*rect };
    // SAFETY: a plain rectangle lookup.
    !unsafe { MonitorFromRect(&strip, MONITOR_DEFAULTTONULL) }.is_invalid()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_window_field() {
        let v = json!({ "version": 2, "window": { "maximized": true, "x": -8, "y": 20, "width": 1400, "height": 900 } });
        assert_eq!(
            WindowState::from_settings(&v),
            Some(WindowState { maximized: true, x: -8, y: 20, width: 1400, height: 900 })
        );
    }

    #[test]
    fn missing_or_broken_window_field_is_none() {
        for v in [
            json!({ "version": 2 }),
            json!({ "window": null }),
            json!({ "window": "big" }),
            json!({ "window": { "maximized": true } }),
            json!({ "window": { "maximized": false, "x": 0, "y": 0, "width": 1.5, "height": 800 } }),
            json!({ "window": { "maximized": false, "x": 0, "y": 0, "width": 0, "height": 800 } }),
            json!({ "window": { "maximized": false, "x": 0, "y": 0, "width": 1280, "height": -5 } }),
        ] {
            assert_eq!(WindowState::from_settings(&v), None, "{v}");
        }
    }

    const fn state(maximized: bool, x: i32, y: i32, width: i32, height: i32) -> WindowState {
        WindowState { maximized, x, y, width, height }
    }

    #[test]
    fn a_zoomed_window_keeps_the_rectangle_it_unzooms_to() {
        let normal = state(false, 200, 100, 1200, 800);
        let zoomed = state(true, 0, 25, 1728, 1080);
        assert_eq!(keep_normal_rect(Some(normal), zoomed), state(true, 200, 100, 1200, 800));
        // Un-zoomed again: the current frame.
        assert_eq!(keep_normal_rect(Some(zoomed), normal), normal);
        // Opened zoomed with nothing recorded: the frame is all there is.
        assert_eq!(keep_normal_rect(None, zoomed), zoomed);
    }

    /// A built-in 1728×1117 pt display with a 1920×1080 pt one to its left
    /// (negative x, as macOS places a display left of the main one).
    const MONITORS: [Rect; 2] = [
        Rect { x: 0.0, y: 0.0, width: 1728.0, height: 1117.0 },
        Rect { x: -1920.0, y: -200.0, width: 1920.0, height: 1080.0 },
    ];

    #[test]
    fn a_window_whose_title_bar_is_on_a_monitor_is_restored() {
        assert!(title_bar_on_a_monitor(&state(false, 200, 100, 1200, 800), &MONITORS));
        // On the second display.
        assert!(title_bar_on_a_monitor(&state(false, -1500, -100, 1200, 800), &MONITORS));
        // Mostly off the right edge, but enough of the title bar to grab.
        assert!(title_bar_on_a_monitor(&state(false, 1600, 100, 1200, 800), &MONITORS));
    }

    #[test]
    fn a_window_left_on_an_unplugged_monitor_opens_centred() {
        // Where the second display was, with only the built-in one left.
        assert!(!title_bar_on_a_monitor(&state(false, -1500, -100, 1200, 800), &MONITORS[..1]));
        // Title bar above every screen, though the window reaches down onto one.
        assert!(!title_bar_on_a_monitor(&state(false, 200, -400, 1200, 800), &MONITORS[..1]));
        // Only a sliver (under 32 pt) of the title bar on screen.
        assert!(!title_bar_on_a_monitor(&state(false, 1710, 100, 1200, 800), &MONITORS[..1]));
        assert!(!title_bar_on_a_monitor(&state(false, 200, 100, 1200, 800), &[]));
    }

    #[test]
    fn the_exit_save_sets_only_the_window_field() {
        let settings = json!({ "version": 2, "author": "J", "window": { "maximized": false, "x": 0, "y": 0, "width": 800, "height": 600 } });
        let s = state(true, 200, 100, 1200, 800);
        let updated = settings_with_window(settings, s).unwrap();
        assert_eq!(updated["author"], "J");
        assert_eq!(updated["version"], 2);
        assert_eq!(WindowState::from_settings(&updated), Some(s));
        // A file that isn't a settings object gets nothing added.
        assert_eq!(settings_with_window(json!("broken"), s), None);
        assert_eq!(settings_with_window(json!(null), s), None);
    }

    /// The command's JSON is what the frontend stores and `from_settings` reads.
    #[test]
    fn serializes_as_the_frontend_stores_it() {
        let s = WindowState { maximized: false, x: 10, y: 20, width: 1280, height: 800 };
        let v = serde_json::to_value(s).unwrap();
        assert_eq!(v, json!({ "maximized": false, "x": 10, "y": 20, "width": 1280, "height": 800 }));
        assert_eq!(WindowState::from_settings(&json!({ "window": v })), Some(s));
    }
}

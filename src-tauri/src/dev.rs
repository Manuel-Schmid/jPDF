//! Test builds (`tauri dev`) run next to the installed app: they have an
//! identifier of their own, and with it their own single-instance lock,
//! settings, recovery files and webview data. Not compiled into real builds.

use std::path::Path;

use tauri::Manager;

use crate::commands::settings::{load_from, save_to, settings_path};
use crate::error::AppError;

const SUFFIX: &str = ".dev";

/// Must be applied before the app is built: everything derives from it then.
pub fn own_identity<R: tauri::Runtime>(mut context: tauri::Context<R>) -> tauri::Context<R> {
    context.config_mut().identifier.push_str(SUFFIX);
    context
}

/// The first test build starts with the installed app's settings.
pub fn copy_installed_settings(app: &tauri::AppHandle) {
    let result = settings_path(app).and_then(|own| {
        let installed = app.config().identifier.trim_end_matches(SUFFIX);
        let dir = app.path().config_dir().map_err(|e| AppError::Io(e.to_string()))?;
        match own.file_name() {
            Some(name) => seed_settings(&dir.join(installed).join(name), &own),
            None => Ok(()),
        }
    });
    if let Err(e) = result {
        eprintln!("Could not copy the installed app's settings: {e}");
    }
}

/// Leaves the open tabs out: both apps would have the same PDFs open and
/// could save over each other.
fn seed_settings(installed: &Path, own: &Path) -> Result<(), AppError> {
    if own.exists() {
        return Ok(());
    }
    let Some(mut settings) = load_from(installed)? else { return Ok(()) };
    if let Some(fields) = settings.as_object_mut() {
        fields.remove("openTabs");
    }
    save_to(own, &settings)
}

/// Marks the taskbar icon. Called on page load because Windows ignores the
/// badge until the window has its taskbar button.
#[cfg(windows)]
pub fn badge_taskbar_icon(webview: &tauri::Webview, _: &tauri::webview::PageLoadPayload<'_>) {
    let badge = tauri::include_image!("./icons/dev-badge.png");
    if let Err(e) = webview.window().set_overlay_icon(Some(badge)) {
        eprintln!("Could not set the taskbar badge: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn copies_settings_once_without_the_open_tabs() {
        let dir = tempfile::tempdir().unwrap();
        let installed = dir.path().join("app/settings.json");
        let own = dir.path().join("app.dev/settings.json");

        seed_settings(&installed, &own).unwrap();
        assert!(!own.exists(), "nothing to copy yet");

        let original = json!({ "author": "Ü", "openTabs": ["a.pdf"] });
        save_to(&installed, &original).unwrap();
        seed_settings(&installed, &own).unwrap();
        assert_eq!(load_from(&own).unwrap(), Some(json!({ "author": "Ü" })));
        assert_eq!(load_from(&installed).unwrap(), Some(original));

        save_to(&installed, &json!({ "author": "changed" })).unwrap();
        seed_settings(&installed, &own).unwrap();
        assert_eq!(load_from(&own).unwrap(), Some(json!({ "author": "Ü" })));
    }
}

//! Finishing an update. On Windows the NSIS installer ends the app itself
//! (the updater exits as it starts the installer). On macOS the updater
//! replaces the `.app` bundle while the old version keeps running, so the
//! frontend asks for a restart once the install is done. Uses Tauri's own
//! restart, so no process plugin (and no extra permission) is needed.

/// Ends the app and starts it again from its bundle, now the new version.
/// The frontend calls it only after the tabs were closed like on exit.
#[tauri::command]
pub fn restart_app(app: tauri::AppHandle) {
    app.restart()
}

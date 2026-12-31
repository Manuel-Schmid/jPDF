use std::io::Write;
use std::path::Path;

use serde_json::Value;
use tauri::Manager;

use super::files::blocking;
use crate::error::AppError;

const FILE_NAME: &str = "settings.json";

fn io_err(path: &Path, e: std::io::Error) -> AppError {
    AppError::Io(format!("{}: {e}", path.display()))
}

/// Missing or unparseable file yields `None`; the frontend falls back to defaults.
/// An unparseable one is kept as `*.broken`, as the next save replaces it.
pub fn load_from(path: &Path) -> Result<Option<Value>, AppError> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_err(path, e)),
    };
    match serde_json::from_str(&text) {
        Ok(v) => Ok(Some(v)),
        Err(e) => {
            eprintln!("settings: ignoring unparseable {}: {e}", path.display());
            let _ = std::fs::copy(path, path.with_extension("broken"));
            Ok(None)
        }
    }
}

/// Writes a temp file in the same directory, then renames it over the target.
/// The data is flushed first: after a power cut the rename may be on disk
/// without it, which would leave an empty file.
pub fn save_to(path: &Path, value: &Value) -> Result<(), AppError> {
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(dir).map_err(|e| io_err(dir, e))?;
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(value).map_err(|e| AppError::Io(e.to_string()))?;
    std::fs::File::create(&tmp)
        .and_then(|mut f| f.write_all(text.as_bytes()).and_then(|()| f.sync_all()))
        .map_err(|e| io_err(&tmp, e))?;
    std::fs::rename(&tmp, path).map_err(|e| io_err(path, e))
}

pub(crate) fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, AppError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Io(e.to_string()))?;
    Ok(dir.join(FILE_NAME))
}

#[tauri::command]
pub fn load_settings(app: tauri::AppHandle) -> Result<Option<Value>, AppError> {
    load_from(&settings_path(&app)?)
}

/// Keeps a settings file of a later version (JuliePDF was downgraded) as
/// `settings.v<n>.json` before the first save replaces it: this version could
/// not read it and started from the defaults.
fn keep_later_version(path: &Path, value: &Value) {
    let version = |v: &Value| v.get("version").and_then(Value::as_u64);
    let Ok(Some(old)) = load_from(path) else { return };
    if let (Some(was), Some(now)) = (version(&old), version(value))
        && was > now
    {
        let _ = std::fs::copy(path, path.with_extension(format!("v{was}.json")));
    }
}

/// Off the main thread: the flush can take a moment on a slow disk.
#[tauri::command]
pub async fn save_settings(app: tauri::AppHandle, value: Value) -> Result<(), AppError> {
    let path = settings_path(&app)?;
    blocking(move || {
        // Only the first save of a run can meet another version's file.
        static FIRST: std::sync::Once = std::sync::Once::new();
        FIRST.call_once(|| keep_later_version(&path, &value));
        save_to(&path, &value)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("juliepdf-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn save_then_load_roundtrips() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("nested").join(FILE_NAME);
        let v = serde_json::json!({ "version": 1, "author": "Ü", "toolbar": [] });
        save_to(&path, &v).unwrap();
        assert_eq!(load_from(&path).unwrap(), Some(v));
        assert!(!path.with_extension("json.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_or_corrupt_is_none() {
        let dir = temp_dir("corrupt");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        assert_eq!(load_from(&path).unwrap(), None);
        std::fs::write(&path, "{nope").unwrap();
        assert_eq!(load_from(&path).unwrap(), None);
        // Kept for the user: the next save replaces settings.json.
        assert_eq!(std::fs::read_to_string(dir.join("settings.broken")).unwrap(), "{nope");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_later_versions_file_is_kept() {
        let dir = temp_dir("later");
        let path = dir.join(FILE_NAME);
        let later = serde_json::json!({ "version": 9, "toolbar": ["new"] });
        save_to(&path, &later).unwrap();
        keep_later_version(&path, &serde_json::json!({ "version": 9 }));
        assert!(!dir.join("settings.v9.json").exists());
        keep_later_version(&path, &serde_json::json!({ "version": 3 }));
        assert_eq!(load_from(&dir.join("settings.v9.json")).unwrap(), Some(later));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The file's shape and versioning belong to the frontend: whatever it
    /// writes (preferences included) comes back unchanged, and a save replaces
    /// the previous file completely.
    #[test]
    fn save_overwrites_and_keeps_preferences() {
        let dir = temp_dir("overwrite");
        let path = dir.join(FILE_NAME);
        save_to(&path, &serde_json::json!({ "version": 1, "toolbar": [], "old": true })).unwrap();
        let v2 = serde_json::json!({ "version": 2, "toolbar": [], "preferences": { "theme": "light" } });
        save_to(&path, &v2).unwrap();
        assert_eq!(load_from(&path).unwrap(), Some(v2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// An unreadable file is an error (the frontend logs it and uses defaults).
    #[test]
    fn unreadable_is_an_error() {
        let dir = temp_dir("unreadable");
        let path = dir.join(FILE_NAME);
        std::fs::create_dir_all(&path).unwrap();
        assert!(load_from(&path).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

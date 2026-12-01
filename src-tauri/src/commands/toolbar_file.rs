//! Toolbar files (#243): a `.jpdftoolbar` file holds one toolbar share code
//! (`jpdf1:…`) and a trailing newline. The frontend encodes and decodes the
//! code (with all its checks); these two commands only move the text in and
//! out of the file the user picked, so there is no general file API.

use std::io::Read;
use std::path::Path;

use crate::error::AppError;

/// The frontend's `MAX_CODE_LENGTH` plus room for line breaks and spaces a
/// text editor may add. A bigger file is not read at all.
pub const MAX_FILE_BYTES: u64 = 20_000 + 1_024;

fn io_err(path: &Path, e: std::io::Error) -> AppError {
    match e.kind() {
        std::io::ErrorKind::NotFound => AppError::NotFound(path.display().to_string()),
        std::io::ErrorKind::PermissionDenied => AppError::Locked(path.display().to_string()),
        _ => AppError::Io(format!("{}: {e}", path.display())),
    }
}

/// Writes `code` and one trailing newline to `path`, replacing the file.
pub fn write_to(path: &Path, code: &str) -> Result<(), AppError> {
    std::fs::write(path, format!("{}\n", code.trim_end())).map_err(|e| io_err(path, e))
}

/// The file's text; `None` when it is too big or not UTF-8 text, so it
/// cannot be a toolbar code (the frontend says so, as for a pasted one).
pub fn read_from(path: &Path) -> Result<Option<String>, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io_err(path, e))?;
    let len = file.metadata().map_err(|e| io_err(path, e))?.len();
    if len > MAX_FILE_BYTES {
        return Ok(None);
    }
    // Capped again while reading: the file may grow after the size check.
    let mut bytes = Vec::with_capacity(len as usize);
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| io_err(path, e))?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Ok(None);
    }
    Ok(String::from_utf8(bytes).ok())
}

#[tauri::command]
pub fn write_toolbar_file(path: String, code: String) -> Result<(), AppError> {
    write_to(Path::new(&path), &code)
}

#[tauri::command]
pub fn read_toolbar_file(path: String) -> Result<Option<String>, AppError> {
    read_from(Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("juliepdf-toolbar-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn write_then_read_roundtrips_with_one_trailing_newline() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("JuliePDF toolbar.jpdftoolbar");
        write_to(&path, "jpdf1:abc_-\n\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "jpdf1:abc_-\n");
        assert_eq!(read_from(&path).unwrap().as_deref(), Some("jpdf1:abc_-\n"));
        // Saving again replaces the file.
        write_to(&path, "jpdf1:xyz").unwrap();
        assert_eq!(read_from(&path).unwrap().as_deref(), Some("jpdf1:xyz\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_over_the_limit_is_not_read() {
        let dir = temp_dir("limit");
        let path = dir.join("big.jpdftoolbar");
        std::fs::write(&path, "a".repeat(MAX_FILE_BYTES as usize)).unwrap();
        assert_eq!(read_from(&path).unwrap().map(|t| t.len()), Some(MAX_FILE_BYTES as usize));
        std::fs::write(&path, "a".repeat(MAX_FILE_BYTES as usize + 1)).unwrap();
        assert_eq!(read_from(&path).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn binary_content_is_not_text() {
        let dir = temp_dir("binary");
        let path = dir.join("bin.jpdftoolbar");
        std::fs::write(&path, [0xff, 0xfe, 0x00, 0x9f]).unwrap();
        assert_eq!(read_from(&path).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_file_is_not_found() {
        let dir = temp_dir("missing");
        assert!(matches!(read_from(&dir.join("gone.jpdftoolbar")), Err(AppError::NotFound(_))));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

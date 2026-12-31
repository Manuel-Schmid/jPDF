use std::collections::{HashMap, HashSet};
use std::ffi::{OsStr, OsString};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Serialize;
use tauri::State;

use crate::error::AppError;
use super::page_sources::PageSourceStore;
use crate::pdf::dto::{AnnotationDto, DeleteRef, DocumentData, ExplanationDto, PageOrder, PageSources, PageSpec};
use crate::pdf::export::without_annotations_from;
use crate::pdf::load_document;
use crate::pdf::merge::merge_loaded;
use crate::pdf::writer::{A4_HEIGHT, A4_WIDTH, blank_pdf, write_incremental_from};

/// Windows ERROR_SHARING_VIOLATION: file is open in another process.
const SHARING_VIOLATION: i32 = 32;

/// Whether `e` is one of the Windows error `codes`. Always false elsewhere:
/// the same numbers are other errors there (on Unix 32 is EPIPE, 33 EDOM).
fn is_windows_error(e: &io::Error, codes: &[i32]) -> bool {
    cfg!(windows) && e.raw_os_error().is_some_and(|c| codes.contains(&c))
}

/// PDFs to open that arrived before the frontend could take them: the
/// command line at startup (Windows) and files macOS hands over while the
/// app is starting (Finder, Dock). The frontend takes them once
/// (`get_launch_files`); files opened after that are handed back by
/// `deliver` for the caller to emit as `open-files`. One lock decides
/// between the two, so a file arriving during startup is never lost.
#[derive(Default)]
pub struct LaunchFiles(Mutex<Launch>);

#[derive(Default)]
struct Launch {
    files: Vec<String>,
    /// The frontend has taken the launch files and listens for `open-files`.
    taken: bool,
}

impl LaunchFiles {
    pub fn new(files: Vec<String>) -> LaunchFiles {
        LaunchFiles(Mutex::new(Launch { files, taken: false }))
    }

    /// The files waiting for the frontend; later ones come from `deliver`.
    pub fn take(&self) -> Vec<String> {
        let mut l = self.0.lock().unwrap_or_else(|e| e.into_inner());
        l.taken = true;
        std::mem::take(&mut l.files)
    }

    /// Files opened while the app runs. Queued with the launch files (None)
    /// until the frontend has taken those; afterwards returned for the caller
    /// to emit. None for no files.
    pub fn deliver(&self, files: Vec<String>) -> Option<Vec<String>> {
        if files.is_empty() {
            return None;
        }
        let mut l = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if l.taken {
            return Some(files);
        }
        l.files.extend(files);
        None
    }
}

pub fn pdf_args<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter()
        .filter(|a| a.to_lowercase().ends_with(".pdf"))
        .collect()
}

/// The PDFs the app was started with. An update from 1.4.9 or older restarts
/// the app with the path it was once opened with, unquoted, so one with
/// spaces arrives in pieces: relative paths that don't exist are skipped
/// (Windows passes a full path for an opened file).
pub fn startup_files<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    let mut files = pdf_args(args);
    files.retain(|f| Path::new(f).is_absolute() || Path::new(f).exists());
    let cwd = std::env::current_dir().unwrap_or_default();
    absolute_in(files, &cwd)
}

/// `files` as full paths, relative ones taken from the folder `cwd` the
/// command was given in: the app keeps paths (recent files, open tabs) for
/// later runs, which start elsewhere.
pub fn absolute_in(files: Vec<String>, cwd: &Path) -> Vec<String> {
    let absolute = |f: String| {
        if Path::new(&f).is_absolute() {
            return f;
        }
        std::path::absolute(cwd.join(&f)).map_or(f, |p| p.to_string_lossy().into_owned())
    };
    files.into_iter().map(absolute).collect()
}

/// The local `.pdf` files among `urls` (macOS hands opened files over as
/// `file://` URLs, percent-encoded), as paths; other schemes and files are
/// skipped.
pub fn pdf_paths(urls: &[tauri::Url]) -> Vec<String> {
    let paths = urls
        .iter()
        .filter(|u| u.scheme() == "file")
        .filter_map(|u| u.to_file_path().ok())
        .map(|p| p.to_string_lossy().into_owned());
    pdf_args(paths)
}

pub fn read_file(path: &str) -> Result<Vec<u8>, AppError> {
    std::fs::read(path).map_err(|e| {
        let msg = format!("{path}: {e}");
        if is_windows_error(&e, &[SHARING_VIOLATION]) {
            return AppError::Locked(msg);
        }
        match e.kind() {
            io::ErrorKind::NotFound => AppError::NotFound(msg),
            io::ErrorKind::PermissionDenied => AppError::Locked(msg),
            _ => AppError::Io(msg),
        }
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub refs: HashMap<String, String>,
}

/// Windows ERROR_LOCK_VIOLATION: part of the file is locked by another process.
const LOCK_VIOLATION: i32 = 33;

fn write_error(target: &Path, e: io::Error) -> AppError {
    let msg = format!("{}: {e}", target.display());
    let denied = e.kind() == io::ErrorKind::PermissionDenied
        || is_windows_error(&e, &[SHARING_VIOLATION, LOCK_VIOLATION]);
    if !denied {
        return AppError::Io(msg);
    }
    let read_only = std::fs::metadata(target).is_ok_and(|m| m.permissions().readonly());
    if read_only { AppError::ReadOnly(msg) } else { AppError::Locked(msg) }
}

/// Appends the annotation changes to `source` and atomically replaces `target`
/// (temp file in the target's directory, flushed, then renamed over it). On any
/// error `target` is left untouched.
pub fn save_to_path(
    source: &Path,
    target: &Path,
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
) -> Result<SaveResult, AppError> {
    save_to_path_with_pages(source, target, upserts, deletes, None)
}

/// `save_to_path` that also writes a page plan (see `write_incremental_with_pages`).
pub fn save_to_path_with_pages(
    source: &Path,
    target: &Path,
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
) -> Result<SaveResult, AppError> {
    save_to_path_ordered(source, target, upserts, deletes, pages, &[])
}

/// `save_to_path_with_pages` that also writes the z-order of reordered pages
/// (see `write_incremental_ordered`).
pub fn save_to_path_ordered(
    source: &Path,
    target: &Path,
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
) -> Result<SaveResult, AppError> {
    save_to_path_with_explanations(source, target, upserts, deletes, pages, orders, None)
}

/// `save_to_path_ordered` that also sets the pages' explanations (see
/// `write_incremental_with_explanations`).
pub fn save_to_path_with_explanations(
    source: &Path,
    target: &Path,
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
    explanations: Option<&[Option<ExplanationDto>]>,
) -> Result<SaveResult, AppError> {
    save_to_path_from(source, target, upserts, deletes, pages, orders, explanations, None, &PageSources::new())
}

/// `save_to_path_with_explanations` that also sets the pages' bookmark flags
/// (`None`: left as they are), and whose page plan may have pages pasted
/// from other documents, imported from `sources`.
#[allow(clippy::too_many_arguments)]
pub fn save_to_path_from(
    source: &Path,
    target: &Path,
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
    explanations: Option<&[Option<ExplanationDto>]>,
    bookmarks: Option<&[bool]>,
    sources: &PageSources,
) -> Result<SaveResult, AppError> {
    let original = read_file(&source.to_string_lossy())?;
    let (bytes, refs) =
        write_incremental_from(&original, upserts, deletes, pages, orders, explanations, bookmarks, sources)?;
    write_atomic(target, &bytes)?;
    Ok(SaveResult { refs })
}

/// Atomically replaces `target` with `bytes`: temp file in the target's
/// directory, flushed, then renamed over it. On any error `target` is left untouched.
/// A read-only `target` is refused on every platform: Windows won't rename
/// over it, but macOS checks only the directory and would replace it (and
/// drop its read-only flag), so this checks the flag itself first.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if std::fs::metadata(target).is_ok_and(|m| m.permissions().readonly()) {
        return Err(write_error(target, io::ErrorKind::PermissionDenied.into()));
    }
    let dir = match target.parent() {
        Some(d) if !d.as_os_str().is_empty() => d,
        _ => Path::new("."),
    };
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| write_error(target, e))?;
    tmp.write_all(bytes).map_err(|e| write_error(target, e))?;
    #[cfg(unix)]
    tmp.as_file().set_permissions(mode_for(target)).map_err(|e| write_error(target, e))?;
    tmp.as_file().sync_all().map_err(|e| write_error(target, e))?;
    tmp.persist(target).map_err(|e| write_error(target, e.error))?;
    Ok(())
}

/// The permissions for the file that replaces `target`: those it has, or the
/// usual ones (readable by everyone) for a new file. A temp file starts out
/// private to its owner, which saving must not turn a shared PDF into.
#[cfg(unix)]
fn mode_for(target: &Path) -> std::fs::Permissions {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(target).map_or_else(|_| PermissionsExt::from_mode(0o644), |m| m.permissions())
}

/// `e` with its message prefixed by the name of the file it is about (the
/// merge page reports which file could not be merged).
fn about_file(path: &Path, e: AppError) -> AppError {
    let name = path.file_name().map_or_else(|| path.display().to_string(), |n| n.to_string_lossy().into_owned());
    match e {
        AppError::Encrypted(m) => AppError::Encrypted(format!("{name}: {m}")),
        AppError::InvalidPdf(m) => AppError::InvalidPdf(format!("{name}: {m}")),
        other => other,
    }
}

/// Merges the PDFs at `sources` in order into a new file at `target`. Every
/// source is read before the atomic write, so `target` may be one of them.
pub fn merge_to_path(sources: &[&Path], target: &Path) -> Result<(), AppError> {
    let docs = sources
        .iter()
        .map(|p| read_file(&p.to_string_lossy()).and_then(|b| load_document(&b)).map_err(|e| about_file(p, e)))
        .collect::<Result<Vec<_>, _>>()?;
    write_atomic(target, &merge_loaded(docs)?)
}

/// Writes a copy of `source` without annotations to `target` (see
/// `pdf::export`), with the pending `flattened` annotations burned in and the
/// page plan `pages` applied if given. `source` is read before the atomic
/// write and never changed.
pub fn export_to_path(
    source: &Path,
    target: &Path,
    flattened: &[AnnotationDto],
    pages: Option<&[PageSpec]>,
) -> Result<(), AppError> {
    export_to_path_from(source, target, flattened, pages, &PageSources::new())
}

/// `export_to_path` whose page plan may have pages pasted from other
/// documents, imported from `sources`.
pub fn export_to_path_from(
    source: &Path,
    target: &Path,
    flattened: &[AnnotationDto],
    pages: Option<&[PageSpec]>,
    sources: &PageSources,
) -> Result<(), AppError> {
    let original = read_file(&source.to_string_lossy())?;
    write_atomic(target, &without_annotations_from(&original, flattened, pages, sources)?)
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Io(e.to_string()))?
}

#[tauri::command]
pub async fn open_pdf(path: String) -> Result<tauri::ipc::Response, AppError> {
    blocking(move || read_file(&path).map(tauri::ipc::Response::new)).await
}

// One argument per field the frontend sends, plus the page sources.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn save_pdf(
    source_path: String,
    target_path: String,
    upserts: Vec<AnnotationDto>,
    deletes: Vec<DeleteRef>,
    pages: Option<Vec<PageSpec>>,
    orders: Option<Vec<PageOrder>>,
    explanations: Option<Vec<Option<ExplanationDto>>>,
    bookmarks: Option<Vec<bool>>,
    page_sources: State<'_, PageSourceStore>,
) -> Result<SaveResult, AppError> {
    let sources = page_sources.for_plan(pages.as_deref())?;
    blocking(move || {
        save_to_path_from(
            Path::new(&source_path),
            Path::new(&target_path),
            &upserts,
            &deletes,
            pages.as_deref(),
            orders.as_deref().unwrap_or_default(),
            explanations.as_deref(),
            bookmarks.as_deref(),
            &sources,
        )
    })
    .await
}

#[tauri::command]
pub async fn merge_pdfs(paths: Vec<String>, target_path: String) -> Result<(), AppError> {
    blocking(move || {
        let sources: Vec<&Path> = paths.iter().map(Path::new).collect();
        merge_to_path(&sources, Path::new(&target_path))
    })
    .await
}

#[tauri::command]
pub async fn export_without_annotations(
    source_path: String,
    target_path: String,
    flattened: Vec<AnnotationDto>,
    pages: Option<Vec<PageSpec>>,
    page_sources: State<'_, PageSourceStore>,
) -> Result<(), AppError> {
    let sources = page_sources.for_plan(pages.as_deref())?;
    blocking(move || {
        export_to_path_from(Path::new(&source_path), Path::new(&target_path), &flattened, pages.as_deref(), &sources)
    })
    .await
}

/// The file's JuliePDF-managed annotations and page explanations.
#[tauri::command]
pub async fn read_document(path: String) -> Result<DocumentData, AppError> {
    blocking(move || crate::pdf::reader::read_document(&read_file(&path)?)).await
}

/// Whether something exists at `path`; true when that cannot be determined
/// (callers use it to avoid overwriting a file nobody confirmed replacing).
pub fn path_exists_blocking(path: &Path) -> bool {
    path.try_exists().unwrap_or(true)
}

#[tauri::command]
pub async fn path_exists(path: String) -> Result<bool, AppError> {
    blocking(move || Ok(path_exists_blocking(Path::new(&path)))).await
}

/// Temp PDFs created for untitled tabs, tracked so only our own temp files are
/// removed when saved under a real name, closed, or when the app exits.
pub struct UntitledFiles {
    paths: Mutex<HashSet<PathBuf>>,
    /// When this run started: temp files last written before it are not ours.
    started: SystemTime,
}

impl Default for UntitledFiles {
    fn default() -> Self {
        UntitledFiles { paths: Mutex::default(), started: SystemTime::now() }
    }
}

impl UntitledFiles {
    pub fn track(&self, path: PathBuf) {
        self.paths.lock().unwrap_or_else(|e| e.into_inner()).insert(path);
    }

    /// The file names of the temp files this run tracks.
    fn names(&self) -> Vec<OsString> {
        let paths = self.paths.lock().unwrap_or_else(|e| e.into_inner());
        paths.iter().filter_map(|p| p.file_name().map(OsString::from)).collect()
    }

    /// Deletes `path` if it is one of ours; whether it was.
    pub fn remove(&self, path: &Path) -> bool {
        let ours = self.paths.lock().unwrap_or_else(|e| e.into_inner()).remove(path);
        if ours {
            let _ = std::fs::remove_file(path);
        }
        ours
    }

    pub fn remove_all(&self) {
        let paths: Vec<PathBuf> = self.paths.lock().unwrap_or_else(|e| e.into_inner()).drain().collect();
        for p in paths {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// Test builds (`tauri dev`) share the temp folder with the installed app but
/// not its recovery files (see dev.rs): a prefix of their own keeps each
/// app's sweep (`sweep_blank_pdfs`) away from the other's temp files.
const BLANK_PREFIX: &str = if cfg!(dev) { "juliepdf-dev-new-" } else { "juliepdf-new-" };

/// Writes a minimal one-page A4 blank PDF into `dir` under a fresh UUID name.
pub fn create_blank_file_in(dir: &Path) -> Result<PathBuf, AppError> {
    let bytes = blank_pdf(A4_WIDTH, A4_HEIGHT)?;
    let path = dir.join(format!("{BLANK_PREFIX}{}.pdf", uuid::Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| write_error(&path, e))?;
    file.write_all(&bytes).map_err(|e| write_error(&path, e))?;
    Ok(path)
}

#[tauri::command]
pub async fn create_blank_pdf(state: State<'_, UntitledFiles>) -> Result<String, AppError> {
    let path = blocking(|| create_blank_file_in(&std::env::temp_dir())).await?;
    state.track(path.clone());
    Ok(path.to_string_lossy().into_owned())
}

/// Writes `bytes` to a temp file named like a blank PDF (so it is cleaned up
/// like one) and returns its path.
pub fn write_temp_copy_in(dir: &Path, bytes: &[u8]) -> Result<PathBuf, AppError> {
    let path = dir.join(format!("{BLANK_PREFIX}{}.pdf", uuid::Uuid::new_v4()));
    write_atomic(&path, bytes)?;
    Ok(path)
}

/// Writes an open document's bytes (the raw request body) to a temp file, to
/// save it from when its own file is gone (moved, deleted, its drive
/// unplugged). The frontend removes it with `remove_blank_pdf`.
#[tauri::command]
pub async fn write_temp_copy(request: tauri::ipc::Request<'_>, state: State<'_, UntitledFiles>) -> Result<String, AppError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Io("write_temp_copy expects the document's bytes".into()));
    };
    let bytes = bytes.clone();
    let path = blocking(move || write_temp_copy_in(&std::env::temp_dir(), &bytes)).await?;
    state.track(path.clone());
    Ok(path.to_string_lossy().into_owned())
}

/// Whether `name` is a file name `create_blank_file_in` gives a blank PDF
/// (`juliepdf-new-<uuid>.pdf`).
fn is_blank_name(name: &OsStr) -> bool {
    name.to_str()
        .and_then(|n| n.strip_prefix(BLANK_PREFIX)?.strip_suffix(".pdf"))
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
}

/// Whether `path` is named like a blank PDF `create_blank_file_in(dir)` writes
/// (directly in `dir`).
fn is_blank_file_in(path: &Path, dir: &Path) -> bool {
    path.parent() == Some(dir) && path.file_name().is_some_and(is_blank_name)
}

/// Deletes the blank PDFs in `dir` that earlier runs left behind: those last
/// written before `before` (this run's are newer) whose file name is not in
/// `keep`. Returns how many were deleted. Only names are read, and the
/// metadata of the few that match.
pub fn sweep_blank_files_in(dir: &Path, keep: &HashSet<OsString>, before: SystemTime) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !is_blank_name(&name) || keep.contains(&name) {
            continue;
        }
        let old = entry.metadata().and_then(|m| m.modified()).is_ok_and(|m| m < before);
        if old && std::fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Deletes the temp PDFs of untitled tabs that a crashed run left behind and
/// nothing uses any more: an untitled tab without edits has no recovery
/// snapshot, so nothing else would ever delete its file. `keep` are the paths
/// the recovery snapshots refer to; this run's own files are kept too.
#[tauri::command]
pub async fn sweep_blank_pdfs(keep: Vec<String>, state: State<'_, UntitledFiles>) -> Result<usize, AppError> {
    let mut keep: HashSet<OsString> =
        keep.iter().filter_map(|p| Path::new(p).file_name().map(OsString::from)).collect();
    keep.extend(state.names());
    let before = state.started;
    blocking(move || Ok(sweep_blank_files_in(&std::env::temp_dir(), &keep, before))).await
}

/// Removes an untitled tab's temp PDF: one this run tracks, or one a crashed
/// run left behind (restored or dropped from crash recovery), which nothing
/// tracks any more. Any other file is left alone.
#[tauri::command]
pub fn remove_blank_pdf(path: String, state: State<'_, UntitledFiles>) {
    let path = Path::new(&path);
    if !state.remove(path) && is_blank_file_in(path, &std::env::temp_dir()) {
        let _ = std::fs::remove_file(path);
    }
}

#[tauri::command]
pub fn get_launch_files(state: State<LaunchFiles>) -> Vec<String> {
    state.take()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn saving_keeps_the_permissions_of_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("a.pdf");
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        write_atomic(&target, b"new").unwrap();
        assert_eq!(mode(&target), 0o644);
        std::fs::set_permissions(&target, PermissionsExt::from_mode(0o664)).unwrap();
        write_atomic(&target, b"again").unwrap();
        assert_eq!(mode(&target), 0o664);
    }

    #[test]
    fn relative_paths_are_taken_from_the_folder_of_the_command() {
        let dir = std::env::temp_dir();
        let full = dir.join("b.pdf").to_string_lossy().into_owned();
        let files = absolute_in(vec!["a.pdf".into(), full.clone()], &dir);
        assert_eq!(files, [dir.join("a.pdf").to_string_lossy().into_owned(), full]);
    }

    #[test]
    fn a_temp_copy_is_cleaned_up_like_a_blank_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let path = write_temp_copy_in(dir.path(), b"%PDF-1.4").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"%PDF-1.4");
        assert!(is_blank_file_in(&path, dir.path()));
    }

    #[test]
    fn sharing_and_lock_violations_count_only_on_windows() {
        let sharing = io::Error::from_raw_os_error(SHARING_VIOLATION);
        let lock = io::Error::from_raw_os_error(LOCK_VIOLATION);
        assert_eq!(is_windows_error(&sharing, &[SHARING_VIOLATION]), cfg!(windows));
        assert_eq!(is_windows_error(&lock, &[SHARING_VIOLATION, LOCK_VIOLATION]), cfg!(windows));
        assert!(!is_windows_error(&lock, &[SHARING_VIOLATION]));
        assert!(!is_windows_error(&io::Error::other("no os code"), &[SHARING_VIOLATION]));
    }

    #[test]
    fn open_pdf_missing_file_returns_not_found() {
        let err = read_file("Z:/definitely/not/here.pdf").unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }

    #[test]
    fn read_file_returns_bytes() {
        let p = std::env::temp_dir().join("juliepdf_read_file_test.pdf");
        std::fs::write(&p, b"%PDF-1.7 test").unwrap();
        let bytes = read_file(p.to_str().unwrap()).unwrap();
        std::fs::remove_file(&p).ok();
        assert_eq!(bytes, b"%PDF-1.7 test");
    }

    #[test]
    fn path_exists_reports_files() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.pdf");
        assert!(!path_exists_blocking(&p));
        std::fs::write(&p, b"x").unwrap();
        assert!(path_exists_blocking(&p));
    }

    /// What an update from 1.4.9 or older starts the app with when it was
    /// opened with `T:\One Drive - Uni\a b.pdf`: the quotes are gone.
    #[test]
    fn startup_files_skips_the_pieces_of_a_split_path() {
        let split = [r"T:\One", "Drive", "-", r"Uni\a", "b.pdf"].map(String::from);
        assert!(startup_files(split).is_empty());
    }

    /// Full paths are kept even when missing: that is reported to the user.
    #[test]
    fn startup_files_keeps_full_paths() {
        let dir = tempfile::tempdir().unwrap();
        let gone = dir.path().join("gone file.pdf").to_string_lossy().into_owned();
        assert_eq!(startup_files([gone.clone(), "x.txt".into()]), [gone]);
    }

    #[test]
    fn pdf_args_filters_case_insensitively() {
        let got = pdf_args(["app.exe".into(), "a.PDF".into(), "b.txt".into(), "c.pdf".into()]);
        assert_eq!(got, vec!["a.PDF", "c.pdf"]);
    }

    #[test]
    fn launch_files_taken_once() {
        let l = LaunchFiles::new(vec!["a.pdf".into()]);
        assert_eq!(l.take(), vec!["a.pdf"]);
        assert!(l.take().is_empty());
    }

    #[test]
    fn files_opened_before_the_frontend_asked_join_the_launch_files() {
        let l = LaunchFiles::new(vec!["a.pdf".into()]);
        assert_eq!(l.deliver(vec!["b.pdf".into()]), None);
        assert_eq!(l.take(), vec!["a.pdf", "b.pdf"]);
    }

    #[test]
    fn files_opened_after_the_frontend_asked_are_handed_back_to_emit() {
        let l = LaunchFiles::default();
        assert!(l.take().is_empty());
        assert_eq!(l.deliver(vec!["c.pdf".into()]), Some(vec!["c.pdf".to_string()]));
        // Nothing is queued once taken.
        assert!(l.take().is_empty());
        assert_eq!(l.deliver(vec![]), None);
    }

    #[test]
    fn pdf_paths_from_file_urls() {
        let dir = tempfile::tempdir().unwrap();
        // A space and a non-ASCII letter are percent-encoded in the URL.
        let pdf = dir.path().join("My Notes ä.PDF");
        let txt = dir.path().join("notes.txt");
        let urls = [
            tauri::Url::from_file_path(&pdf).unwrap(),
            tauri::Url::from_file_path(&txt).unwrap(),
            tauri::Url::parse("https://example.com/a.pdf").unwrap(),
        ];
        assert_eq!(pdf_paths(&urls), vec![pdf.to_string_lossy().into_owned()]);
    }

    #[test]
    fn untitled_files_tracks_and_removes_only_its_own_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let temp_a = create_blank_file_in(dir.path()).unwrap();
        let temp_b = create_blank_file_in(dir.path()).unwrap();
        let foreign = dir.path().join("user.pdf");
        std::fs::write(&foreign, b"%PDF-1.4").unwrap();

        let tracked = UntitledFiles::default();
        tracked.track(temp_a.clone());
        tracked.track(temp_b.clone());

        assert!(temp_a.exists() && temp_b.exists());
        tracked.remove(&foreign);
        assert!(foreign.exists(), "untracked files must not be deleted");

        tracked.remove(&temp_a);
        assert!(!temp_a.exists());
        assert!(temp_b.exists());

        tracked.remove_all();
        assert!(!temp_b.exists());
    }

    #[test]
    fn only_blank_pdf_names_in_the_temp_dir_count_as_left_behind() {
        let dir = tempfile::tempdir().unwrap();
        let blank = create_blank_file_in(dir.path()).unwrap();
        assert!(is_blank_file_in(&blank, dir.path()));
        let other = tempfile::tempdir().unwrap();
        assert!(!is_blank_file_in(&blank, other.path()), "only directly in the temp dir");
        assert!(!is_blank_file_in(&dir.path().join("user.pdf"), dir.path()));
        assert!(!is_blank_file_in(&dir.path().join(format!("{BLANK_PREFIX}notes.pdf")), dir.path()));
        let uuid_named = format!("{BLANK_PREFIX}{}.txt", uuid::Uuid::new_v4());
        assert!(!is_blank_file_in(&dir.path().join(uuid_named), dir.path()));
    }

    #[test]
    fn sweep_deletes_blank_pdfs_left_behind_but_not_kept_newer_or_other_files() {
        use std::time::Duration;
        let dir = tempfile::tempdir().unwrap();
        let left = create_blank_file_in(dir.path()).unwrap();
        let in_snapshot = create_blank_file_in(dir.path()).unwrap();
        let user = dir.path().join("user.pdf");
        std::fs::write(&user, b"%PDF-1.4").unwrap();
        let look_alike = dir.path().join(format!("{BLANK_PREFIX}notes.pdf"));
        std::fs::write(&look_alike, b"%PDF-1.4").unwrap();
        let keep = HashSet::from([in_snapshot.file_name().unwrap().to_owned()]);

        // A run that started before the files were written: they are its own.
        let earlier = SystemTime::now() - Duration::from_secs(60);
        assert_eq!(sweep_blank_files_in(dir.path(), &keep, earlier), 0);
        assert!(left.exists());

        // A later run: only the file no snapshot refers to goes.
        let later = SystemTime::now() + Duration::from_secs(60);
        assert_eq!(sweep_blank_files_in(dir.path(), &keep, later), 1);
        assert!(!left.exists());
        assert!(in_snapshot.exists() && user.exists() && look_alike.exists());

        assert_eq!(sweep_blank_files_in(&dir.path().join("missing"), &keep, later), 0);
    }

    #[test]
    fn untitled_files_names_its_tracked_files() {
        let tracked = UntitledFiles::default();
        tracked.track(PathBuf::from("dir").join("a.pdf"));
        assert_eq!(tracked.names(), vec![OsString::from("a.pdf")]);
    }
}

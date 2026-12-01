//! Page sources: snapshots of files pages were copied from (the page
//! clipboard), so a page pasted into another document saves as it was
//! copied even after its document changed or closed. They are kept in memory
//! for the life of the app; the frontend takes one per loaded document.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tauri::State;

use super::files::{blocking, read_file};
use crate::error::AppError;
use crate::pdf::dto::{PageSources, PageSpec};

#[derive(Default)]
pub struct PageSourceStore(Mutex<Store>);

#[derive(Default)]
struct Store {
    next: u64,
    files: HashMap<String, Arc<Vec<u8>>>,
}

impl PageSourceStore {
    /// Keeps `bytes` as a new page source; returns its id.
    pub fn add(&self, bytes: Vec<u8>) -> String {
        let mut s = self.0.lock().unwrap_or_else(|e| e.into_inner());
        s.next += 1;
        let id = format!("src{}", s.next);
        s.files.insert(id.clone(), Arc::new(bytes));
        id
    }

    pub fn get(&self, id: &str) -> Option<Arc<Vec<u8>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).files.get(id).cloned()
    }

    /// The page sources the foreign pages of `plan` come from; an error when
    /// one is unknown.
    pub fn for_plan(&self, plan: Option<&[PageSpec]>) -> Result<PageSources, AppError> {
        let mut out = PageSources::new();
        for spec in plan.unwrap_or_default() {
            if let PageSpec::Foreign { file, .. } = spec
                && !out.contains_key(file)
            {
                let bytes = self.get(file).ok_or_else(|| {
                    AppError::InvalidPdf("the document a pasted page came from is no longer available".into())
                })?;
                out.insert(file.clone(), bytes);
            }
        }
        Ok(out)
    }
}

/// Reads the file at `path` and keeps it as a page source; returns its id.
#[tauri::command]
pub async fn snapshot_page_source(path: String, store: State<'_, PageSourceStore>) -> Result<String, AppError> {
    let bytes = blocking(move || read_file(&path)).await?;
    Ok(store.add(bytes))
}

/// The bytes of page source `file` (for pdf.js to show its pages).
#[tauri::command]
pub fn page_source_bytes(file: String, store: State<'_, PageSourceStore>) -> Result<tauri::ipc::Response, AppError> {
    let bytes = store
        .get(&file)
        .ok_or_else(|| AppError::NotFound(format!("page source {file}")))?;
    Ok(tauri::ipc::Response::new(bytes.as_ref().clone()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_sources_are_the_ones_its_foreign_pages_use() {
        let store = PageSourceStore::default();
        let a = store.add(b"a".to_vec());
        let b = store.add(b"b".to_vec());
        assert_ne!(a, b);
        let plan = [
            PageSpec::Source { index: 0, rotate: 0 },
            PageSpec::Foreign { file: b.clone(), index: 0, rotate: 0 },
            PageSpec::Foreign { file: b.clone(), index: 1, rotate: 0 },
        ];
        let sources = store.for_plan(Some(&plan)).unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[&b].as_slice(), b"b");
        assert!(store.for_plan(None).unwrap().is_empty());
    }

    #[test]
    fn unknown_sources_fail() {
        let store = PageSourceStore::default();
        let plan = [PageSpec::Foreign { file: "src9".into(), index: 0, rotate: 0 }];
        assert!(matches!(store.for_plan(Some(&plan)), Err(AppError::InvalidPdf(_))));
    }
}

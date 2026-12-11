//! Printing the open document with its annotations (#68).
//!
//! The backend builds the document as a save would write it (unsaved
//! annotation and page changes included) in memory: nothing is written to
//! disk and the file itself is never changed. The frontend draws the copy's
//! pages for print and opens the print dialog through `print_window`, the
//! webview's own print (WebView2's dialog on Windows, the native print panel
//! on macOS), so no print engine or other dependency is needed.

use std::path::Path;

use tauri::State;

use super::files::{blocking, read_file};
use super::page_sources::PageSourceStore;
use crate::error::AppError;
use crate::pdf::dto::{AnnotationDto, DeleteRef, PageOrder, PageSources, PageSpec};
use crate::pdf::writer::write_incremental_from;

/// The bytes a save of `source` with these changes would write (see
/// `save_to_path_from`), without writing them anywhere.
pub fn print_copy_from(
    source: &Path,
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
    sources: &PageSources,
) -> Result<Vec<u8>, AppError> {
    let original = read_file(&source.to_string_lossy())?;
    Ok(write_incremental_from(&original, upserts, deletes, pages, orders, None, None, sources)?.0)
}

#[tauri::command]
pub async fn print_copy(
    source_path: String,
    upserts: Vec<AnnotationDto>,
    deletes: Vec<DeleteRef>,
    pages: Option<Vec<PageSpec>>,
    orders: Option<Vec<PageOrder>>,
    page_sources: State<'_, PageSourceStore>,
) -> Result<tauri::ipc::Response, AppError> {
    let sources = page_sources.for_plan(pages.as_deref())?;
    blocking(move || {
        print_copy_from(
            Path::new(&source_path),
            &upserts,
            &deletes,
            pages.as_deref(),
            orders.as_deref().unwrap_or_default(),
            &sources,
        )
        .map(tauri::ipc::Response::new)
    })
    .await
}

/// Opens the print dialog for what the window shows (the frontend has put
/// the pages to print in place). Synchronous, so it runs on the main thread,
/// where macOS runs the print panel.
#[tauri::command]
pub fn print_window(webview: tauri::Webview) -> Result<(), AppError> {
    webview.print().map_err(|e| AppError::Io(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pdf::dto::{Blend, Common, InkRole};
    use crate::pdf::reader::read_annotations;

    fn ink() -> AnnotationDto {
        AnnotationDto::Ink {
            common: Common {
                id: "a".into(),
                page: 0,
                source_ref: None,
                modified_at: "2026-12-01T10:00:00Z".into(),
                author: "JuliePDF".into(),
                flattened: false,
            },
            strokes: vec![vec![[100.0, 200.0], [150.0, 250.0]]],
            color: [1.0, 0.0, 0.0],
            width: 2.0,
            opacity: 1.0,
            blend: Blend::Normal,
            role: InkRole::Pen,
            pressure: None,
        }
    }

    /// A one-page PDF without annotations.
    fn blank_pdf() -> Vec<u8> {
        use lopdf::{Document, Object, dictionary};
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages_id });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![Object::Reference(page_id)],
                "Count" => 1,
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            }),
        );
        let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog_id);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    #[test]
    fn print_copy_holds_unsaved_annotations_and_leaves_the_file_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.pdf");
        let original = blank_pdf();
        std::fs::write(&path, &original).unwrap();

        let copy = print_copy_from(&path, &[ink()], &[], None, &[], &PageSources::new()).unwrap();

        let annots = read_annotations(&copy).unwrap();
        assert_eq!(annots.len(), 1);
        assert!(matches!(annots[0], AnnotationDto::Ink { .. }));
        assert_eq!(std::fs::read(&path).unwrap(), original);
    }

    #[test]
    fn print_copy_of_a_missing_file_is_not_found() {
        let err = print_copy_from(Path::new("Z:/not/here.pdf"), &[], &[], None, &[], &PageSources::new()).unwrap_err();
        assert!(matches!(err, AppError::NotFound(_)));
    }
}

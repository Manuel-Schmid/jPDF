// Saving pipeline: annotation DTOs, appearance streams, the incremental writer
// and the annotation reader.
pub mod appearance;
mod date;
pub mod dto;
pub mod explanations;
pub mod export;
pub mod fmt;
pub mod image;
mod import;
pub mod merge;
pub mod reader;
pub mod symbols;
pub mod winansi;
pub mod writer;

use std::collections::{HashMap, HashSet};

use lopdf::{Dictionary, Document, Object, ObjectId, decode_text_string};

use crate::error::AppError;

/// Highest object number a file's `/Size` is believed to announce (PDF
/// readers support 8,388,607 objects, ISO 32000-1, Annex C).
const MAX_OBJECT_NUMBER: u32 = 1 << 30;
/// Highest number of an object that leaves room for new ones above it.
const MAX_USED_NUMBER: u32 = u32::MAX - (1 << 24);

/// Loads a PDF, mapping encryption to `Encrypted` and anything unparseable to `InvalidPdf`.
/// Documents that open with the empty user password still count as encrypted: an
/// incremental update would have to re-encrypt, which this app does not do.
pub(crate) fn load_document(bytes: &[u8]) -> Result<Document, AppError> {
    match Document::load_mem(bytes) {
        Ok(doc) if doc.was_encrypted() || doc.is_encrypted() => {
            Err(AppError::Encrypted("the PDF is encrypted".into()))
        }
        Ok(mut doc) => {
            // New objects are numbered from the highest number in use, which
            // a damaged file can put next to the end of the range, where
            // lopdf panics: go by the objects there are instead.
            if doc.max_id > MAX_OBJECT_NUMBER {
                doc.max_id = doc.objects.keys().next_back().map_or(0, |id| id.0);
                if doc.max_id > MAX_USED_NUMBER {
                    return Err(AppError::InvalidPdf("the object numbers are too large".into()));
                }
            }
            Ok(doc)
        }
        Err(
            lopdf::Error::Decryption(_)
            | lopdf::Error::InvalidPassword
            | lopdf::Error::UnsupportedSecurityHandler(_)
            | lopdf::Error::AlreadyEncrypted,
        ) => Err(AppError::Encrypted("the PDF is encrypted".into())),
        Err(e) => Err(AppError::InvalidPdf(e.to_string())),
    }
}

/// pdf.js annotation id format: `"12R"` for generation 0, `"12R3"` otherwise.
pub(crate) fn format_source_ref((num, generation): ObjectId) -> String {
    if generation == 0 { format!("{num}R") } else { format!("{num}R{generation}") }
}

pub(crate) fn parse_source_ref(s: &str) -> Option<ObjectId> {
    let (num, generation) = s.split_once('R')?;
    let num: u32 = num.parse().ok()?;
    let generation: u16 = if generation.is_empty() { 0 } else { generation.parse().ok()? };
    (num > 0).then_some((num, generation))
}

/// The object number of a page that has none (its dictionary is written inline
/// in the page tree): it keeps its place, but cannot be changed.
const NO_OBJECT: ObjectId = (0, 0);

/// The pages in order, found as pdf.js finds them (the app shows its pages,
/// and annotations refer to them by index): a node with `/Kids` leads on
/// unless it is a `/Page`, anything else is a page, whatever `/Type` says or
/// lacks. Each `/Pages` node is followed once, so a tree that contains itself
/// ends. A kid that cannot be read keeps its place as a page.
pub(crate) fn page_ids(doc: &Document) -> Vec<ObjectId> {
    fn kids<'a>(doc: &'a Document, d: &'a Dictionary) -> Option<&'a Vec<Object>> {
        if d.has_type(b"Page") {
            return None;
        }
        d.get_deref(b"Kids", doc).and_then(Object::as_array).ok()
    }
    let Some(root) = doc.catalog().and_then(|c| c.get(b"Pages")).and_then(Object::as_reference).ok() else {
        return Vec::new();
    };
    let root = Object::Reference(root);
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut todo: Vec<&Object> = vec![&root];
    while let Some(node) = todo.pop() {
        let (id, dict) = match node {
            Object::Reference(id) => (*id, doc.get_dictionary(*id).ok()),
            Object::Dictionary(d) => (NO_OBJECT, Some(d)),
            _ => continue,
        };
        match dict.and_then(|d| kids(doc, d)) {
            Some(kids) if id == NO_OBJECT || seen.insert(id) => todo.extend(kids.iter().rev()),
            Some(_) => {}
            None => out.push(id),
        }
    }
    out
}

/// Annotation objects in reading order as `(page index, object id)`: each
/// page's `/Annots` references, an object listed more than once (twice in one
/// array, or on several pages) only the first time. Inline dictionaries are
/// skipped (they cannot be addressed by ref).
pub(crate) fn annotation_refs(doc: &Document) -> Vec<(usize, ObjectId)> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for (index, page_id) in page_ids(doc).into_iter().enumerate() {
        let Ok(page) = doc.get_dictionary(page_id) else {
            continue;
        };
        let Ok(annots) = page.get_deref(b"Annots", doc).and_then(Object::as_array) else {
            continue;
        };
        for id in annots.iter().filter_map(|o| o.as_reference().ok()) {
            if seen.insert(id) {
                out.push((index, id));
            }
        }
    }
    out
}

/// An annotation's non-empty `/NM`.
pub(crate) fn annotation_nm(doc: &Document, d: &Dictionary) -> Option<String> {
    let o = d.get(b"NM").ok()?;
    let o = doc.dereference(o).map(|(_, o)| o).unwrap_or(o);
    decode_text_string(o).ok().filter(|s| !s.is_empty())
}

/// For every `/NM`, the first annotation object (in `annotation_refs` order)
/// carrying it. Later carriers of the same `/NM` are read with a fresh id.
pub(crate) fn nm_owners(doc: &Document) -> HashMap<String, ObjectId> {
    let mut owners = HashMap::new();
    for (_, id) in annotation_refs(doc) {
        if let Some(nm) = doc.get_dictionary(id).ok().and_then(|d| annotation_nm(doc, d)) {
            owners.entry(nm).or_insert(id);
        }
    }
    owners
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_ref_roundtrip() {
        assert_eq!(format_source_ref((12, 0)), "12R");
        assert_eq!(format_source_ref((12, 3)), "12R3");
        assert_eq!(parse_source_ref("12R"), Some((12, 0)));
        assert_eq!(parse_source_ref("12R3"), Some((12, 3)));
        for bad in ["", "R", "12", "x12R", "12R-1", "0R", "12Rx", "12 0 R"] {
            assert_eq!(parse_source_ref(bad), None, "{bad}");
        }
    }

    #[test]
    fn garbage_is_invalid_pdf() {
        assert!(matches!(load_document(b"not a pdf"), Err(AppError::InvalidPdf(_))));
    }
}

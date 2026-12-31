//! Importing a page of another document into the one being saved (a page
//! pasted from another document, `PageSpec::Foreign`): the page dictionary
//! and every object it reaches (content, resources, fonts, images) are copied
//! in under new object numbers. Objects shared by several imported pages of
//! the same source are copied once (see `Importer`).

use std::collections::{HashMap, HashSet};

use lopdf::{Dictionary, Document, Object, ObjectId};

use super::explanations::PIECE_KEY;
use super::page_ids;
use super::writer::{flattened_page, set_own_boxes};
use crate::error::AppError;

/// Imports pages of one source document; remembers what it copied.
pub(crate) struct Importer {
    src: Document,
    pages: Vec<ObjectId>,
    /// Source object → its copy in the target.
    copied: HashMap<ObjectId, ObjectId>,
}

impl Importer {
    pub(crate) fn new(src: Document) -> Self {
        let pages = page_ids(&src);
        Importer { src, pages, copied: HashMap::new() }
    }

    /// Adds a copy of source page `index` to `dest` as a direct kid of
    /// `root` with `/Rotate rotate`; returns its id. Like a duplicated page
    /// it has no annotations (the copied annotations are written onto it
    /// like any others), no structure or article references, and no
    /// JuliePDF explanation or bookmark of its own (the target's are set
    /// separately).
    pub(crate) fn import_page(
        &mut self,
        dest: &mut Document,
        index: u32,
        root: ObjectId,
        rotate: i32,
    ) -> Result<ObjectId, AppError> {
        let id = *self
            .pages
            .get(index as usize)
            .ok_or_else(|| AppError::InvalidPdf(format!("pasted page {index} out of range")))?;
        let mut dict = flattened_page(&self.src, id, root, rotate)?;
        set_own_boxes(&mut dict);
        for key in [b"Parent".as_slice(), b"Annots", b"StructParents", b"B"] {
            dict.remove(key);
        }
        self.drop_explanation(&mut dict);
        self.reserve(dest, &Object::Dictionary(dict.clone()));
        let Object::Dictionary(mut dict) = self.renumbered(&Object::Dictionary(dict)) else {
            unreachable!("a dictionary stays a dictionary")
        };
        dict.set("Parent", root);
        Ok(dest.add_object(dict))
    }

    /// Removes the source's JuliePDF page data (explanation, bookmark) from the page's `/PieceInfo`
    /// (inlined, so a dictionary shared with other pages stays as it is).
    fn drop_explanation(&self, page: &mut Dictionary) {
        let Ok(piece) = page.get_deref(b"PieceInfo", &self.src).and_then(Object::as_dict) else {
            return;
        };
        if !piece.has(PIECE_KEY) {
            return;
        }
        let mut piece = piece.clone();
        piece.remove(PIECE_KEY);
        if piece.is_empty() {
            page.remove(b"PieceInfo");
        } else {
            page.set("PieceInfo", piece);
        }
    }

    /// Gives every object `root` reaches that was not copied yet a new id in
    /// `dest` and copies it there. Page tree nodes and the catalog are not
    /// followed (a reference to them becomes null): they belong to the source.
    fn reserve(&mut self, dest: &mut Document, root: &Object) {
        let mut todo = Vec::new();
        refs_in(root, &mut todo);
        let mut fresh = Vec::new();
        let mut seen = HashSet::new();
        while let Some(id) = todo.pop() {
            if self.copied.contains_key(&id) || !seen.insert(id) {
                continue;
            }
            let Ok(obj) = self.src.get_object(id) else { continue };
            if is_structural(obj) {
                continue;
            }
            self.copied.insert(id, dest.new_object_id());
            fresh.push(id);
            refs_in(obj, &mut todo);
        }
        for id in fresh {
            let copy = self.renumbered(self.src.get_object(id).expect("read above"));
            dest.objects.insert(self.copied[&id], copy);
        }
    }

    /// `o` with its references pointing at the copies (null where there is none).
    fn renumbered(&self, o: &Object) -> Object {
        match o {
            Object::Reference(id) => self.copied.get(id).map_or(Object::Null, |&c| Object::Reference(c)),
            Object::Array(items) => Object::Array(items.iter().map(|i| self.renumbered(i)).collect()),
            Object::Dictionary(d) => Object::Dictionary(self.renumbered_dict(d)),
            Object::Stream(s) => {
                let mut s = s.clone();
                s.dict = self.renumbered_dict(&s.dict);
                Object::Stream(s)
            }
            other => other.clone(),
        }
    }

    fn renumbered_dict(&self, d: &Dictionary) -> Dictionary {
        let mut out = Dictionary::new();
        for (k, v) in d.iter() {
            out.set(k.clone(), self.renumbered(v));
        }
        out
    }
}

/// An importer for the page source `bytes` (a document pages were copied from).
pub(crate) fn importer_for(bytes: &[u8]) -> Result<Importer, AppError> {
    super::load_document(bytes)
        .map(Importer::new)
        .map_err(|e| match e {
            AppError::InvalidPdf(m) => AppError::InvalidPdf(format!("pasted page source: {m}")),
            other => other,
        })
}

/// Every reference inside `o` (not following them).
fn refs_in(o: &Object, out: &mut Vec<ObjectId>) {
    match o {
        Object::Reference(id) => out.push(*id),
        Object::Array(items) => items.iter().for_each(|i| refs_in(i, out)),
        Object::Dictionary(d) => d.iter().for_each(|(_, v)| refs_in(v, out)),
        Object::Stream(s) => s.dict.iter().for_each(|(_, v)| refs_in(v, out)),
        _ => {}
    }
}

/// A page, page tree node or catalog: never copied along with a page.
fn is_structural(o: &Object) -> bool {
    let Ok(d) = o.as_dict() else { return false };
    d.has_type(b"Page") || d.has_type(b"Pages") || d.has_type(b"Catalog")
}

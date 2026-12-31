//! Incremental-update writer: the original bytes stay an exact prefix; changed and
//! new objects, a new cross-reference section (table or stream, matching the
//! original) and a trailer with `/Prev` are appended. Only a file whose own
//! cross-reference data is unusable is written whole (see `Writer::finish`).
use std::collections::{HashMap, HashSet, hash_map::Entry};

use lopdf::xref::XrefRecovery;
use lopdf::{
    Dictionary, Document, IncrementalDocument, Object, ObjectId, Stream, StringFormat, dictionary,
    text_string,
};

use super::appearance::{
    Appearance, TextLine, freetext_appearance, highlight_appearance, image_appearance, ink_appearance, ink_pressure_appearance,
    line_appearance, shape_appearance, text_line_appearance, turn_appearance,
};
use super::date::{pdf_date, pdf_date_now};
use super::dto::{
    AnnotationDto, Background, Blend, Common, DeleteRef, ExplanationDto, Fill, ImageData, InkRole,
    PageOrder, PageSources, PageSpec, ShapeKind, Stroke, TextAlign,
};
use super::import::{Importer, importer_for};
use super::reader::{HIDDEN_FLAGS, annotation_flags, dash_pattern};
use super::explanations::{self, BOOKMARK_KEY, PIECE_KEY, PRIVATE_KEY};
use super::fmt::fmt_num;
use super::image::{decode_base64, decode_png};
use super::symbols::{self, Glyphs};
use super::winansi::Face;
use super::{MAX_OBJECT_NUMBER, annotation_nm, format_source_ref, load_document, nm_owners, page_ids, parse_source_ref};
use crate::error::AppError;

/// Where a page's `/Annots` array lives.
enum AnnotsHome {
    /// Inline in the page dictionary, absent, or an array other pages use
    /// too: the page object is revised.
    Page,
    /// An indirect array object: only that object is revised.
    Indirect(ObjectId),
}

struct PageAnnots {
    items: Vec<Object>,
    home: AnnotsHome,
    dirty: bool,
}

struct Writer {
    inc: IncrementalDocument,
    /// Bytes before the `%PDF-` header (a mail or HTTP header, say). Offsets
    /// in the file count from the header, so they are set aside while saving.
    junk: Vec<u8>,
    /// The cross-reference data was unusable and had to be rebuilt: the file
    /// is written whole (see `finish`).
    damaged: bool,
    /// The saved document's pages in order (annotation `page` indexes this).
    pages: Vec<ObjectId>,
    /// Final `/Rotate` of each page when a page plan was applied; without one
    /// each page's rotation is read from the file when needed.
    rotations: Option<Vec<i32>>,
    annots: HashMap<ObjectId, PageAnnots>,
    /// Indirect `/Annots` arrays more than one page of the file refers to,
    /// found on first use.
    shared_annots: Option<HashSet<ObjectId>>,
    /// `nm_owners` of the original document, computed on first use.
    owners: Option<HashMap<String, ObjectId>>,
    /// Appearance forms of flattened annotations to paint into each page's
    /// content, in z-order (see `flatten`).
    flat: HashMap<ObjectId, Vec<ObjectId>>,
}

/// Standard A4 portrait page size in PDF points (72 dpi).
pub const A4_WIDTH: f64 = 595.0;
pub const A4_HEIGHT: f64 = 842.0;

/// Builds a minimal valid one-page PDF with page dimensions `width × height` pt.
pub fn blank_pdf(width: f64, height: f64) -> Result<Vec<u8>, AppError> {
    let mut doc = Document::with_version("1.4");
    let pages_id = doc.new_object_id();
    let contents_id = doc.add_object(Stream::new(Dictionary::new(), Vec::new()));
    let bbox = nums(&[0.0, 0.0, width, height]);
    let page_id = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => bbox.clone(),
        "CropBox" => bbox,
        "Resources" => Dictionary::new(),
        "Contents" => contents_id,
    });
    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => vec![page_id.into()],
            "Count" => 1,
        }),
    );
    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| AppError::Io(e.to_string()))?;
    Ok(out)
}

/// Returns the new file bytes and `id → sourceRef` for every written annotation.
pub fn write_incremental(
    original: &[u8],
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
) -> Result<(Vec<u8>, HashMap<String, String>), AppError> {
    write_incremental_with_pages(original, upserts, deletes, None)
}

/// Like `write_incremental`; with a page plan the saved document has exactly
/// those pages, in that order (see `Writer::apply_page_plan`), and the
/// annotations' `page` indexes the plan. `None` leaves the pages as they are.
pub fn write_incremental_with_pages(
    original: &[u8],
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
) -> Result<(Vec<u8>, HashMap<String, String>), AppError> {
    write_incremental_ordered(original, upserts, deletes, pages, &[])
}

/// Like `write_incremental_with_pages`; afterwards each page in `orders` has
/// its annotations in that order in `/Annots` (see `Writer::apply_order`).
pub fn write_incremental_ordered(
    original: &[u8],
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
) -> Result<(Vec<u8>, HashMap<String, String>), AppError> {
    write_incremental_with_explanations(original, upserts, deletes, pages, orders, None)
}

/// Like `write_incremental_ordered`; with `explanations` (one slot per saved
/// page, in the saved order) each page's explanation is set or removed to
/// match (see `Writer::set_explanations`). `None` leaves them as they are.
pub fn write_incremental_with_explanations(
    original: &[u8],
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
    explanations: Option<&[Option<ExplanationDto>]>,
) -> Result<(Vec<u8>, HashMap<String, String>), AppError> {
    write_incremental_from(original, upserts, deletes, pages, orders, explanations, None, &PageSources::new())
}

/// Like `write_incremental_with_explanations`, with the bookmark flags set
/// the same way (`None`: left as they are); the plan's foreign pages
/// (pasted from other documents) are imported from `sources`.
// One argument per part of a save, as the save command sends them.
#[allow(clippy::too_many_arguments)]
pub fn write_incremental_from(
    original: &[u8],
    upserts: &[AnnotationDto],
    deletes: &[DeleteRef],
    pages: Option<&[PageSpec]>,
    orders: &[PageOrder],
    explanations: Option<&[Option<ExplanationDto>]>,
    bookmarks: Option<&[bool]>,
    sources: &PageSources,
) -> Result<(Vec<u8>, HashMap<String, String>), AppError> {
    let doc = load_document(original)?;
    let mut w = Writer::new(original, doc);
    if let Some(plan) = pages {
        w.apply_page_plan(plan, sources)?;
    }
    if explanations.is_some() || bookmarks.is_some() {
        w.set_page_data(explanations, bookmarks)?;
    }
    let mut refs = HashMap::new();
    for dto in upserts {
        if let Some((id, source_ref)) = w.upsert(dto)? {
            refs.insert(id, source_ref);
        }
    }
    for d in deletes {
        // A ref that now names another annotation (the file changed since it
        // was loaded) is left alone, like upserts.
        if let Some(id) = parse_source_ref(&d.source_ref)
            && w.is_same_annotation(id, &d.id)
        {
            w.detach_with_dependents(id);
        }
    }
    for order in orders {
        w.apply_order(order, &refs);
    }
    Ok((w.finish()?, refs))
}

impl Writer {
    fn new(original: &[u8], doc: Document) -> Self {
        let pages = page_ids(&doc);
        let header = original.windows(5).position(|w| w == b"%PDF-").unwrap_or(0);
        let (junk, original) = original.split_at(header);
        let damaged = doc.xref_recovery == Some(XrefRecovery::Reconstructed);
        // Never reuse object numbers below the original /Size (free entries included).
        let size = doc
            .trailer
            .get(b"Size")
            .and_then(Object::as_i64)
            .unwrap_or(0);
        let max_id = doc.max_id.max(u32::try_from(size.saturating_sub(1)).ok().filter(|&n| n <= MAX_OBJECT_NUMBER).unwrap_or(0));
        let mut trailer = dictionary! {};
        for key in [b"Root".as_slice(), b"Info", b"ID"] {
            if let Ok(v) = doc.trailer.get(key) {
                trailer.set(key, v.clone());
            }
        }
        let prev_start = doc.xref_start;
        let mut inc = IncrementalDocument::create_from(original.to_vec(), doc);
        // A fresh trailer: an xref-stream dictionary from the original would carry
        // /W, /Index, /Filter, /DecodeParms that do not describe the new section,
        // and a hybrid file's /XRefStm must not shadow the /Prev chain.
        if prev_start != 0 {
            trailer.set("Prev", prev_start as i64);
        }
        inc.new_document.trailer = trailer;
        inc.new_document.max_id = max_id;
        Writer {
            inc,
            junk: junk.to_vec(),
            damaged,
            pages,
            rotations: None,
            annots: HashMap::new(),
            shared_annots: None,
            owners: None,
            flat: HashMap::new(),
        }
    }

    fn prev(&self) -> &Document {
        self.inc.get_prev_documents()
    }

    /// Makes the root `/Pages` node list exactly the planned pages (a flat
    /// tree). The first occurrence of a file page keeps its object (revised
    /// when its `/Rotate` or `/Parent` changes); later occurrences are new
    /// copies without annotations; blank pages are new, and so are pages of
    /// other documents, imported from `sources` (see `Importer`). Pages left
    /// out stay in the file as unreachable objects.
    fn apply_page_plan(&mut self, plan: &[PageSpec], sources: &PageSources) -> Result<(), AppError> {
        if plan.is_empty() {
            return Err(AppError::InvalidPdf("the page plan has no pages".into()));
        }
        let root = self
            .prev()
            .catalog()
            .and_then(|c| c.get(b"Pages"))
            .and_then(Object::as_reference)
            .map_err(invalid)?;
        if self.pages.contains(&root) {
            return Err(AppError::InvalidPdf("the file has no page tree".into()));
        }
        let source = std::mem::take(&mut self.pages);
        let mut used = HashSet::new();
        // One importer per page source: loaded once, shared objects copied once.
        let mut importers: HashMap<&str, Importer> = HashMap::new();
        let mut pages = Vec::with_capacity(plan.len());
        let mut rotations = Vec::with_capacity(plan.len());
        for spec in plan {
            let (id, rotate) = match *spec {
                PageSpec::Foreign { ref file, index, rotate } => {
                    let rotate = plan_rotation(rotate)?;
                    let importer = match importers.entry(file.as_str()) {
                        Entry::Occupied(e) => e.into_mut(),
                        Entry::Vacant(e) => {
                            let bytes = sources.get(file).ok_or_else(|| {
                                AppError::InvalidPdf("the document a pasted page came from is no longer available".into())
                            })?;
                            e.insert(importer_for(bytes)?)
                        }
                    };
                    (importer.import_page(&mut self.inc.new_document, index, root, rotate)?, rotate)
                }
                PageSpec::Source { index, rotate } => {
                    let rotate = plan_rotation(rotate)?;
                    let src = *source.get(index as usize).ok_or_else(|| {
                        AppError::InvalidPdf(format!("page {index} out of range"))
                    })?;
                    let id = if used.insert(src) {
                        self.reuse_page(src, root, rotate)?;
                        src
                    } else {
                        self.copy_page(src, root, rotate)?
                    };
                    (id, rotate)
                }
                PageSpec::Kept { index } => {
                    let src = *source.get(index as usize).ok_or_else(|| {
                        AppError::InvalidPdf(format!("page {index} out of range"))
                    })?;
                    let rotate = page_rotation(self.prev(), src);
                    // One missing from the file stays in the list as it is.
                    if !used.insert(src) {
                        return Err(AppError::InvalidPdf(format!("page {index} cannot be copied: it is damaged")));
                    }
                    if self.prev().get_dictionary(src).is_ok() {
                        self.reuse_page(src, root, rotate)?;
                    }
                    (src, rotate)
                }
                PageSpec::Blank { width, height, rotate } => {
                    let rotate = plan_rotation(rotate)?;
                    if !(width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0) {
                        return Err(AppError::InvalidPdf("invalid empty page size".into()));
                    }
                    (self.blank_page(width, height, root, rotate), rotate)
                }
            };
            pages.push(id);
            rotations.push(rotate);
        }
        self.inc
            .opt_clone_object_to_new_document(root)
            .map_err(invalid)?;
        let node = self
            .inc
            .new_document
            .get_dictionary_mut(root)
            .map_err(invalid)?;
        node.set(
            "Kids",
            pages.iter().map(|&id| Object::Reference(id)).collect::<Vec<_>>(),
        );
        node.set("Count", pages.len() as i64);
        self.pages = pages;
        self.rotations = Some(rotations);
        Ok(())
    }

    /// Keeps file page `id` as a direct kid of `root` with `/Rotate rotate`:
    /// revised only if either differs.
    fn reuse_page(&mut self, id: ObjectId, root: ObjectId, rotate: i32) -> Result<(), AppError> {
        let prev = self.prev();
        let parent = prev
            .get_dictionary(id)
            .map_err(invalid)?
            .get(b"Parent")
            .and_then(Object::as_reference)
            .ok();
        if parent == Some(root) && page_rotation(prev, id) == rotate {
            return Ok(());
        }
        let dict = flattened_page(prev, id, root, rotate)?;
        self.inc.new_document.set_object(id, dict);
        Ok(())
    }

    /// A new page drawing the same content as file page `id`, without its
    /// annotations (and structure or article references, which belong to the
    /// original).
    fn copy_page(&mut self, id: ObjectId, root: ObjectId, rotate: i32) -> Result<ObjectId, AppError> {
        let mut dict = flattened_page(self.prev(), id, root, rotate)?;
        for key in [b"Annots".as_slice(), b"StructParents", b"B"] {
            dict.remove(key);
        }
        Ok(self.inc.new_document.add_object(dict))
    }

    fn blank_page(&mut self, width: f64, height: f64, root: ObjectId, rotate: i32) -> ObjectId {
        let doc = &mut self.inc.new_document;
        let contents = doc.add_object(Stream::new(Dictionary::new(), Vec::new()));
        let bbox = nums(&[0.0, 0.0, width, height]);
        // An explicit /CropBox: one inherited from the root /Pages node would crop the page.
        doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => root,
            "MediaBox" => bbox.clone(),
            "CropBox" => bbox,
            "Rotate" => rotate,
            "Resources" => Dictionary::new(),
            "Contents" => contents,
        })
    }

    /// Makes every saved page's explanation `explanations[i]` and bookmark
    /// flag `bookmarks[i]` (`None`: leave that part as it is, as for pages
    /// past the end of the list, which the app does not show). Pages whose
    /// stored data already matches are left alone (an unchanged document
    /// gains no revised pages). A changed page gets its own inline
    /// `/PieceInfo` (a copy of the old one, so a dictionary shared with a
    /// duplicated page and other applications' entries stay untouched), with
    /// JuliePDF's entry updated; an emptied entry or `/PieceInfo` is dropped.
    fn set_page_data(
        &mut self,
        explanations: Option<&[Option<ExplanationDto>]>,
        bookmarks: Option<&[bool]>,
    ) -> Result<(), AppError> {
        let n = self.pages.len();
        if let Some(list) = explanations
            && list.len() > n
        {
            return Err(AppError::InvalidPdf(format!("{} explanations for {n} pages", list.len())));
        }
        if let Some(list) = bookmarks
            && list.len() > n
        {
            return Err(AppError::InvalidPdf(format!("{} bookmarks for {n} pages", list.len())));
        }
        for (i, &page_id) in self.pages.clone().iter().enumerate() {
            let (current, bookmarked) = {
                let get = |id: ObjectId| self.object(id);
                let page = self.object(page_id).and_then(|o| o.as_dict().ok());
                (
                    page.and_then(|page| explanations::decode(&get, page)),
                    page.is_some_and(|page| explanations::decode_bookmark(&get, page)),
                )
            };
            let explanation = explanations.and_then(|l| l.get(i)).filter(|want| current.as_ref() != want.as_ref());
            let bookmark = bookmarks.and_then(|l| l.get(i).copied()).filter(|&want| want != bookmarked);
            if explanation.is_none() && bookmark.is_none() {
                continue;
            }
            self.inc
                .opt_clone_object_to_new_document(page_id)
                .map_err(invalid)?;
            let mut page = self
                .inc
                .new_document
                .get_dictionary(page_id)
                .map_err(invalid)?
                .clone();
            let mut piece = self.dict_of(page.get(b"PieceInfo").ok());
            let mut data = self.dict_of(piece.get(PIECE_KEY).ok());
            match explanation {
                Some(Some(e)) => {
                    let stream = compressed_stream(Dictionary::new(), &explanations::encode(e))?;
                    data.set(PRIVATE_KEY, self.inc.new_document.add_object(stream));
                }
                Some(None) => {
                    data.remove(PRIVATE_KEY);
                }
                None => {}
            }
            match bookmark {
                Some(true) => data.set(BOOKMARK_KEY, true),
                Some(false) => {
                    data.remove(BOOKMARK_KEY);
                }
                None => {}
            }
            if data.has(PRIVATE_KEY) || data.has(BOOKMARK_KEY) {
                let now = Object::String(pdf_date_now().into_bytes(), StringFormat::Literal);
                data.set("LastModified", now.clone());
                piece.set(PIECE_KEY, data);
                page.set("PieceInfo", piece);
                // Required on a page that has /PieceInfo (ISO 32000-1, Table 30).
                page.set("LastModified", now);
            } else {
                piece.remove(PIECE_KEY);
                if piece.is_empty() {
                    page.remove(b"PieceInfo");
                } else {
                    page.set("PieceInfo", piece);
                }
            }
            self.inc.new_document.set_object(page_id, page);
        }
        Ok(())
    }

    /// Current `/Annots` of a page, loaded once and then edited in memory.
    fn page_annots(&mut self, page_id: ObjectId) -> &mut PageAnnots {
        if !self.annots.contains_key(&page_id) {
            let prev = self.inc.get_prev_documents();
            let page = prev.get_dictionary(page_id).ok();
            let shared = self.shared_annots.get_or_insert_with(|| shared_annots(prev));
            let entry = match page.and_then(|p| p.get(b"Annots").ok()) {
                Some(Object::Reference(arr_id)) => PageAnnots {
                    items: prev
                        .get_object(*arr_id)
                        .and_then(Object::as_array)
                        .cloned()
                        .unwrap_or_default(),
                    home: if shared.contains(arr_id) { AnnotsHome::Page } else { AnnotsHome::Indirect(*arr_id) },
                    dirty: false,
                },
                Some(Object::Array(items)) => PageAnnots {
                    items: items.clone(),
                    home: AnnotsHome::Page,
                    dirty: false,
                },
                _ => PageAnnots {
                    items: Vec::new(),
                    home: AnnotsHome::Page,
                    dirty: false,
                },
            };
            self.annots.insert(page_id, entry);
        }
        self.annots.get_mut(&page_id).expect("inserted above")
    }

    fn page_containing(&mut self, id: ObjectId) -> Option<ObjectId> {
        let pages = self.pages.clone();
        pages
            .into_iter()
            .find(|&p| self.page_annots(p).items.contains(&Object::Reference(id)))
    }

    /// Removes the reference from whichever page lists it; unknown refs are ignored.
    fn detach(&mut self, id: ObjectId) {
        if let Some(page) = self.page_containing(id) {
            let a = self.page_annots(page);
            a.items.retain(|o| *o != Object::Reference(id));
            a.dirty = true;
        }
    }

    /// The annotations that belong to `id` on `page`: its `/Popup` and its
    /// replies (`/IRT` pointing at it, `/RT` absent or `/R`; grouped
    /// annotations, `/RT /Group`, are separate annotations), with their own
    /// popups and replies in turn. Only what the page lists, and never `id`.
    fn dependents(&mut self, page: ObjectId, id: ObjectId) -> Vec<ObjectId> {
        let items = self.page_annots(page).items.clone();
        let prev = self.inc.get_prev_documents();
        let reference = |o: &Object| o.as_reference().ok();
        let mut found = Vec::new();
        let mut queue = vec![id];
        while let Some(parent) = queue.pop() {
            let popup = prev
                .get_dictionary(parent)
                .ok()
                .and_then(|d| d.get(b"Popup").ok())
                .and_then(reference);
            for o in &items {
                let Some(child) = reference(o) else { continue };
                if child == id || found.contains(&child) {
                    continue;
                }
                let Ok(d) = prev.get_dictionary(child) else { continue };
                let reply = d.get(b"IRT").ok().and_then(reference) == Some(parent)
                    && d.get_deref(b"RT", prev).and_then(Object::as_name).map_or(true, |rt| rt == b"R");
                if popup == Some(child) || reply {
                    found.push(child);
                    queue.push(child);
                }
            }
        }
        found
    }

    /// Removes an annotation and what belongs to it (`dependents`) from
    /// whichever page lists it: deleted or flattened, its popup and replies
    /// would otherwise stay behind as loose notes and empty popups.
    fn detach_with_dependents(&mut self, id: ObjectId) {
        let Some(page) = self.page_containing(id) else { return };
        for child in self.dependents(page, id) {
            let a = self.page_annots(page);
            a.items.retain(|o| *o != Object::Reference(child));
        }
        self.detach(id);
    }

    /// Moves what belongs to `id` (`dependents`) from page `from` to page
    /// `to` along with it, pointing their `/P` at the new page.
    fn move_dependents(&mut self, id: ObjectId, from: ObjectId, to: ObjectId) -> Result<(), AppError> {
        for child in self.dependents(from, id) {
            let a = self.page_annots(from);
            a.items.retain(|o| *o != Object::Reference(child));
            a.dirty = true;
            self.attach(to, child);
            self.inc
                .opt_clone_object_to_new_document(child)
                .map_err(invalid)?;
            if let Ok(d) = self.inc.new_document.get_dictionary_mut(child)
                && d.has(b"P")
            {
                d.set("P", to);
            }
        }
        Ok(())
    }

    /// Rearranges the page's `/Annots` so the listed annotations come in the
    /// order given. Each is found by the ref this save wrote it to (`refs`),
    /// else by the ref it was saved as, if that object is still it. Entries
    /// that are not listed (links, form fields, annotations the order cannot
    /// place) keep their slots; the listed ones are dealt out to the slots
    /// they occupy. A page out of range is ignored.
    fn apply_order(&mut self, order: &PageOrder, refs: &HashMap<String, String>) {
        let Some(&page_id) = self.pages.get(order.page as usize) else {
            return;
        };
        let mut wanted = Vec::new();
        for a in &order.annotations {
            let id = match refs.get(&a.id) {
                Some(r) => parse_source_ref(r),
                None => a
                    .source_ref
                    .as_deref()
                    .and_then(parse_source_ref)
                    .filter(|&id| self.is_same_annotation(id, &a.id)),
            };
            if let Some(id) = id
                && !wanted.contains(&id)
            {
                wanted.push(id);
            }
        }
        let annots = self.page_annots(page_id);
        let listed = |o: &Object| matches!(o, Object::Reference(id) if wanted.contains(id));
        let slots: Vec<usize> = (0..annots.items.len()).filter(|&i| listed(&annots.items[i])).collect();
        let placed = wanted
            .iter()
            .filter(|&&id| annots.items.contains(&Object::Reference(id)))
            .map(|&id| Object::Reference(id))
            .collect::<Vec<_>>();
        for (slot, item) in slots.into_iter().zip(placed) {
            if annots.items[slot] != item {
                annots.items[slot] = item;
                annots.dirty = true;
            }
        }
    }

    fn attach(&mut self, page: ObjectId, id: ObjectId) {
        let a = self.page_annots(page);
        if !a.items.contains(&Object::Reference(id)) {
            a.items.push(Object::Reference(id));
            a.dirty = true;
        }
    }

    /// The annotation the source ref points to, if some page still lists it in
    /// `/Annots` (so a stale or bogus ref can never overwrite a non-annotation object).
    fn existing(&mut self, source_ref: Option<&str>) -> Option<ObjectId> {
        let id = parse_source_ref(source_ref?)?;
        self.prev().get_dictionary(id).ok()?;
        self.page_containing(id).map(|_| id)
    }

    /// Whether the object at `id` is the annotation `dto_id` was read as. An
    /// object whose `/NM` names another annotation is not (the file changed
    /// since it was loaded), unless the reader gave it a fresh id because an
    /// earlier object carries the same `/NM`. Without `/NM` there is nothing
    /// to check against.
    fn is_same_annotation(&mut self, id: ObjectId, dto_id: &str) -> bool {
        let prev = self.inc.get_prev_documents();
        let Some(nm) = prev.get_dictionary(id).ok().and_then(|d| annotation_nm(prev, d)) else {
            return true;
        };
        if nm == dto_id {
            return true;
        }
        let owners = self.owners.get_or_insert_with(|| nm_owners(prev));
        owners.get(&nm) != Some(&id)
    }

    fn upsert(&mut self, dto: &AnnotationDto) -> Result<Option<(String, String)>, AppError> {
        let common = common_of(dto);
        let page_id = *self
            .pages
            .get(common.page as usize)
            .ok_or_else(|| AppError::InvalidPdf(format!("page {} out of range", common.page)))?;
        let existing = self
            .existing(common.source_ref.as_deref())
            .filter(|&id| self.is_same_annotation(id, &common.id));

        let rotation = match &self.rotations {
            Some(r) => r[common.page as usize],
            None => page_rotation(self.prev(), page_id),
        };
        if common.flattened {
            self.flatten(dto, page_id, rotation, existing)?;
            return Ok(None);
        }
        let Some((mut annot, mut ap)) = build_annotation(dto, rotation)? else {
            // Nothing to draw (e.g. every stroke erased): drop any saved version.
            if let Some(id) = existing {
                self.detach_with_dependents(id);
            }
            return Ok(None);
        };
        let image = match dto {
            AnnotationDto::Image { image, .. } => Some(self.image_objects(image, existing)?),
            _ => None,
        };
        if let Some(im) = &image {
            let mut private = dictionary! { "v" => 1, "kind" => "image", "png" => im.png };
            if let AnnotationDto::Image { rect, rotation, .. } = dto {
                set_turn(&mut private, Some(*rect), *rotation);
            }
            annot.set("JuliePDF", private);
        }
        // Ink has no dash in the model: one made elsewhere stays dashed
        // (shapes and lines keep theirs in `Stroke::dash`).
        if let Some(id) = existing
            && matches!(dto, AnnotationDto::Ink { .. })
            && let Some(dash) = self.prev().get_dictionary(id).ok().and_then(|d| dash_pattern(self.prev(), d))
        {
            set_dash(&mut annot, &mut ap, &dash);
        }
        let ap_id = add_appearance(&mut self.inc.new_document, &ap, image.map(|im| im.xobject))?;
        annot.set("Rect", nums(&ap.rect()));
        annot.set("AP", dictionary! { "N" => ap_id });
        annot.set("P", page_id);
        common_entries(&mut annot, common);

        let mut moved_from = None;
        let id = match existing {
            Some(id) => {
                if let Some(from) = self.page_containing(id)
                    && from != page_id
                {
                    // Its popup and replies follow it to the new page (after it, below).
                    moved_from = Some(from);
                    self.detach(id);
                }
                // Keep keys JuliePDF does not own (/Contents, /Popup, /RC,
                // /CreationDate, /StructParent, …): overwrite only ours.
                let mut merged = self.prev().get_dictionary(id).cloned().unwrap_or_default();
                let stale: &[&[u8]] = match dto {
                    // Rich text, callout and intent of the old version would
                    // make other viewers show stale text or a callout line.
                    AnnotationDto::Freetext { .. } => &[b"RC", b"RD", b"CL", b"IT"],
                    // An old inset or cloudy border effect would no longer
                    // match the new /Rect and appearance.
                    AnnotationDto::Shape { .. } => &[b"RD", b"BE"],
                    // The other subtype's points, and leader lines, caption,
                    // fill and measure of a foreign line our appearance does
                    // not draw.
                    AnnotationDto::Line { .. } => &[
                        b"L", b"Vertices", b"LL", b"LLE", b"LLO", b"Cap", b"CP", b"CO", b"IC", b"IT", b"Measure",
                        b"BE", b"RD",
                    ],
                    _ => &[],
                };
                for key in stale {
                    merged.remove(key);
                }
                // Flags set elsewhere (Locked, ReadOnly, NoZoom, NoRotate …)
                // stay; JuliePDF only makes sure it prints and is visible.
                let flags = annotation_flags(self.prev(), &merged);
                for (k, v) in annot {
                    merged.set(k, v);
                }
                merged.set("F", (flags & !HIDDEN_FLAGS) | PRINT_FLAG);
                self.inc.new_document.set_object(id, merged);
                id
            }
            None => self.inc.new_document.add_object(annot),
        };
        self.attach(page_id, id);
        if let Some(from) = moved_from {
            self.move_dependents(id, from, page_id)?;
        }
        Ok(Some((common.id.clone(), format_source_ref(id))))
    }

    /// Burns an annotation into its page: its appearance becomes a form
    /// XObject painted by the page content (see `write_flattened`), so it
    /// looks the same in every viewer but is no longer an annotation. A saved
    /// version (`existing`) is removed from the page's `/Annots`.
    fn flatten(
        &mut self,
        dto: &AnnotationDto,
        page_id: ObjectId,
        rotation: i32,
        existing: Option<ObjectId>,
    ) -> Result<(), AppError> {
        if let Some(id) = existing {
            self.detach_with_dependents(id);
        }
        let Some((_, ap)) = build_annotation(dto, rotation)? else {
            return Ok(());
        };
        let image = match dto {
            AnnotationDto::Image { image, .. } => Some(self.image_objects(image, existing)?.xobject),
            _ => None,
        };
        let form = add_appearance(&mut self.inc.new_document, &ap, image)?;
        self.flat.entry(page_id).or_default().push(form);
        Ok(())
    }

    /// An object of the document as it will be saved: revised or new, else original.
    fn object(&self, id: ObjectId) -> Option<&Object> {
        self.inc
            .new_document
            .objects
            .get(&id)
            .or_else(|| self.prev().objects.get(&id))
    }

    /// Paints the flattened annotations' forms on their pages: each page's
    /// content is wrapped in `q … Q` (so whatever graphics state it leaves
    /// behind cannot shift the drawing), then a stream paints the forms, in
    /// order, in default user space (their appearance content uses absolute
    /// user-space coordinates, like an annotation's). The forms are added to
    /// the page's own `/Resources` under names it does not use yet.
    fn write_flattened(&mut self) -> Result<(), AppError> {
        for (page_id, forms) in std::mem::take(&mut self.flat) {
            self.inc
                .opt_clone_object_to_new_document(page_id)
                .map_err(invalid)?;
            let page = self
                .inc
                .new_document
                .get_dictionary(page_id)
                .map_err(invalid)?
                .clone();
            let res = match page.get(b"Resources") {
                Ok(o) => Some(o.clone()),
                Err(_) => {
                    let prev = self.prev();
                    prev.get_dictionary(page_id)
                        .ok()
                        .and_then(|p| inherited(prev, p, b"Resources"))
                        .cloned()
                }
            };
            let mut resources = self.dict_of(res.as_ref());
            let mut xobjects = self.dict_of(resources.get(b"XObject").ok());
            let mut draw = String::from("Q\n");
            let mut n = 0;
            for form in forms {
                let name = loop {
                    let name = format!("JPDFFlat{n}");
                    n += 1;
                    if !xobjects.has(name.as_bytes()) {
                        break name;
                    }
                };
                draw.push_str(&format!("q /{name} Do Q\n"));
                xobjects.set(name, form);
            }
            resources.set("XObject", xobjects);
            let mut contents = match page.get(b"Contents") {
                Ok(Object::Reference(id)) => match self.object(*id) {
                    Some(Object::Array(items)) => items.clone(),
                    Some(Object::Stream(_)) => vec![Object::Reference(*id)],
                    _ => Vec::new(),
                },
                Ok(Object::Array(items)) => items.clone(),
                _ => Vec::new(),
            };
            let doc = &mut self.inc.new_document;
            let open = doc.add_object(Stream::new(Dictionary::new(), b"q\n".to_vec()));
            let paint = doc.add_object(compressed_stream(Dictionary::new(), draw.as_bytes())?);
            contents.insert(0, Object::Reference(open));
            contents.push(Object::Reference(paint));
            let page = doc.get_dictionary_mut(page_id).map_err(invalid)?;
            page.set("Resources", resources);
            page.set("Contents", contents);
        }
        Ok(())
    }

    /// A copy of the dictionary `o` is or refers to; empty for anything else.
    fn dict_of(&self, o: Option<&Object>) -> Dictionary {
        match o {
            Some(Object::Dictionary(d)) => d.clone(),
            Some(Object::Reference(id)) => self
                .object(*id)
                .and_then(|o| o.as_dict().ok())
                .cloned()
                .unwrap_or_default(),
            _ => Dictionary::new(),
        }
    }

    /// The image XObject and the original PNG stream of a pasted image. An
    /// update of a saved image whose PNG is unchanged (moved or resized)
    /// reuses both objects instead of writing the data again.
    fn image_objects(&mut self, image: &ImageData, existing: Option<ObjectId>) -> Result<ImageObjects, AppError> {
        let png = decode_base64(&image.png)?;
        if let Some(saved) = existing.and_then(|id| saved_image(self.prev(), id))
            && saved.1 == png
        {
            return Ok(saved.0);
        }
        let pixels = decode_png(&png)?;
        let doc = &mut self.inc.new_document;
        let mut dict = dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => pixels.width as i64,
            "Height" => pixels.height as i64,
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
        };
        if let Some(alpha) = &pixels.alpha {
            let mask = dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => pixels.width as i64,
                "Height" => pixels.height as i64,
                "ColorSpace" => "DeviceGray",
                "BitsPerComponent" => 8,
            };
            dict.set("SMask", doc.add_object(compressed_stream(mask, alpha)?));
        }
        let xobject = doc.add_object(compressed_stream(dict, &pixels.rgb)?);
        // Already compressed: stored as is.
        let png = doc.add_object(Stream::new(Dictionary::new(), png).with_compression(false));
        Ok(ImageObjects { xobject, png })
    }

    fn finish(mut self) -> Result<Vec<u8>, AppError> {
        self.write_flattened()?;
        for (page_id, a) in std::mem::take(&mut self.annots) {
            if !a.dirty {
                continue;
            }
            match a.home {
                AnnotsHome::Indirect(arr_id) => self
                    .inc
                    .new_document
                    .set_object(arr_id, Object::Array(a.items)),
                AnnotsHome::Page => {
                    self.inc
                        .opt_clone_object_to_new_document(page_id)
                        .map_err(invalid)?;
                    let page = self
                        .inc
                        .new_document
                        .get_dictionary_mut(page_id)
                        .map_err(invalid)?;
                    page.set("Annots", Object::Array(a.items));
                }
            }
        }
        let mut out = std::mem::take(&mut self.junk);
        if self.damaged {
            // Appending to a file whose cross-reference data cannot be read
            // leaves it unreadable that way, and some viewers that repair the
            // file miss what comes after the damage. Written whole, it is sound.
            out.clear();
            let mut doc = self.prev().clone();
            doc.max_id = self.inc.new_document.max_id;
            doc.objects.extend(std::mem::take(&mut self.inc.new_document.objects));
            doc.trailer.remove(b"Prev");
            doc.trailer.remove(b"XRefStm");
            doc.save_to(&mut out)
        } else {
            let mut update = Vec::new();
            let saved = self.inc.save_to(&mut update);
            if out.is_empty() {
                out = update;
            } else {
                out.append(&mut update);
            }
            saved
        }
        .map_err(|e| AppError::Io(e.to_string()))?;
        Ok(out)
    }
}

/// The indirect `/Annots` arrays more than one page refers to (some
/// generators give all pages one empty array): a change on one page must not
/// show on the others.
fn shared_annots(doc: &Document) -> HashSet<ObjectId> {
    let mut seen = HashSet::new();
    let pages: HashSet<ObjectId> = page_ids(doc).into_iter().collect();
    pages
        .into_iter()
        .filter_map(|id| doc.get_dictionary(id).ok()?.get(b"Annots").and_then(Object::as_reference).ok())
        .filter(|&id| !seen.insert(id))
        .collect()
}

/// Objects of a saved pasted image.
#[derive(Clone, Copy)]
struct ImageObjects {
    /// The image XObject (`/Im0` of the appearance).
    xobject: ObjectId,
    /// The original PNG file (`/JuliePDF /png`).
    png: ObjectId,
}

/// The objects of the pasted image annotation `id` as saved in `doc`, with
/// its PNG bytes; `None` unless it has both an `/Im0` and a PNG stream.
fn saved_image(doc: &Document, id: ObjectId) -> Option<(ImageObjects, Vec<u8>)> {
    let annot = doc.get_dictionary(id).ok()?;
    let private = annot.get_deref(b"JuliePDF", doc).and_then(Object::as_dict).ok()?;
    if private.get(b"kind").and_then(Object::as_name).ok()? != b"image" {
        return None;
    }
    let png = private.get(b"png").and_then(Object::as_reference).ok()?;
    let bytes = doc.get_object(png).and_then(Object::as_stream).ok()?.get_plain_content().ok()?;
    let ap = annot.get_deref(b"AP", doc).and_then(Object::as_dict).ok()?;
    let form = ap.get(b"N").and_then(Object::as_reference).ok()?;
    let form = doc.get_object(form).and_then(Object::as_stream).ok()?;
    let resources = form.dict.get_deref(b"Resources", doc).and_then(Object::as_dict).ok()?;
    let xobject = resources
        .get_deref(b"XObject", doc)
        .and_then(Object::as_dict)
        .ok()?
        .get(b"Im0")
        .and_then(Object::as_reference)
        .ok()?;
    doc.get_object(xobject).and_then(Object::as_stream).ok()?;
    Some((ImageObjects { xobject, png }, bytes))
}

pub(crate) fn invalid(e: lopdf::Error) -> AppError {
    AppError::InvalidPdf(e.to_string())
}

pub(crate) fn common_of(dto: &AnnotationDto) -> &Common {
    match dto {
        AnnotationDto::Ink { common, .. }
        | AnnotationDto::Highlight { common, .. }
        | AnnotationDto::Underline { common, .. }
        | AnnotationDto::Strikeout { common, .. }
        | AnnotationDto::Freetext { common, .. }
        | AnnotationDto::Shape { common, .. }
        | AnnotationDto::Line { common, .. }
        | AnnotationDto::Image { common, .. } => common,
    }
}

/// Subtype-specific keys plus the appearance. `None` = nothing to draw.
/// Every key set here (and in `upsert`/`common_entries`) is owned by JuliePDF:
/// updating an existing annotation overwrites exactly these and keeps the rest.
/// Adding a kind = one match arm calling its appearance builder.
/// `page_rotation` is the page's `/Rotate` (FreeText text is turned upright on screen).
fn build_annotation(
    dto: &AnnotationDto,
    page_rotation: i32,
) -> Result<Option<(Dictionary, Appearance)>, AppError> {
    match dto {
        AnnotationDto::Ink {
            strokes,
            color,
            width,
            opacity,
            blend,
            role,
            pressure,
            ..
        } => {
            check_finite(
                strokes
                    .iter()
                    .flatten()
                    .flatten()
                    .chain(pressure.iter().flatten().flatten())
                    .chain(color)
                    .chain([width, opacity]),
            )?;
            if strokes.iter().all(|s| s.is_empty()) {
                return Ok(None);
            }
            let multiply = *blend == Blend::Multiply;
            let ap = match pressure {
                Some(p) => ink_pressure_appearance(strokes, p, *color, *width, *opacity, multiply),
                None => ink_appearance(strokes, *color, *width, *opacity, multiply),
            };
            let ink_list: Vec<Object> = strokes
                .iter()
                .filter(|s| !s.is_empty())
                .map(|s| Object::Array(s.iter().flat_map(|p| [num(p[0]), num(p[1])]).collect()))
                .collect();
            let role = match role {
                InkRole::Pen => "pen",
                InkRole::Marker => "marker",
            };
            let mut private = dictionary! { "v" => 1, "role" => role, "blend" => blend_name(*blend) };
            if let Some(p) = pressure {
                // Parallel to /InkList (empty strokes skipped there too); a
                // stroke without matching pressure keeps the set width.
                let lists: Vec<Object> = strokes
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| !s.is_empty())
                    .map(|(i, s)| match p.get(i) {
                        Some(ps) if ps.len() == s.len() => nums(ps),
                        _ => Object::Array(vec![num(0.5); s.len()]),
                    })
                    .collect();
                private.set("pressure", lists);
            }
            let d = dictionary! {
                "Subtype" => "Ink",
                "C" => nums(color),
                "CA" => num(*opacity),
                "InkList" => ink_list,
                "BS" => dictionary! { "W" => num(*width), "S" => "S" },
                "JuliePDF" => private,
            };
            Ok(Some((d, ap)))
        }
        AnnotationDto::Highlight {
            quads,
            color,
            opacity,
            blend,
            host_id,
            ..
        } => {
            check_finite(quads.iter().flatten().chain(color).chain([opacity]))?;
            if quads.is_empty() {
                return Ok(None);
            }
            let normal = *blend == Some(Blend::Normal);
            let ap = highlight_appearance(quads, *color, *opacity, !normal);
            let mut private = dictionary! { "v" => 1 };
            if normal {
                private.set("blend", blend_name(Blend::Normal));
            }
            if let Some(host) = host_id
                && !host.is_empty()
            {
                private.set("hostId", text_string(host));
            }
            let d = dictionary! {
                "Subtype" => "Highlight",
                "C" => nums(color),
                "CA" => num(*opacity),
                "QuadPoints" => nums(&quads.concat()),
                "JuliePDF" => private,
            };
            Ok(Some((d, ap)))
        }
        AnnotationDto::Underline { quads, color, host_id, opacity, .. }
        | AnnotationDto::Strikeout { quads, color, host_id, opacity, .. } => {
            let opacity = opacity.unwrap_or(1.0);
            check_finite(quads.iter().flatten().chain(color).chain([&opacity]))?;
            if quads.is_empty() {
                return Ok(None);
            }
            let (kind, subtype) = match dto {
                AnnotationDto::Underline { .. } => (TextLine::Underline, "Underline"),
                _ => (TextLine::StrikeOut, "StrikeOut"),
            };
            let mut private = dictionary! { "v" => 1 };
            if let Some(host) = host_id
                && !host.is_empty()
            {
                private.set("hostId", text_string(host));
            }
            let d = dictionary! {
                "Subtype" => subtype,
                "C" => nums(color),
                "CA" => num(opacity),
                "QuadPoints" => nums(&quads.concat()),
                "JuliePDF" => private,
            };
            Ok(Some((d, text_line_appearance(quads, kind, *color, opacity))))
        }
        AnnotationDto::Freetext {
            rect,
            text,
            lines,
            font_size,
            text_color,
            background,
            align,
            bold,
            italic,
            rotation,
            ..
        } => {
            check_finite(
                rect.iter()
                    .chain(text_color)
                    .chain([font_size, rotation])
                    .chain(background.iter().flat_map(|b| b.color.iter().chain([&b.opacity]))),
            )?;
            if text.trim().is_empty() {
                return Ok(None);
            }
            // A tab has no WinAnsi code and no glyph in the symbol font (other
            // viewers would show "?"): it is saved as a space, as textLayout.ts measures it.
            let untab = |s: &str| s.replace('\t', " ");
            let text = &untab(text);
            // The TS side wraps; a DTO without lines falls back to the hard breaks.
            let lines: Vec<String> = if lines.is_empty() {
                text.split('\n').map(|l| l.trim_end_matches('\r').to_string()).collect()
            } else {
                lines.iter().map(|l| untab(l)).collect()
            };
            let lines = &lines;
            let face = Face::of(*bold, *italic);
            let mut ap = freetext_appearance(
                *rect,
                lines,
                *font_size,
                *text_color,
                background.as_ref(),
                *align,
                face,
                page_rotation,
            );
            let r = normalized(*rect);
            turn_appearance(&mut ap, r, *rotation);
            let mut d = freetext_dict(text, *font_size, *text_color, background.as_ref(), *align, face);
            if let Ok(Object::Dictionary(private)) = d.get_mut(b"JuliePDF") {
                set_turn(private, Some(r), *rotation);
            }
            Ok(Some((d, ap)))
        }
        AnnotationDto::Shape {
            shape,
            rect,
            border,
            fill,
            rotation,
            ..
        } => {
            check_finite(
                rect.iter()
                    .chain([rotation])
                    .chain(border.iter().flat_map(|b| b.color.iter().chain([&b.width, &b.opacity]).chain(b.dash.iter().flatten())))
                    .chain(fill.iter().flat_map(|f| f.color.iter().chain([&f.opacity]))),
            )?;
            let r = normalized(*rect);
            if (border.is_none() && fill.is_none()) || r[2] <= r[0] || r[3] <= r[1] {
                return Ok(None);
            }
            let mut ap = shape_appearance(*shape, r, border.as_ref(), fill.as_ref());
            turn_appearance(&mut ap, r, *rotation);
            let mut d = shape_dict(*shape, r, border.as_ref(), fill.as_ref());
            if let Ok(Object::Dictionary(private)) = d.get_mut(b"JuliePDF") {
                // The rect is already there.
                set_turn(private, None, *rotation);
            }
            Ok(Some((d, ap)))
        }
        AnnotationDto::Line {
            points,
            arrow,
            border,
            ..
        } => {
            check_finite(
                points
                    .iter()
                    .flatten()
                    .chain(&border.color)
                    .chain([&border.width, &border.opacity])
                    .chain(border.dash.iter().flatten()),
            )?;
            if points.len() < 2 {
                return Ok(None);
            }
            Ok(Some((line_dict(points, *arrow, border), line_appearance(points, *arrow, border))))
        }
        // The image objects and `/JuliePDF` (with the PNG stream) are added by `upsert`.
        AnnotationDto::Image { rect, rotation, .. } => {
            check_finite(rect.iter().chain([rotation]))?;
            let r = normalized(*rect);
            if r[2] <= r[0] || r[3] <= r[1] {
                return Err(AppError::InvalidPdf("the image has no size".into()));
            }
            let d = dictionary! { "Subtype" => "Stamp", "Name" => "Image" };
            let mut ap = image_appearance(r, page_rotation);
            turn_appearance(&mut ap, r, *rotation);
            Ok(Some((d, ap)))
        }
    }
}

/// `/BS`: width `w`, solid (`/S /S`) or dashed (`/S /D`, pattern `/D` in pt).
fn border_style(w: f64, dash: Option<Vec<f64>>) -> Dictionary {
    match dash {
        Some(d) => dictionary! { "W" => num(w), "S" => "D", "D" => nums(&d) },
        None => dictionary! { "W" => num(w), "S" => "S" },
    }
}

/// `/C` is the border colour and `/IC` the fill colour, each an empty array
/// when absent (so an update also clears a previously saved colour); `/BS /W`
/// is 0 without a border. `/CA` stays 1: fill and border opacity differ and
/// live in the appearance's `GSf`/`GSs`. `/JuliePDF` keeps both opacities, the
/// presence of border and fill and the geometric rect (`/Rect` is the
/// stroke-expanded bounding box) for the reader.
fn shape_dict(shape: ShapeKind, rect: [f64; 4], border: Option<&Stroke>, fill: Option<&Fill>) -> Dictionary {
    let subtype = match shape {
        ShapeKind::Rect => "Square",
        ShapeKind::Circle => "Circle",
    };
    dictionary! {
        "Subtype" => subtype,
        "C" => border.map_or(Object::Array(Vec::new()), |b| nums(&b.color)),
        "IC" => fill.map_or(Object::Array(Vec::new()), |f| nums(&f.color)),
        "BS" => border_style(border.map_or(0.0, |b| b.width), border.and_then(Stroke::dash_pt)),
        "CA" => 1,
        "JuliePDF" => dictionary! {
            "v" => 1,
            "borderOpacity" => num(border.map_or(1.0, |b| b.opacity)),
            "fillOpacity" => num(fill.map_or(1.0, |f| f.opacity)),
            "hasBorder" => border.is_some(),
            "hasFill" => fill.is_some(),
            "rect" => nums(&rect),
        },
    }
}

/// `/Line` (two points, `/L`) or `/PolyLine` (`/Vertices`); the arrowhead is
/// the line ending `/OpenArrow` at the last point (`/LE`). `/CA` is the
/// stroke opacity, as for ink.
fn line_dict(points: &[[f64; 2]], arrow: bool, border: &Stroke) -> Dictionary {
    let end = if arrow { "OpenArrow" } else { "None" };
    let mut d = dictionary! {
        "C" => nums(&border.color),
        "CA" => num(border.opacity),
        "BS" => border_style(border.width, border.dash_pt()),
        "LE" => vec![Object::Name(b"None".to_vec()), Object::Name(end.as_bytes().to_vec())],
        "JuliePDF" => dictionary! { "v" => 1 },
    };
    if let [a, b] = points {
        d.set("Subtype", "Line");
        d.set("L", nums(&[a[0], a[1], b[0], b[1]]));
    } else {
        d.set("Subtype", "PolyLine");
        d.set("Vertices", nums(&points.concat()));
    }
    d
}

/// `/C` is the background colour; an empty array (transparent) when there is
/// none, so an update also clears the colour of a previously saved version.
/// `/CA` stays 1: the background opacity lives in the appearance's `GS0` (fill
/// only), and `/CA` would also fade the text. `/JuliePDF` keeps the font size,
/// text colour and background opacity at full real precision for the reader
/// (`/DA` numbers are rounded to 3 decimals), and bold and italic when set.
/// `/DA` names the face's font resource and `/DS` its weight and style, for
/// viewers that redraw the box from them.
fn freetext_dict(
    text: &str,
    font_size: f64,
    color: [f64; 3],
    bg: Option<&Background>,
    align: TextAlign,
    face: Face,
) -> Dictionary {
    let da = format!(
        "/{} {} Tf {} {} {} rg",
        face.resource(),
        fmt_num(font_size),
        fmt_num(color[0]),
        fmt_num(color[1]),
        fmt_num(color[2])
    );
    let hex = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    let ds = format!(
        "font: Helvetica,sans-serif {}pt; {}{}color: #{:02X}{:02X}{:02X}",
        fmt_num(font_size),
        if face.is_bold() { "font-weight: bold; " } else { "" },
        if face.is_italic() { "font-style: italic; " } else { "" },
        hex(color[0]),
        hex(color[1]),
        hex(color[2])
    );
    let mut private = dictionary! {
        "v" => 1,
        "fontSize" => num(font_size),
        "textColor" => nums(&color),
        "hasBg" => bg.is_some(),
        "bgOpacity" => num(bg.map_or(1.0, |b| b.opacity)),
    };
    if face.is_bold() {
        private.set("bold", true);
    }
    if face.is_italic() {
        private.set("italic", true);
    }
    dictionary! {
        "Subtype" => "FreeText",
        "Contents" => text_string(text),
        "DA" => Object::String(da.into_bytes(), StringFormat::Literal),
        "DS" => Object::String(ds.into_bytes(), StringFormat::Literal),
        "Q" => match align {
            TextAlign::Left => 0,
            TextAlign::Center => 1,
            TextAlign::Right => 2,
        },
        "C" => bg.map_or(Object::Array(Vec::new()), |b| nums(&b.color)),
        "CA" => 1,
        "BS" => dictionary! { "W" => 0 },
        "JuliePDF" => private,
    }
}

fn normalized(r: [f64; 4]) -> [f64; 4] {
    [r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3])]
}

/// Records the turn of a box-shaped annotation in its `/JuliePDF` dictionary
/// for the reader (`/Rect` is then the turned box's bounds): `rotation` and,
/// unless the dictionary already keeps it, the unturned `rect`. Nothing for
/// an unturned box.
fn set_turn(private: &mut Dictionary, rect: Option<[f64; 4]>, rotation: f64) {
    if rotation == 0.0 {
        return;
    }
    private.set("rotation", num(rotation));
    if let Some(r) = rect {
        private.set("rect", nums(&r));
    }
}

/// A plan's `/Rotate`, normalised to 0..360; it must be a multiple of 90.
fn plan_rotation(rotate: i32) -> Result<i32, AppError> {
    let r = rotate.rem_euclid(360);
    if r % 90 == 0 {
        Ok(r)
    } else {
        Err(AppError::InvalidPdf(format!("invalid page rotation {rotate}")))
    }
}

/// The value of an inheritable page attribute from the nearest ancestor `/Pages` node.
fn inherited<'a>(doc: &'a Document, page: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    let mut node = page.get_deref(b"Parent", doc).and_then(Object::as_dict).ok();
    // Bounded walk: a malformed /Parent cycle must not hang the save.
    for _ in 0..64 {
        let d = node?;
        if let Ok(v) = d.get(key) {
            return Some(v);
        }
        node = d.get_deref(b"Parent", doc).and_then(Object::as_dict).ok();
    }
    None
}

/// Page `id`'s dictionary as a direct kid of `root` with `/Rotate rotate`:
/// the attributes it inherited from its old ancestors are copied into it.
pub(crate) fn flattened_page(doc: &Document, id: ObjectId, root: ObjectId, rotate: i32) -> Result<Dictionary, AppError> {
    let page = doc.get_dictionary(id).map_err(invalid)?;
    let mut dict = page.clone();
    for key in [b"MediaBox".as_slice(), b"CropBox", b"Resources"] {
        if !dict.has(key)
            && let Some(v) = inherited(doc, page, key)
        {
            dict.set(key, v.clone());
        }
    }
    dict.set("Parent", root);
    dict.set("Rotate", rotate);
    Ok(dict)
}

/// Gives a page moved into another document the `/MediaBox` and `/CropBox` it
/// had without saying so (US Letter, as viewers assume, and the media box):
/// otherwise it would inherit those of its new parent and be cropped to them.
pub(crate) fn set_own_boxes(page: &mut Dictionary) {
    if !page.has(b"MediaBox") {
        page.set("MediaBox", nums(&[0.0, 0.0, 612.0, 792.0]));
    }
    if !page.has(b"CropBox")
        && let Ok(media) = page.get(b"MediaBox").cloned()
    {
        page.set("CropBox", media);
    }
}

/// The page's `/Rotate` (inherited through `/Parent`), normalised to 0..360;
/// 0 when absent or not a multiple of 90.
pub(crate) fn page_rotation(doc: &Document, page_id: ObjectId) -> i32 {
    let mut node = doc.get_dictionary(page_id).ok();
    // Bounded walk: a malformed /Parent cycle must not hang the save.
    for _ in 0..64 {
        let Some(d) = node else { break };
        if let Ok(r) = d.get_deref(b"Rotate", doc).and_then(Object::as_i64) {
            let r = r.rem_euclid(360) as i32;
            return if r % 90 == 0 { r } else { 0 };
        }
        node = d.get_deref(b"Parent", doc).and_then(Object::as_dict).ok();
    }
    0
}

fn blend_name(b: Blend) -> &'static str {
    match b {
        Blend::Normal => "normal",
        Blend::Multiply => "multiply",
    }
}

fn check_finite<'a>(values: impl IntoIterator<Item = &'a f64>) -> Result<(), AppError> {
    if values.into_iter().all(|v| v.is_finite()) {
        Ok(())
    } else {
        Err(AppError::InvalidPdf(
            "annotation contains a non-finite number".into(),
        ))
    }
}

/// `/F` Print (bit 3): JuliePDF's annotations print, as they look on screen.
const PRINT_FLAG: i64 = 4;

/// Makes a border dashed with `dash`: `/BS /S /D` with the pattern in `/BS
/// /D`, and the appearance strokes with it (set before anything is drawn,
/// so it applies to every stroke; fills are not affected).
fn set_dash(annot: &mut Dictionary, ap: &mut Appearance, dash: &[f64]) {
    if let Ok(Object::Dictionary(bs)) = annot.get_mut(b"BS") {
        bs.set("S", "D");
        bs.set("D", nums(dash));
    }
    let pattern: Vec<String> = dash.iter().map(|&v| fmt_num(v)).collect();
    let op = format!("[{}] 0 d\n", pattern.join(" ")).into_bytes();
    ap.content.splice(0..0, op.iter().copied());
    if let Some(group) = &mut ap.group {
        group.splice(0..0, op);
    }
}

fn common_entries(d: &mut Dictionary, c: &Common) {
    d.set("Type", "Annot");
    d.set("NM", text_string(&c.id));
    d.set(
        "M",
        Object::String(pdf_date(&c.modified_at).into_bytes(), StringFormat::Literal),
    );
    let author = if c.author.is_empty() { "JuliePDF" } else { &c.author };
    d.set("T", text_string(author));
    d.set("F", PRINT_FLAG);
}

fn num(v: f64) -> Object {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        Object::Integer(v as i64)
    } else {
        Object::Real(v as f32)
    }
}

fn nums(values: &[f64]) -> Object {
    Object::Array(values.iter().map(|&v| num(v)).collect())
}

/// Adds the form XObject for an appearance whose content uses absolute
/// user-space coordinates (and its transparency group form, if any) to `doc`.
/// `image` is the image XObject an image appearance paints as `/Im0`.
fn add_appearance(doc: &mut Document, ap: &Appearance, image: Option<ObjectId>) -> Result<ObjectId, AppError> {
    let mut gs =
        dictionary! { "Type" => "ExtGState", "CA" => num(ap.opacity), "ca" => num(ap.opacity) };
    if ap.multiply {
        gs.set("BM", "Multiply");
    }
    let mut gstates = dictionary! { "GS0" => gs };
    for g in &ap.gstates {
        let mut d = dictionary! { "Type" => "ExtGState" };
        if let Some(o) = g.fill_opacity {
            d.set("ca", num(o));
        }
        if let Some(o) = g.stroke_opacity {
            d.set("CA", num(o));
        }
        gstates.set(g.name, d);
    }
    let mut resources = dictionary! { "ExtGState" => gstates };
    if let Some(group) = &ap.group {
        // Isolated knockout group drawing opaque paths: the outer stream's GS0
        // applies opacity and blend mode once to the composited group.
        let dict = dictionary! {
            "Type" => "XObject",
            "Subtype" => "Form",
            "FormType" => 1,
            "BBox" => nums(&ap.bbox),
            "Resources" => Dictionary::new(),
            "Group" => dictionary! { "S" => "Transparency", "I" => true, "K" => true },
        };
        let id = doc.add_object(compressed_stream(dict, group)?);
        resources.set("XObject", dictionary! { "Fm0" => id });
    }
    if ap.image {
        let im = image.ok_or_else(|| AppError::InvalidPdf("image appearance without an image".into()))?;
        resources.set("XObject", dictionary! { "Im0" => im });
    }
    if let Some(face) = ap.font {
        let mut fonts = dictionary! {
            face.resource() => dictionary! {
                "Type" => "Font",
                "Subtype" => "Type1",
                "BaseFont" => face.base_font(),
                "Encoding" => "WinAnsiEncoding",
            },
        };
        if !ap.symbols.is_empty() {
            fonts.set(symbols::RESOURCE, add_symbol_font(doc, &ap.symbols, face.is_bold())?);
        }
        resources.set("Font", fonts);
    }
    let matrix = ap.matrix.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Form",
        "FormType" => 1,
        "BBox" => nums(&ap.bbox),
        "Matrix" => nums(&matrix),
        "Resources" => resources,
    };
    Ok(doc.add_object(compressed_stream(dict, &ap.content)?))
}

/// Embeds the symbol font with only `glyphs`. Strings drawn with it hold glyph
/// ids; `/ToUnicode` maps them back to characters, for search and copy.
fn add_symbol_font(doc: &mut Document, glyphs: &Glyphs, bold: bool) -> Result<ObjectId, AppError> {
    let file = symbols::subset(glyphs.keys().copied(), bold);
    let length = file.len() as i64;
    let file = doc.add_object(compressed_stream(dictionary! { "Length1" => length }, &file)?);
    // Subsets are told apart by a tag of six letters: here from the glyphs.
    let mut hash = glyphs.keys().fold(0xcbf2_9ce4_u32, |h, &g| (h ^ u32::from(g)).wrapping_mul(0x0100_0193));
    let mut name = String::new();
    for _ in 0..6 {
        name.push(char::from(b'A' + (hash % 26) as u8));
        hash /= 26;
    }
    name.push_str(if bold { "+DejaVuSans-Bold" } else { "+DejaVuSans" });
    let name = Object::Name(name.into_bytes());
    let descriptor = doc.add_object(dictionary! {
        "Type" => "FontDescriptor",
        "FontName" => name.clone(),
        "Flags" => 4,
        "FontBBox" => nums(&symbols::bounds(bold)),
        "ItalicAngle" => 0,
        "Ascent" => 928,
        "Descent" => -236,
        "CapHeight" => 729,
        "StemV" => if bold { 160 } else { 80 },
        "FontFile2" => file,
    });
    let mut widths: Vec<Object> = Vec::new();
    for &id in glyphs.keys() {
        widths.push(i64::from(id).into());
        widths.push(nums(&[f64::from(symbols::glyph_width(id, bold))]));
    }
    let font = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "CIDFontType2",
        "BaseFont" => name.clone(),
        "CIDSystemInfo" => dictionary! {
            "Registry" => Object::string_literal("Adobe"),
            "Ordering" => Object::string_literal("Identity"),
            "Supplement" => 0,
        },
        "FontDescriptor" => descriptor,
        "W" => widths,
        "CIDToGIDMap" => "Identity",
    });
    let unicode = doc.add_object(compressed_stream(Dictionary::new(), to_unicode(glyphs).as_bytes())?);
    Ok(doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type0",
        "BaseFont" => name,
        "Encoding" => "Identity-H",
        "DescendantFonts" => vec![Object::Reference(font)],
        "ToUnicode" => unicode,
    }))
}

/// The `/ToUnicode` CMap of `glyphs` (all characters are below U+10000).
fn to_unicode(glyphs: &Glyphs) -> String {
    let mut s = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n\
         /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n\
         /CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n\
         1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    let entries: Vec<String> =
        glyphs.iter().map(|(id, c)| format!("<{id:04X}> <{:04X}>\n", u32::from(*c))).collect();
    // A block holds at most 100 entries.
    for block in entries.chunks(100) {
        s.push_str(&format!("{} beginbfchar\n{}endbfchar\n", block.len(), block.concat()));
    }
    s.push_str("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n");
    s
}

/// A Flate-compressed stream (uncompressed if that is not smaller). Uses the
/// fast level: lopdf's `Stream::compress` uses the best level, which costs
/// about 0.25 ms per pen-stroke appearance for a few percent of size.
fn compressed_stream(mut dict: Dictionary, content: &[u8]) -> Result<Stream, AppError> {
    use flate2::{Compression, write::ZlibEncoder};
    use std::io::Write;
    let mut enc = ZlibEncoder::new(Vec::with_capacity(content.len() / 2), Compression::fast());
    enc.write_all(content).map_err(|e| AppError::Io(e.to_string()))?;
    let packed = enc.finish().map_err(|e| AppError::Io(e.to_string()))?;
    if packed.len() < content.len() {
        dict.set("Filter", "FlateDecode");
        Ok(Stream::new(dict, packed))
    } else {
        Ok(Stream::new(dict, content.to_vec()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pdf::reader::read_annotations;

    #[test]
    fn numbers_are_integers_when_whole() {
        assert_eq!(num(4.0), Object::Integer(4));
        assert_eq!(num(0.5), Object::Real(0.5));
    }

    #[test]
    fn blank_pdf_is_valid_one_page_a4_and_supports_incremental_save() {
        let bytes = blank_pdf(A4_WIDTH, A4_HEIGHT).unwrap();
        let doc = load_document(&bytes).unwrap();
        let pages = doc.get_pages();
        assert_eq!(pages.len(), 1);
        let page = doc.get_dictionary(pages[&1]).unwrap();
        let media = page.get(b"MediaBox").unwrap().as_array().unwrap();
        assert_eq!(media, &[Object::Integer(0), Object::Integer(0), Object::Integer(595), Object::Integer(842)]);

        let ann = AnnotationDto::Ink {
            common: Common {
                id: "n1".into(),
                page: 0,
                source_ref: None,
                modified_at: "2026-12-07T10:00:00Z".into(),
                author: "JuliePDF".into(),
                flattened: false,
            },
            strokes: vec![vec![[10.0, 20.0], [30.0, 40.0]]],
            color: [0.0, 0.0, 0.0],
            width: 2.0,
            opacity: 1.0,
            blend: Blend::Normal,
            role: InkRole::Pen,
            pressure: None,
        };
        let (saved, refs) = write_incremental(&bytes, &[ann], &[]).unwrap();
        assert!(refs.contains_key("n1"));
        let reloaded = load_document(&saved).unwrap();
        assert_eq!(reloaded.get_pages().len(), 1);
        assert_eq!(read_annotations(&saved).unwrap().len(), 1);
    }
}

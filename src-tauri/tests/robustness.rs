//! Damaged and unusual files: annotations and page changes must land on the
//! page they were made on, and the saved file must open without repair.
#[allow(dead_code)]
mod fixtures;

use fixtures::{form_pdf, nested_pages_pdf, simple_pdf, xref_stream_pdf};
use juliepdf_lib::pdf::dto::{AnnotationDto, PageSources, PageSpec};
use juliepdf_lib::pdf::merge::merge_documents;
use juliepdf_lib::pdf::reader::{read_annotations, read_document};
use juliepdf_lib::pdf::writer::{write_incremental, write_incremental_from, write_incremental_with_pages};
use lopdf::xref::XrefType;
use lopdf::{Dictionary, Document, Object, ObjectId, dictionary};

fn ink(page: u32) -> AnnotationDto {
    serde_json::from_value(serde_json::json!({
        "kind": "ink", "id": format!("ink-{page}"), "page": page, "sourceRef": null,
        "modifiedAt": "2026-01-01T00:00:00Z", "author": "J", "strokes": [[[10, 10], [20, 30]]],
        "color": [1, 0, 0], "width": 2, "opacity": 1, "blend": "normal", "role": "pen",
    }))
    .unwrap()
}

/// `src` with `f` applied, written with a classic cross-reference table.
fn edit(src: &[u8], f: impl FnOnce(&mut Document)) -> Vec<u8> {
    let mut doc = Document::load_mem(src).unwrap();
    f(&mut doc);
    doc.reference_table.cross_reference_type = XrefType::CrossReferenceTable;
    let mut out = Vec::new();
    doc.save_to(&mut out).unwrap();
    out
}

fn pages(doc: &Document) -> Vec<ObjectId> {
    doc.page_iter().collect()
}

fn page_root(doc: &Document) -> ObjectId {
    doc.catalog().unwrap().get(b"Pages").and_then(Object::as_reference).unwrap()
}

fn annot_count(doc: &Document, page: ObjectId) -> usize {
    doc.get_dictionary(page)
        .unwrap()
        .get_deref(b"Annots", doc)
        .and_then(Object::as_array)
        .map_or(0, Vec::len)
}

/// Offset of the last `startxref` and the number after it.
fn last_startxref(bytes: &[u8]) -> (usize, usize) {
    let at = bytes.windows(9).rposition(|w| w == b"startxref").unwrap();
    let digits: Vec<u8> =
        bytes[at + 9..].iter().copied().skip_while(u8::is_ascii_whitespace).take_while(u8::is_ascii_digit).collect();
    (at, String::from_utf8(digits).unwrap().parse().unwrap())
}

/// The file is read as written: no cross-reference repair needed, one
/// annotation on the first page.
fn assert_clean(bytes: &[u8]) {
    let doc = Document::load_mem(bytes).unwrap();
    assert_eq!(doc.xref_recovery, None);
    assert_eq!(annot_count(&doc, pages(&doc)[0]), 1);
}

#[test]
fn bytes_before_the_header_do_not_shift_the_new_offsets() {
    for (pdf, marker) in [(simple_pdf(2), &b"xref"[..]), (xref_stream_pdf(), b"")] {
        let mut src = b"HTTP/1.1 200 OK\r\n\r\n".to_vec();
        let junk = src.len();
        src.extend(pdf);
        let (out, _) = write_incremental(&src, &[ink(0)], &[]).unwrap();
        assert!(out.starts_with(&src));
        // Offsets count from the header, as in the rest of the file.
        let (_, xref) = last_startxref(&out);
        assert!(out[junk + xref..].starts_with(marker) && out[junk + xref].is_ascii_alphanumeric());
        assert_clean(&out);
    }
}

#[test]
fn saving_a_file_with_a_broken_end_writes_a_whole_file() {
    let whole = simple_pdf(2);
    let (at, _) = last_startxref(&whole);
    let with_end = |end: &[u8]| [&whole[..at], end].concat();
    let mut junk = whole.clone();
    junk.extend(b"\n<!-- appended by a web server -->\n".repeat(60));
    for src in [with_end(b""), with_end(b"startxref\n999999\n%%EOF"), with_end(b"startxref\n0\n%%EOF"), junk] {
        let (out, refs) = write_incremental(&src, &[ink(0)], &[]).unwrap();
        // The unusable cross-reference data is gone: other viewers stopped
        // reading at it and did not see what was appended.
        assert_eq!(out.windows(9).filter(|w| w == b"startxref").count(), 1);
        assert_clean(&out);
        let back = read_annotations(&out).unwrap();
        assert_eq!(back.len(), 1);
        // The next save is an ordinary incremental one that finds the annotation.
        let AnnotationDto::Ink { mut common, strokes, color, opacity, blend, role, pressure, .. } = back[0].clone() else {
            panic!("not ink")
        };
        assert_eq!(common.source_ref.as_ref(), refs.get("ink-0"));
        common.page = 1;
        let moved = AnnotationDto::Ink { common, strokes, color, width: 5.0, opacity, blend, role, pressure };
        let (again, _) = write_incremental(&out, &[moved], &[]).unwrap();
        assert!(again.starts_with(&out));
        let doc = Document::load_mem(&again).unwrap();
        assert_eq!(pages(&doc).iter().map(|&p| annot_count(&doc, p)).collect::<Vec<_>>(), [0, 1]);
    }
}

#[test]
fn pages_without_a_type_keep_their_place() {
    // A page whose /Type is missing or wrong is still a page (as in pdf.js).
    for wrong in [None, Some("page")] {
        let src = edit(&simple_pdf(3), |doc| {
            let id = pages(doc)[1];
            let page = doc.get_dictionary_mut(id).unwrap();
            page.remove(b"Type");
            if let Some(t) = wrong {
                page.set("Type", t);
            }
        });
        let (out, _) = write_incremental(&src, &[ink(2)], &[]).unwrap();
        let back = read_annotations(&out).unwrap();
        assert!(matches!(&back[..], [AnnotationDto::Ink { common, .. }] if common.page == 2));
        assert_eq!(read_document(&out).unwrap().bookmarks.len(), 3);
    }
}

#[test]
fn page_tree_nodes_without_a_type_are_followed() {
    let count = pages(&Document::load_mem(&nested_pages_pdf()).unwrap()).len();
    let src = edit(&nested_pages_pdf(), |doc| {
        for o in doc.objects.values_mut() {
            if let Ok(d) = o.as_dict_mut()
                && d.has_type(b"Pages")
            {
                d.remove(b"Type");
            }
        }
    });
    assert_eq!(read_document(&src).unwrap().bookmarks.len(), count);
    let (out, _) = write_incremental(&src, &[ink(1)], &[]).unwrap();
    let back = read_annotations(&out).unwrap();
    assert!(matches!(&back[..], [AnnotationDto::Ink { common, .. }] if common.page == 1));
}

#[test]
fn a_page_tree_that_contains_itself_is_read_once() {
    let src = edit(&simple_pdf(3), |doc| {
        let root = page_root(doc);
        let node = doc.get_dictionary_mut(root).unwrap();
        let mut kids = node.get(b"Kids").unwrap().as_array().unwrap().clone();
        kids.push(root.into());
        node.set("Kids", kids);
    });
    assert_eq!(read_document(&src).unwrap().bookmarks.len(), 3);
}

#[test]
fn an_annotation_array_shared_by_pages_is_not_shared_any_more() {
    let src = edit(&simple_pdf(3), |doc| {
        let shared = doc.add_object(Vec::<Object>::new());
        for id in pages(doc) {
            doc.get_dictionary_mut(id).unwrap().set("Annots", shared);
        }
    });
    let (out, _) = write_incremental(&src, &[ink(1)], &[]).unwrap();
    let doc = Document::load_mem(&out).unwrap();
    assert_eq!(pages(&doc).iter().map(|&p| annot_count(&doc, p)).collect::<Vec<_>>(), [0, 1, 0]);
}

/// A document whose page tree root crops every page to 100 x 100.
fn cropped_by_root() -> Vec<u8> {
    edit(&simple_pdf(2), |doc| {
        let root = page_root(doc);
        doc.get_dictionary_mut(root)
            .unwrap()
            .set("CropBox", vec![0.into(), 0.into(), 100.into(), 100.into()]);
    })
}

/// The page's own /CropBox, as whole numbers.
fn own_crop(doc: &Document, page: ObjectId) -> Vec<i64> {
    let crop = doc.get_dictionary(page).unwrap().get_deref(b"CropBox", doc).and_then(Object::as_array);
    crop.unwrap().iter().map(|v| v.as_i64().unwrap()).collect()
}

#[test]
fn merged_and_pasted_pages_do_not_inherit_the_target_crop() {
    let merged = merge_documents(&[cropped_by_root(), simple_pdf(1)]).unwrap();
    let doc = Document::load_mem(&merged).unwrap();
    assert_eq!(own_crop(&doc, pages(&doc)[2]), [0, 0, 595, 842]);

    let sources = PageSources::from([("src1".to_string(), std::sync::Arc::new(simple_pdf(1)))]);
    let plan = [
        PageSpec::Source { index: 0, rotate: 0 },
        PageSpec::Foreign { file: "src1".into(), index: 0, rotate: 0 },
    ];
    let (out, _) = write_incremental_from(&cropped_by_root(), &[], &[], Some(&plan), &[], None, None, &sources).unwrap();
    let doc = Document::load_mem(&out).unwrap();
    assert_eq!(own_crop(&doc, pages(&doc)[1]), [0, 0, 595, 842]);
}

#[test]
fn a_dangling_reference_does_not_reach_into_the_other_document() {
    // Object 5 is missing in the second file but exists in the first.
    let base = simple_pdf(4);
    assert!(Document::load_mem(&base).unwrap().has_object((5, 0)));
    let second = edit(&simple_pdf(1), |doc| {
        doc.renumber_objects_with(20);
        let page = pages(doc)[0];
        let content = doc.get_dictionary(page).unwrap().get(b"Contents").unwrap().clone();
        doc.get_dictionary_mut(page)
            .unwrap()
            .set("Contents", vec![content, Object::Reference((5, 0))]);
    });
    let merged = merge_documents(&[base, second]).unwrap();
    let doc = Document::load_mem(&merged).unwrap();
    let last = *pages(&doc).last().unwrap();
    let contents = doc.get_dictionary(last).unwrap().get(b"Contents").unwrap().as_array().unwrap();
    assert!(contents.iter().skip(1).all(|c| !matches!(c, Object::Reference(_))), "{contents:?}");
}

#[test]
fn merging_counts_the_pages_of_a_file_with_a_wrong_count() {
    let wrong = edit(&nested_pages_pdf(), |doc| {
        for o in doc.objects.values_mut() {
            if let Ok(d) = o.as_dict_mut()
                && d.has_type(b"Pages")
            {
                d.set("Count", 1);
            }
        }
    });
    let n = pages(&Document::load_mem(&wrong).unwrap()).len();
    let merged = merge_documents(&[wrong, form_pdf("a")]).unwrap();
    let doc = Document::load_mem(&merged).unwrap();
    assert_eq!(doc.get_dictionary(page_root(&doc)).unwrap().get(b"Count").unwrap().as_i64().unwrap() as usize, n + 1);
}

#[test]
fn numbers_too_large_for_the_page_are_not_read() {
    // 1e60 does not fit a PDF real: it was sent to the app as `null`.
    let huge = format!("1{}", "0".repeat(60));
    let src = edit(&simple_pdf(1), |doc| {
        let nums = |v: &[i64]| v.iter().map(|&n| n.into()).collect::<Vec<Object>>();
        let annot = |subtype: &str| -> Dictionary {
            dictionary! { "Type" => "Annot", "Subtype" => subtype, "Rect" => nums(&[0, 0, 9, 9]), "C" => nums(&[1, 0, 0]) }
        };
        let mut ink = annot("Ink");
        ink.set("InkList", vec![Object::Array(nums(&[1, 2, 777777, 4]))]);
        let mut mark = annot("Highlight");
        mark.set("QuadPoints", nums(&[1, 2, 777777, 4, 5, 6, 7, 8]));
        let ids: Vec<Object> = [ink, mark].map(|d| doc.add_object(d).into()).to_vec();
        let page = pages(doc)[0];
        doc.get_dictionary_mut(page).unwrap().set("Annots", ids);
    });
    let src = String::from_utf8_lossy(&src).replace("777777", &format!("{huge}.0"));
    let json = serde_json::to_value(read_annotations(src.as_bytes()).unwrap()).unwrap();
    assert!(!json.to_string().contains("[null") && !json.to_string().contains(",null,"), "{json}");
}

#[test]
fn a_page_plan_for_a_damaged_file_is_written() {
    let whole = simple_pdf(3);
    let (at, _) = last_startxref(&whole);
    let plan = [PageSpec::Source { index: 2, rotate: 90 }, PageSpec::Source { index: 0, rotate: 0 }];
    let (out, _) = write_incremental_with_pages(&whole[..at], &[ink(0)], &[], Some(&plan)).unwrap();
    assert_clean(&out);
    assert_eq!(pages(&Document::load_mem(&out).unwrap()).len(), 2);
}

#[test]
fn absurd_object_numbers_do_not_crash() {
    // lopdf panics when it runs out of object numbers, and a panic ends the app.
    for size in ["4294967296", "4294967295", "9223372036854775807", "-9223372036854775808"] {
        let src = String::from_utf8_lossy(&simple_pdf(1)).into_owned();
        let at = src.rfind("/Size ").unwrap() + 6;
        let end = at + src[at..].find(|c: char| !c.is_ascii_digit()).unwrap();
        let src = format!("{}{size}{}", &src[..at], &src[end..]);
        let (out, _) = write_incremental(src.as_bytes(), &[ink(0)], &[]).unwrap();
        assert_eq!(read_annotations(&out).unwrap().len(), 1);
        merge_documents(&[src.clone().into_bytes(), src.into_bytes()]).unwrap();
    }
    let src = String::from_utf8_lossy(&simple_pdf(1)).replace("trailer", "4294967295 0 obj\n<<>>\nendobj\ntrailer");
    // Refused or saved, but no panic.
    let _ = write_incremental(src.as_bytes(), &[ink(0)], &[]);
    let _ = merge_documents(&[src.clone().into_bytes(), src.into_bytes()]);
}

#[test]
fn pages_the_app_does_not_show_are_kept() {
    // The page tree says one page but lists three: pdf.js shows only the first.
    let src = edit(&simple_pdf(3), |doc| {
        let root = page_root(doc);
        doc.get_dictionary_mut(root).unwrap().set("Count", 1);
    });
    let plan = [PageSpec::Source { index: 0, rotate: 90 }, PageSpec::Kept { index: 1 }, PageSpec::Kept { index: 2 }];
    let marks = [true];
    let (out, _) =
        write_incremental_from(&src, &[], &[], Some(&plan), &[], None, Some(&marks), &PageSources::new()).unwrap();
    let before = pages(&Document::load_mem(&src).unwrap());
    let doc = Document::load_mem(&out).unwrap();
    assert_eq!(pages(&doc), before);
    assert_eq!(doc.get_dictionary(page_root(&doc)).unwrap().get(b"Count").unwrap().as_i64().unwrap(), 3);
    assert_eq!(read_document(&out).unwrap().bookmarks, [true, false, false]);
}

#[test]
fn a_missing_page_keeps_its_place_when_pages_change() {
    let src = edit(&simple_pdf(2), |doc| {
        let root = page_root(doc);
        let node = doc.get_dictionary_mut(root).unwrap();
        let mut kids = node.get(b"Kids").unwrap().as_array().unwrap().clone();
        kids.insert(1, Object::Reference((900, 0)));
        node.set("Kids", kids);
        node.set("Count", 3);
    });
    let plan = [PageSpec::Source { index: 0, rotate: 90 }, PageSpec::Kept { index: 1 }, PageSpec::Source { index: 2, rotate: 0 }];
    let (out, _) = write_incremental_with_pages(&src, &[ink(2)], &[], Some(&plan)).unwrap();
    let back = read_annotations(&out).unwrap();
    assert!(matches!(&back[..], [AnnotationDto::Ink { common, .. }] if common.page == 2));
}

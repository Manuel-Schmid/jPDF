//! The bundled font text boxes draw the characters with that Helvetica's
//! WinAnsi encoding lacks (maths symbols, arrows, Greek, Cyrillic, extended
//! Latin): DejaVu Sans, trimmed by `scripts/trimSymbolFont.py`. Only the glyphs
//! a box uses are embedded in the PDF.
//!
//! The fonts are our own files, so they are read without validation: one
//! Unicode `cmap` (format 4), 32-bit `loca` offsets, one `hmtx` entry per glyph.

use std::collections::{BTreeMap, BTreeSet};

static REGULAR: &[u8] = include_bytes!("../../fonts/symbols.ttf");
static BOLD: &[u8] = include_bytes!("../../fonts/symbols-bold.ttf");

/// Font resource name of the symbol font in an appearance stream.
pub const RESOURCE: &str = "JpSym";

/// Glyphs a text box uses, with the character each stands for.
pub type Glyphs = BTreeMap<u16, char>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Glyph {
    pub id: u16,
    /// Advance width, 1/1000 em.
    pub width: u16,
}

fn data(bold: bool) -> &'static [u8] {
    if bold { BOLD } else { REGULAR }
}

fn u16_at(d: &[u8], at: usize) -> u16 {
    u16::from_be_bytes([d[at], d[at + 1]])
}

fn u32_at(d: &[u8], at: usize) -> usize {
    u32::from_be_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) as usize
}

fn table(d: &'static [u8], tag: &[u8; 4]) -> &'static [u8] {
    (0..usize::from(u16_at(d, 4)))
        .map(|i| 12 + 16 * i)
        .find(|&at| &d[at..at + 4] == tag)
        .map(|at| &d[u32_at(d, at + 8)..][..u32_at(d, at + 12)])
        .unwrap_or_default()
}

/// The format 4 subtable of `cmap` (characters up to U+FFFF).
fn cmap(d: &'static [u8]) -> &'static [u8] {
    let t = table(d, b"cmap");
    (0..usize::from(u16_at(t, 2)))
        .map(|i| &t[u32_at(t, 4 + 8 * i + 4)..])
        .find(|s| u16_at(s, 0) == 4)
        .unwrap_or_default()
}

fn glyph_id(map: &[u8], c: char) -> Option<u16> {
    let c = u16::try_from(u32::from(c)).ok()?;
    let seg2 = usize::from(u16_at(map, 6)); // twice the number of segments
    let (ends, starts) = (14, 16 + seg2);
    let i = (0..seg2).step_by(2).find(|i| u16_at(map, ends + i) >= c)?;
    let start = u16_at(map, starts + i);
    if start > c {
        return None;
    }
    let delta = u16_at(map, starts + seg2 + i);
    let range_at = starts + 2 * seg2 + i;
    let id = match usize::from(u16_at(map, range_at)) {
        0 => c.wrapping_add(delta),
        offset => match u16_at(map, range_at + offset + 2 * usize::from(c - start)) {
            0 => 0,
            g => g.wrapping_add(delta),
        },
    };
    (id != 0).then_some(id)
}

fn thousandths(units: u16, upem: u16) -> u16 {
    let upem = u32::from(upem);
    ((u32::from(units) * 1000 + upem / 2) / upem) as u16
}

fn width(d: &'static [u8], id: u16) -> u16 {
    thousandths(u16_at(table(d, b"hmtx"), 4 * usize::from(id)), u16_at(table(d, b"head"), 18))
}

/// The symbol font's glyph for `c`; None if it has none.
pub fn glyph(c: char, bold: bool) -> Option<Glyph> {
    let d = data(bold);
    glyph_id(cmap(d), c).map(|id| Glyph { id, width: width(d, id) })
}

/// Width of glyph `id`, 1/1000 em.
pub fn glyph_width(id: u16, bold: bool) -> u16 {
    width(data(bold), id)
}

/// Box around all glyphs of the font, 1/1000 em.
pub fn bounds(bold: bool) -> [f64; 4] {
    let head = table(data(bold), b"head");
    let upem = f64::from(u16_at(head, 18));
    [36, 38, 40, 42].map(|at| (f64::from(u16_at(head, at) as i16) * 1000.0 / upem).round())
}

/// Outline of glyph `id` (empty for spaces).
fn outline(d: &'static [u8], id: u16) -> &'static [u8] {
    let loca = table(d, b"loca");
    let at = 4 * usize::from(id);
    &table(d, b"glyf")[u32_at(loca, at)..u32_at(loca, at + 4)]
}

/// Glyphs a composite glyph (an accented letter, say) is put together from.
fn components(outline: &[u8]) -> Vec<u16> {
    let mut out = Vec::new();
    if outline.is_empty() || u16_at(outline, 0) < 0x8000 {
        return out; // a simple glyph: contour count not negative
    }
    let mut at = 10;
    loop {
        let flags = u16_at(outline, at);
        out.push(u16_at(outline, at + 2));
        at += 4 + if flags & 0x0001 != 0 { 4 } else { 2 };
        at += match flags {
            f if f & 0x0008 != 0 => 2, // one scale
            f if f & 0x0040 != 0 => 4, // x and y scale
            f if f & 0x0080 != 0 => 8, // 2x2 matrix
            _ => 0,
        };
        if flags & 0x0020 == 0 {
            return out;
        }
    }
}

/// A TrueType font with only the outlines and widths of `ids` (and what they
/// are composed of). Glyphs keep their ids: the tables indexed by glyph stay
/// full length, but are nearly all zeros or repeats and compress to little.
pub fn subset(ids: impl IntoIterator<Item = u16>, bold: bool) -> Vec<u8> {
    let d = data(bold);
    let mut keep = BTreeSet::from([0]);
    let mut todo: Vec<u16> = ids.into_iter().collect();
    while let Some(id) = todo.pop() {
        if keep.insert(id) {
            todo.extend(components(outline(d, id)));
        }
    }
    let count = u16_at(table(d, b"maxp"), 4);
    let (mut glyf, mut loca, mut hmtx) = (Vec::new(), Vec::new(), Vec::new());
    for id in 0..count {
        loca.extend((glyf.len() as u32).to_be_bytes());
        if keep.contains(&id) {
            glyf.extend(outline(d, id));
            glyf.resize(glyf.len().next_multiple_of(4), 0);
            hmtx.extend(&table(d, b"hmtx")[4 * usize::from(id)..][..4]);
        } else {
            hmtx.extend([0; 4]);
        }
    }
    loca.extend((glyf.len() as u32).to_be_bytes());
    let mut head = table(d, b"head").to_vec();
    head[8..12].fill(0); // checkSumAdjustment, set below
    assemble(&[
        (b"glyf", glyf),
        (b"head", head),
        (b"hhea", table(d, b"hhea").to_vec()),
        (b"hmtx", hmtx),
        (b"loca", loca),
        (b"maxp", table(d, b"maxp").to_vec()),
    ])
}

fn checksum(d: &[u8]) -> u32 {
    d.chunks(4).fold(0, |sum, c| {
        let mut word = [0; 4];
        word[..c.len()].copy_from_slice(c);
        sum.wrapping_add(u32::from_be_bytes(word))
    })
}

/// A TrueType file of `tables`, sorted by tag.
fn assemble(tables: &[(&[u8; 4], Vec<u8>)]) -> Vec<u8> {
    let n = tables.len() as u16;
    let log = n.ilog2() as u16;
    let range = 16 << log;
    let mut out = vec![0, 1, 0, 0];
    for v in [n, range, log, 16 * n - range] {
        out.extend(v.to_be_bytes());
    }
    let mut body = Vec::new();
    let start = 12 + 16 * tables.len();
    let mut head_at = 0;
    for (tag, t) in tables {
        let at = start + body.len();
        if *tag == b"head" {
            head_at = at;
        }
        out.extend(*tag);
        for v in [checksum(t), at as u32, t.len() as u32] {
            out.extend(v.to_be_bytes());
        }
        body.extend(t);
        body.resize(body.len().next_multiple_of(4), 0);
    }
    out.extend(body);
    let adjustment = 0xB1B0_AFBA_u32.wrapping_sub(checksum(&out));
    out[head_at + 8..head_at + 12].copy_from_slice(&adjustment.to_be_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_the_supported_scripts_in_both_weights() {
        for c in "∫≤≥≠≈∑√∞∂∈∀⇒ℝ→←αβπΩЖяЇāčőłşığầ₁ⁿ✓−".chars() {
            assert!(glyph(c, false).is_some() && glyph(c, true).is_some(), "{c}");
        }
        for c in "aÄ€–あ😀م\n\u{FFFF}".chars() {
            assert_eq!(glyph(c, false), None, "{c:?}");
        }
    }

    #[test]
    fn widths_match_the_screen_side() {
        let table = include_str!("../../../src/core/geometry/symbolWidths.ts");
        let mut checked = 0;
        for row in table.lines().filter_map(|l| l.trim().strip_prefix("[0x")) {
            let (first, rest) = row.split_once(',').unwrap();
            let first = u32::from_str_radix(first, 16).unwrap();
            for (bold, widths) in [(false, rest.split('\'').nth(1)), (true, rest.split('\'').nth(3))] {
                for (c, w) in (first..).zip(widths.unwrap().split(' ')) {
                    let g = glyph(char::from_u32(c).unwrap(), bold).unwrap();
                    assert_eq!(g.width.to_string(), w, "U+{c:04X}");
                    checked += 1;
                }
            }
        }
        assert!(checked > 4000);
    }

    #[test]
    fn different_letters_have_different_glyphs() {
        // Look-alikes must stay apart, or copied text would change script.
        let ids: BTreeSet<u16> = "ΑАΒВΟО".chars().map(|c| glyph(c, false).unwrap().id).collect();
        assert_eq!(ids.len(), 6);
    }

    /// `subset` of `text` read back as a font.
    fn subset_of(text: &str) -> &'static [u8] {
        Vec::leak(subset(text.chars().map(|c| glyph(c, false).unwrap().id), false))
    }

    #[test]
    fn subset_keeps_only_the_glyphs_used() {
        let font = subset_of("∫");
        let (used, unused) = (glyph('∫', false).unwrap(), glyph('α', false).unwrap());
        assert!(outline(font, used.id).starts_with(outline(REGULAR, used.id)));
        assert_eq!(width(font, used.id), used.width);
        assert!(outline(font, unused.id).is_empty());
        assert_eq!(checksum(font), 0xB1B0_AFBA);
    }

    #[test]
    fn subset_keeps_the_parts_of_composed_letters() {
        let id = glyph('č', false).unwrap().id;
        let parts = components(outline(REGULAR, id));
        assert!(!parts.is_empty());
        let font = subset_of("č");
        for p in parts {
            assert!(!outline(font, p).is_empty());
        }
    }
}

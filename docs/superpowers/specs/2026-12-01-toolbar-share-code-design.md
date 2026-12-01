# Toolbar share codes (#25, first part)

## Why

Move a toolbar (tools and their settings) to another PC, or hand it to
someone else, by copy and paste: chat, email, a note to yourself. No files,
accounts, servers or network calls.

## Goals

- Settings → Tools: **Copy toolbar code** puts the current toolbar on the
  clipboard as one line of text.
- A paste box in the same section: pasting a code shows a preview of the
  toolbar it holds, with **Replace my toolbar** / **Cancel**.
- Replacing works like applying a built-in preset: the notification offers
  **Undo**.

## Non-goals (for now)

Saved user presets, sharing a single tool, preset files, a sync folder,
reading the clipboard automatically, detecting codes on Ctrl+V. Each can
come later. The code format leaves room for them.

## Anti-goals

- An import that can break the toolbar or lose the user's setup without
  an Undo.
- Anything that runs on the drawing or rendering path.

## Approaches considered

- **A. Read the clipboard when Settings → Tools opens, plus a button.** It
  notices codes by itself, but newer macOS versions may show an
  "Allow paste?" prompt.
- **B. Paste box only.** Picked by the maintainer: explicit, the same on
  every OS, no clipboard reads the user didn't ask for.
- **C. Detect codes on Ctrl+V anywhere.** Rejected: competes with pasting
  annotations and pages.

## Design

- **Format:** `jpdf1:` + base64url(deflate-raw(JSON)). The JSON is
  `{ toolbar: [{ type, settings, locked? }] }`, the `PresetTool` shape from
  `toolPresets.ts`, with no instance ids. The `1` is the format version.
  Compression uses the built-in `CompressionStream`. A 7-tool toolbar comes
  out at roughly 200–400 characters.
- **Decoding** trims whitespace, accepts the code with or without line
  breaks, and rejects a wrong prefix, bad base64, bad JSON or an empty
  toolbar with a short inline message ("This isn't a toolbar code").
- **Cleanup:** a code is text from anyone, so import is stricter than
  loading `settings.json` (which trusts its own file). Retired tools are
  migrated (same table as on load), unknown tool types are dropped, a tool
  that allows one instance keeps its first, Select/Lasso/Eraser are put in
  front (`withEditingToolsFirst`), and each tool's settings keep only the
  keys its `defaultSettings` has, with a value of the same kind (number,
  string, boolean, array, or object/null); missing keys come from the
  defaults. So a code from a newer app version still imports whatever this
  version understands. AI tools are kept even while AI is off (they stay
  hidden, as in a saved toolbar).
- **Preview:** the tools as toolbar buttons (icons and colours), shown as
  soon as a valid code is in the box, nothing else.
- **Replace:** goes through `store.applyPreset`'s path (fresh instance ids,
  an Undo toast: "Toolbar replaced from code").
- **No new permissions or packages:** `clipboard-manager:allow-write-text`
  already exists, and pasting into the box is a normal text paste.

## Left to the builder

- The exact layout and wording in the Tools section, next to the presets.
- Whether the box is a single-line input or a small textarea.
- Tests (vitest): encode/decode roundtrip of every built-in preset; bad
  input is rejected; unknown tools are dropped and Select is kept.
- Check that `CompressionStream('deflate-raw')` exists in the oldest
  supported WebView on macOS. If it doesn't, use plain `deflate` or no
  compression (the format version allows changing this later).

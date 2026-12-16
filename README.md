# JuliePDF

[![CI](https://github.com/Manuel-Schmid/jPDF/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Manuel-Schmid/jPDF/actions/workflows/ci.yml?query=branch%3Amain)
[![Latest release](https://img.shields.io/github/v/release/Manuel-Schmid/jPDF)](https://github.com/Manuel-Schmid/jPDF/releases/latest)

A fast, lightweight PDF annotator for Windows and macOS. Highlight, draw and
type notes on your PDFs, press **Ctrl+S** (**⌘S** on a Mac), and the
annotations are saved into the file as standard PDF annotations, so they show
up in every other PDF viewer too.

## How to use

### Install

The quickest way is one command. It installs the latest version, without the
security warning you get when you download JuliePDF in a browser.

**Windows:** open **PowerShell** from the Start menu, paste this and press
Enter:

```powershell
irm https://raw.githubusercontent.com/Manuel-Schmid/jPDF/main/scripts/install.ps1 | iex
```

If **Smart App Control** is on in Windows 11, it may still block the app, because
it isn't code-signed.

**Mac:** open **Terminal**, paste this and press Enter:

```sh
curl -fsSL https://raw.githubusercontent.com/Manuel-Schmid/jPDF/main/scripts/install.sh | sh
```

Or download it yourself, as described below.

#### On Windows

1. Go to the [latest release](https://github.com/Manuel-Schmid/jPDF/releases/latest).
2. Download `JuliePDF_<version>_x64-setup.exe`.
3. Run it. No admin rights are needed; it installs for your user only.
   - The installer isn't code-signed, so Windows SmartScreen may warn you.
     Click **More info → Run anyway**.
4. Open a PDF with JuliePDF: start it from the Start menu and press **Ctrl+O**,
   or right-click a PDF → **Open with → JuliePDF**.

Requires Windows 10 or 11 (64-bit). The WebView2 runtime it uses ships with
Windows 11; on Windows 10 the installer fetches it if it's missing.

#### On a Mac

The Mac version is new (since 1.4.0) and works like the Windows one, with Mac
keys: shortcuts use `⌘` where Windows uses `Ctrl`. Known gaps and Mac fixes are
tracked under the [macOS label](https://github.com/Manuel-Schmid/jPDF/labels/macOS).

1. From the [latest release](https://github.com/Manuel-Schmid/jPDF/releases/latest),
   download `JuliePDF_<version>_universal.dmg` (Apple Silicon and Intel).
2. Open it and drag **JuliePDF** into **Applications**.
3. Open it once as described below.
4. Open a PDF with JuliePDF: press **⌘O**, drop a PDF on its Dock icon, or
   right-click a PDF in Finder → **Open With → JuliePDF**.

Requires macOS 13 Ventura or later, on Apple Silicon or Intel. On macOS 13 and
14, install the Safari updates from **Software Update**: JuliePDF draws with
the Mac's Safari engine.

#### First launch on a Mac

The Mac app isn't notarized by Apple (that needs a paid developer account),
so macOS blocks it the first time if you downloaded it in a browser. Allow it
once; after that it opens normally, and updates install without this step.

- If macOS says it **can't verify** JuliePDF, or that **Apple cannot check it
  for malicious software**: click **Done** (or **Cancel**), open **System
  Settings → Privacy & Security**, scroll down and click **Open Anyway** next
  to JuliePDF. macOS asks once more, with the same warning and an **Open**
  button: click **Open**.
- If macOS says JuliePDF **is damaged and can't be opened**: nothing is
  broken, macOS says this about downloaded apps it can't verify. Open
  **Terminal** and run:

  ```sh
  xattr -cr /Applications/JuliePDF.app
  ```

### Updates

JuliePDF checks for a new version a few seconds after it starts and asks
before installing it. Turn this off, or check by hand, in **Settings → Check
for updates**. Updates are signed; JuliePDF only installs ones built from this
repository.

### Annotate

Pick a tool from the toolbar on the right (the **+** button adds more), or use
its key:

| Key | Tool | Key | Tool |
|---|---|---|---|
| `V` | Select / move / resize | `T` | Text box |
| `M` | Marker (highlight) | `S` | Shapes |
| `P` | Pen | `L` | Lasso |
| `U` | Underline | `E` | Eraser |
| `K` | Strikethrough | `A` | AI Explain (with AI on) |

Select an annotation to restyle, duplicate (`Ctrl+D`), delete it (`Del`) or nudge it
with the arrow keys (1 pt; 10 pt with `Shift`).

| Shortcut | Action |
|---|---|
| `F1` | All shortcuts, which you can change (Settings → Shortcuts) |
| `Ctrl+O` / `Ctrl+W` / `Ctrl+Tab` | Open / close / switch tab |
| `Ctrl+Shift+O` | Recent files |
| `Ctrl+S` / `Ctrl+Shift+S` | Save into the PDF / Save as |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+F` | Find |
| `Ctrl+B` / `F4` | Page thumbnails |
| `←` / `→` | Previous / next page (nothing selected) |
| `H` / `Q` | Hide annotations / memory mode |
| `Space` + drag | Pan |
| `F11` | Fullscreen (the toolbar shows at its edge, or pin it there) |

On a Mac, `⌘` takes the place of `Ctrl` (`⌘S` saves, `⌘Z` undoes), tabs switch
with `⌃Tab` (⌘Tab switches apps), and fullscreen is `⌃⌘F`. Zoom by pinching on
the touchpad or with `⌘` + scroll. `F1` shows every shortcut with the keys your
computer uses.

Saving appends to the file (incremental update), so the original page content
is never rewritten.

## Code signing policy

Windows releases are not code-signed yet. We plan to sign them through the
SignPath Foundation ([#77](https://github.com/Manuel-Schmid/jPDF/issues/77)):

> Free code signing provided by [SignPath.io](https://about.signpath.io),
> certificate by [SignPath Foundation](https://signpath.org)

Once that is set up, only release builds made by GitHub Actions from a version
tag in this repository will be signed, and each one needs an approver's manual
approval.

- **Committer, reviewer and approver:**
  [Manuel-Schmid](https://github.com/Manuel-Schmid), who also reviews every
  pull request from other contributors before it is merged

### Privacy

JuliePDF has no accounts, analytics or telemetry, and your PDFs stay on your
computer unless you use the AI explanations. It connects to the internet, or
starts a program that does, only for:

- **Updates:** it asks GitHub for the latest version shortly after it starts,
  and downloads an update from there if you accept it. This sends no document
  data. Turn the automatic check off in **Settings → Check for updates**.
  ([GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement))
- **AI explanations**, which are off until you turn them on in **Settings →
  AI**. JuliePDF then runs the Claude Code or Codex tool installed on your
  computer, for example to list its models. When you ask for an explanation,
  it passes on text from the document, which can be all of it, and pictures of
  some or all pages; the tool sends them to its provider. With **any AI chat**
  instead, you paste the prompt into the chat and attach the PDF yourself.
  (Privacy policies: [Anthropic](https://www.anthropic.com/legal/privacy),
  [OpenAI](https://openai.com/policies/privacy-policy/))
- **Links** you click, which open in your browser.

## Building from source

Needs [Node.js](https://nodejs.org/) and [Rust](https://rustup.rs/) (plus the
[Tauri prerequisites](https://tauri.app/start/prerequisites/)).

```powershell
npm ci
npm run tauri dev     # run in development
npm run tauri build   # installer in src-tauri/target/release/bundle/nsis/ (.dmg in bundle/dmg/ on a Mac)
```

Tests: `npx vitest run` (TypeScript) and `cargo test` in `src-tauri/` (Rust).

### Releasing

Releases are built, signed and published by GitHub Actions
(`.github/workflows/release.yml`); installed copies update from them.

1. Bump `version` in `package.json`, `src-tauri/Cargo.toml` and
   `src-tauri/tauri.conf.json` (a `chore: version x.y.z` PR).
2. After it's merged, tag `main` and push the tag:

   ```powershell
   git tag v1.2.3
   git push origin v1.2.3
   ```

The workflow checks that the tag matches the version and creates a draft
release. It builds the Windows installer and the universal macOS app
(`.dmg` to install, `.app.tar.gz` for updates) at the same time, each with
its `.sig`, then writes one `latest.json` for both from those files
(`scripts/updaterJson.ts`). Only when `latest.json` has a signed entry
for Windows and both Mac architectures does it publish the release, which
installed copies then update to. If a job fails, the draft stays unpublished
and nobody sees it: fix the cause and re-run the failed jobs, or delete the
draft and the tag and tag again.

To test a branch on a Mac before releasing, run **Actions → Mac build → Run
workflow** on it (`.github/workflows/mac-build.yml`). It builds the same
universal app and attaches the `.dmg` to the run for 14 days, without a
release, so installed copies are offered nothing. It opens like a release
download (see *First launch on a Mac*).

The Mac app is ad-hoc signed (`signingIdentity: "-"` in
`src-tauri/tauri.macos.conf.json`), not signed with an Apple Developer ID or
notarized, hence the [first-launch steps](#first-launch-on-a-mac). The
updater's own signature (below) covers both platforms. The release notes
(`scripts/releaseNotes.ts`) list the user-facing commits on `main` since the
previous tag and are shown in the update prompt, together with those of any
versions the user skipped (`history` in `latest.json`). Preview them with
`node scripts/releaseNotes.ts v1.2.3` once the tag exists locally.

Updates are signed with a key pair: the public key is in `tauri.conf.json`
(`plugins.updater.pubkey`), the private key and its password are the
repository secrets `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep a backup of the private key: if
it's lost, installed copies can't update any more and have to be reinstalled
by hand once (with a new key).

## License

[MIT](LICENSE). The bundled symbol fonts are based on DejaVu and keep
[their own license](src-tauri/fonts/LICENSE-DejaVu.txt).

Built with Tauri 2, Svelte 5 and TypeScript, pdf.js for rendering, and Rust
with `lopdf` for writing annotations.

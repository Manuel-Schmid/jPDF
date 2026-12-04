# JuliePDF: guide for contributors and coding agents

Personal Windows and macOS desktop PDF annotator (Tauri 2 + Svelte 5 +
TypeScript, Rust backend with lopdf). Annotations are saved into the PDF as
standard annotations with appearance streams, so they must look right in every
other viewer. Design: `docs/superpowers/specs/2026-11-18-juliepdf-design.md`
(written for Windows only; macOS support came later, see the `macOS` label).

This file is the shared source of instructions for every contributor and every
coding agent (Claude Code, Codex, Cursor, Copilot …). Tool-specific files such
as `CLAUDE.md` only import it and add tool-specific notes.

## Performance

Performance is a core goal: the app must stay fast, quick and responsive,
and feel lightweight. Keep work off the drawing and page-rendering paths.
If a proposed feature could noticeably slow the app or make it feel heavier,
say so (and suggest a lighter alternative) before implementing it.

## Commands

- Install: `npm ci` (a fresh clone or worktree has no `node_modules`; vitest
  cannot load another checkout's modules).
- Run the app: `npm.cmd run tauri dev` (PowerShell may block `npm.ps1`;
  `npm.cmd` works without changing the execution policy).
  It runs next to the installed app, with its own settings and recovery files
  (`src-tauri/src/dev.rs`) and a red DEV badge on the Windows taskbar icon.
- TS tests: `npx vitest run` · Types: `npm run check`
- Rust tests: `cargo test` in `src-tauri/` · Lint: `cargo clippy --all-targets -- -D warnings`
- CI runs all four (`.github/workflows/ci.yml`; the Rust ones only on PRs that
  change `src-tauri/`, and always on `main`); run them before opening a PR.

## Layout

- `src/annotations/<kind>/`: one annotation kind each (Render.svelte + an
  `AnnotationKind`: bounds, hitTest, translate, scale), registered in
  `src/annotations/index.ts`.
- `src/tools/<tool>/`: one tool each (`ToolDefinition` + handler, Options),
  registered in `src/tools/index.ts`.
- `src/core/`: session/model (annotation types, identical JSON to the Rust
  DTO), registries, viewer, geometry.
- `src-tauri/src/pdf/`: `dto.rs` (mirrors `model.ts`), `reader.rs` (PDF →
  DTO), `writer.rs` (incremental save), `appearance.rs` (appearance streams).
- A new annotation kind touches both sides: `model.ts` + `dto.rs`, a TS kind,
  reader/writer/appearance, and a roundtrip test in `src-tauri/tests/roundtrip.rs`.
- Keyboard shortcuts all live in the shortcut catalog
  (`src/core/registry/shortcuts.ts`), which Settings → Shortcuts lists and
  tooltips quote (`withShortcut`). A new shortcut gets a catalog entry and is
  bound with `bindShortcut(keybindings, id)` where its command is registered,
  never with `keybindings.bind` or a component's own `keydown` handler, so
  it shows up in the list. A key a component must handle itself (held keys,
  keys of one tool or screen) gets a `fixed` entry so it is still listed.
- Right-click menus can put variants of one action in a single row that
  opens a submenu (`menuGroup` in `src/ui/ContextMenu.svelte`; today
  Arrange, Flatten and Explanation in the page menu). A new entry that is another variant
  of such a group goes into it. Don't group actions that are merely related:
  ask the maintainer before adding a new submenu.

## Creating issues

- Body sections, as in the existing issues: *Goal*, *Context*, *Proposal*,
  *Acceptance criteria* (a placeholder is fine while in *Backlog*), *Likely
  files / area*, *Performance notes*.
- Every new issue goes on the project board in *Backlog* **with a priority**.
  The board adds new issues by itself, but without a status or priority, so
  set both explicitly (`gh project item-add` fails on an issue that's already
  there). Pick the priority this way:
  - **P1** (default): normal features and fixes.
  - **P0**: only when it's clearly urgent or important: data loss, a broken
    core workflow, or something the maintainer called a priority.
  - **P2**: far-fetched, large or borderline out of scope; an idea for a
    future extension rather than the next thing to build.
- The board is ordered by priority (P0 on top), so a new issue's priority
  decides where it shows up. Replace `<n>` with the issue number and
  `<priority>` with the option id: P0 `79628723`, P1 `0a877460`,
  P2 `da944a9c` (works in bash and PowerShell). If the item id comes back
  empty, the board hasn't added the issue yet: wait a few seconds and retry.

  ```sh
  gh project item-edit --project-id PVT_kwHOBCxSxc4BsfZF --field-id PVTSSF_lAHOBCxSxc4BsfZFzhqtUos --single-select-option-id f75ad846 --id $(gh project item-list 4 --owner Manuel-Schmid --limit 1000 --format json --jq '.items[] | select(.content.number==<n>) | .id')
  gh project item-edit --project-id PVT_kwHOBCxSxc4BsfZF --field-id PVTSSF_lAHOBCxSxc4BsfZFzhqtWiU --single-select-option-id <priority> --id $(gh project item-list 4 --owner Manuel-Schmid --limit 1000 --format json --jq '.items[] | select(.content.number==<n>) | .id')
  ```

## Working on a task

- **First, before reading any code: get the current `main`.** Run
  `git fetch origin` and work from `origin/main`, never from whatever the
  local checkout happens to have: `git pull --ff-only` on `main`, or create
  your branch (or worktree) from it, e.g.
  `git worktree add -b <branch> ../<dir> origin/main`. A local `main` can be
  far behind (`git rev-list --count main..origin/main` shows how far), and
  code read or written against it is outdated: this once meant redoing a
  whole feature's integration. If the checkout has someone's uncommitted work
  on another branch, leave it alone and use a worktree. Do the same before
  continuing work started earlier, and rebase on `origin/main` before opening
  the PR.
- Work from a GitHub issue. Before starting, claim it: assign it to yourself
  **and** move it to *In progress* on the project board, so two people's
  agents don't build the same thing. Agents do this themselves first thing,
  replacing `<n>` with the issue number (works in bash and PowerShell; needs
  `gh` with the `project` scope: `gh auth refresh -s project`):

  ```sh
  gh issue edit <n> --add-assignee @me
  gh project item-edit --project-id PVT_kwHOBCxSxc4BsfZF --field-id PVTSSF_lAHOBCxSxc4BsfZFzhqtUos --single-select-option-id 47fc9ee4 --id $(gh project item-list 4 --owner Manuel-Schmid --limit 1000 --format json --jq '.items[] | select(.content.number==<n>) | .id')
  ```

  Don't start an issue that is assigned to someone else, still in *Backlog*,
  or blocked by an open issue. The card moves to *In review* and *Done* on
  its own when the PR is opened and merged.
- One issue per branch and PR; the PR body says `Closes #<issue>`.
- `main` only changes through PRs. Two rulesets apply: **CI** (both checks
  must pass, nobody can bypass it) and **Review** (one approval from a code
  owner; only repository admins can bypass it).
- **Contributors:** after opening the PR, turn on auto-merge. It lands by
  itself once CI is green and the maintainer has approved, and the branch is
  deleted afterwards. Don't wait for it:

  ```sh
  gh pr merge <pr> --auto --squash --delete-branch
  ```

- **The maintainer (and agents working in their account):** GitHub doesn't
  let you approve your own PR, so wait for CI and then merge, skipping only
  the review rule. Run the wait in the background so the session isn't busy
  watching it; the merge fails if CI isn't green:

  ```sh
  gh pr checks <pr> --watch --fail-fast && gh pr merge <pr> --admin --squash --delete-branch
  ```

- Either way, skip merging when the change needs a human look first (e.g. a
  visual change or anything written into PDFs) and say so in the PR.
- Stay inside the issue's scope. Unrelated fixes you notice go into a new
  issue, not this PR.
- The registries (`src/annotations/index.ts`, `src/tools/index.ts`) and the
  shared model (`model.ts`, `dto.rs`) are edited by most features. Keep
  changes there minimal and rebase on `main` before opening the PR.
- Design specs worth keeping go in `docs/superpowers/specs/`. Step-by-step
  implementation plans belong in the issue or PR description, not in commits.

## Releases and auto-update

Installed copies update themselves from GitHub releases (Tauri updater), so
a release is what users get. Steps are in the README (*Releasing*); what
matters for agents:

- Only the maintainer decides when to release. A release is a
  `chore: version x.y.z` PR (`package.json`, `package-lock.json`,
  `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`),
  then the tag `vx.y.z` pushed on its merge commit. The tag runs
  `.github/workflows/release.yml`, which fails if the tag and version differ.
- Never create, edit or upload release assets by hand: the workflow publishes
  the Windows installer, the macOS app, their `.sig` files and one
  `latest.json` together (as a draft until all are there), and installed
  copies trust only that set.
- Release notes (shown in the update prompt) are the squash-merge subjects on
  `main` since the previous tag, without `chore:`, `docs:`, `test:`, `ci:`,
  `build:`, `refactor:` and `style:` ones (`scripts/releaseNotes.ts`). So
  commit subjects and PR titles of user-facing changes should read well to
  users.
- The signing key: the public key is `plugins.updater.pubkey` in
  `tauri.conf.json`; the private key and its password exist only as the repo
  secrets `TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)` and with the maintainer.
  Never change the public key, ask for the private key, or add a key file to
  the repo: copies signed against another key can't update any more.
- `createUpdaterArtifacts` stays in `src-tauri/tauri.release.conf.json` (used
  only by the workflow), not `tauri.conf.json`, so local `tauri build` needs
  no key.
- The app checks for updates only in release builds (not `tauri dev`). An
  end-to-end test needs two releases: install one, publish the next.

## Definition of done

- Tests for every feature or fix (vitest for TS, cargo tests for Rust); a new
  annotation kind also gets a roundtrip test.
- vitest runs in Node. A test that needs a browser environment (components,
  DOM events) starts with `// @vitest-environment jsdom`; others leave it out,
  because starting jsdom is most of the test time.
- `npx vitest run`, `npm run check`, `cargo test` and
  `cargo clippy --all-targets -- -D warnings` pass.
- Anything written into a PDF was opened in at least one other viewer
  (Acrobat, Edge, browser pdf.js …) and looks the same there.
- No new npm package or crate unless the PR names it and says why: every
  dependency adds weight to a lightweight app.
- No new Tauri permissions in `src-tauri/capabilities/` unless the PR names
  them and says why.

## Conventions

- Commits are authored by the human contributor under their own git identity:
  no `Co-Authored-By` trailer or other AI attribution in commits or PRs.
- Conventional commit subjects (`feat:`, `fix:`, `test:`, `chore:` …) with a
  short body explaining what changed and why.
- Comments explain intent and edge cases; keep the existing doc-comment style.
- Formatting follows `.editorconfig` (2 spaces, LF; 4 spaces in Rust) and
  `.prettierrc` for TS/Svelte.

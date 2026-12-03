//! Locating the Claude Code / Codex CLI and reading its version.
//!
//! Windows: `claude.exe` / `codex.exe` or an npm `.cmd` shim (parsed, see
//! [`shim_script`]). macOS: a plain executable `claude` / `codex`; npm,
//! Homebrew and the native installer all put one (often a symlink) in a bin
//! folder. A Mac app started from Finder gets only the system PATH, so the
//! usual install folders are searched even when PATH lacks them
//! ([`fallback_dirs`]), and the CLI runs with them added ([`child_path`]).

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::args::CliKind;

/// What to spawn. For an npm `.cmd` shim, `exe` is `node.exe` and
/// `prefix_args` holds the JS entry point the shim wraps. The system prompt is
/// passed as an argument (multi-line, quotes), and `cmd /C` would mangle it,
/// so shims are never run through cmd.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Program {
    pub exe: PathBuf,
    pub prefix_args: Vec<String>,
}

/// What Settings shows about a CLI.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliInfo {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// Claude only: whether `claude auth status` says it is signed in (None:
    /// not asked, or no answer). The desktop app's copy runs, but is signed
    /// in only inside the app until the user signs in once outside it.
    pub signed_in: Option<bool>,
    /// Claude only: how it is signed in, as `auth status` names it
    /// (`oauth_token`: a long-lived token, e.g. one set in the user's Windows
    /// environment). Never the token itself.
    pub auth_method: Option<String>,
    /// The copy inside the Claude desktop app (see [`find_in_desktop_app`]).
    pub desktop: bool,
}

impl CliInfo {
    pub fn not_found() -> CliInfo {
        CliInfo { found: false, path: None, version: None, signed_in: None, auth_method: None, desktop: false }
    }
}

fn base_name(kind: CliKind) -> &'static str {
    match kind {
        CliKind::Claude => "claude",
        CliKind::Codex => "codex",
    }
}

/// Pulls the wrapped script out of an npm shim: the quoted
/// `"%dp0%\<rel>.js"` (or `%~dp0`; `.mjs`/`.cjs` too, or an `.exe` for shims
/// that wrap a native binary) argument, joined onto the shim's directory.
/// The shim's own `node.exe` references are not the wrapped target. `..`
/// segments are resolved (yarn and pnpm shims point into a sibling tree);
/// whether the result exists is checked by the caller.
pub fn shim_script(cmd_text: &str, shim_dir: &Path) -> Option<PathBuf> {
    for marker in ["%dp0%", "%~dp0"] {
        let mut rest = cmd_text;
        while let Some(i) = rest.find(marker) {
            rest = &rest[i + marker.len()..];
            let Some(end) = rest.find('"') else { break };
            let rel = &rest[..end];
            // Only a path that begins right after the variable and names a
            // script or executable; the shim's own `node.exe` is skipped.
            let lower = rel.to_ascii_lowercase();
            let wanted = [".js", ".mjs", ".cjs", ".exe"].iter().any(|e| lower.ends_with(e));
            // Exactly `%dp0%\node.exe`, not any deeper path ending in node.exe.
            let is_node = lower == "\\node.exe" || lower == "/node.exe";
            if !wanted || is_node || !(rel.starts_with('\\') || rel.starts_with('/')) {
                continue;
            }
            let mut path = shim_dir.to_path_buf();
            for part in rel.split(['\\', '/']).filter(|p| !p.is_empty()) {
                match part {
                    "." => {}
                    // Lexically, so the path Settings shows has no `..`; above
                    // the root there is nothing left to point at.
                    ".." => {
                        if !path.pop() {
                            return None;
                        }
                    }
                    _ => path.push(part),
                }
            }
            return Some(path);
        }
    }
    None
}

/// `node.exe` next to the shim, else the first one on PATH.
fn find_node(shim_dir: &Path, path_var: Option<&OsStr>) -> Option<PathBuf> {
    let beside = shim_dir.join("node.exe");
    if beside.is_file() {
        return Some(beside);
    }
    std::env::split_paths(path_var?)
        .map(|d| d.join("node.exe"))
        .find(|p| p.is_file())
}

/// Turns a found file into something spawnable. An unreadable shim, or one
/// without a locatable node, counts as not found rather than a guess.
fn resolve(file: &Path, path_var: Option<&OsStr>) -> Option<Program> {
    let is_cmd = file
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    if !is_cmd {
        return Some(Program { exe: file.to_path_buf(), prefix_args: vec![] });
    }
    let dir = file.parent()?;
    let text = std::fs::read_to_string(file).ok()?;
    let script = shim_script(&text, dir)?;
    // A shim whose target is gone would resolve to something that cannot run.
    if !script.is_file() {
        return None;
    }
    // A shim wrapping a native binary needs no node.
    if script.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        return Some(Program { exe: script, prefix_args: vec![] });
    }
    let node = find_node(dir, path_var)?;
    Some(Program {
        exe: node,
        prefix_args: vec![script.to_string_lossy().into_owned()],
    })
}

/// The file names tried in each folder: the `.exe` or npm `.cmd` shim on
/// Windows, the bare name elsewhere.
fn file_names(base: &str) -> Vec<String> {
    if cfg!(windows) { vec![format!("{base}.exe"), format!("{base}.cmd")] } else { vec![base.to_string()] }
}

/// Whether `path` is a file that can be run: on Unix one with an execute
/// bit (a symlink counts by its target, as npm installs it).
fn is_runnable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

/// The folders searched after PATH, where the installers put the CLI even
/// when PATH doesn't list them. Windows: `home\.local\bin` (Claude's native
/// install) and `appdata\npm` (npm -g). macOS: `~/.local/bin` (native
/// install), `~/.claude/local` (Claude's older local install), npm's global
/// folders (`~/.npm-global`, the newest nvm Node; Homebrew's and the
/// nodejs.org installer's are the last two), Volta, Bun, and Homebrew's bin
/// folders (Apple silicon, then Intel).
pub fn fallback_dirs(home: Option<&Path>, appdata: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(windows) {
        dirs.extend(home.map(|h| h.join(".local").join("bin")));
        dirs.extend(appdata.map(|a| a.join("npm")));
        return dirs;
    }
    if let Some(h) = home {
        dirs.push(h.join(".local").join("bin"));
        dirs.push(h.join(".claude").join("local"));
        dirs.push(h.join(".npm-global").join("bin"));
        dirs.extend(newest_nvm_bin(h));
        dirs.push(h.join(".volta").join("bin"));
        dirs.push(h.join(".bun").join("bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    dirs
}

/// The bin folder of the newest Node that nvm installed
/// (`~/.nvm/versions/node/v22.3.0/bin`), where its `npm -g` puts commands.
fn newest_nvm_bin(home: &Path) -> Option<PathBuf> {
    let versions = std::fs::read_dir(home.join(".nvm").join("versions").join("node")).ok()?;
    versions
        .flatten()
        .filter_map(|e| Some((version_key(e.file_name().to_str()?.strip_prefix('v')?)?, e.path())))
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, dir)| dir.join("bin"))
}

/// The PATH the CLI runs with on macOS: the app's own, then the CLI's folder
/// and the [`fallback_dirs`] it lacks. An npm-installed CLI is a
/// `#!/usr/bin/env node` script, and a Finder-started app's PATH doesn't
/// reach Homebrew's or nvm's `node`.
pub fn child_path(exe: &Path, path_var: Option<&OsStr>, fallback: &[PathBuf]) -> OsString {
    let mut dirs: Vec<PathBuf> = path_var.map(|v| std::env::split_paths(v).collect()).unwrap_or_default();
    for dir in exe.parent().into_iter().chain(fallback.iter().map(PathBuf::as_path)) {
        if !dir.as_os_str().is_empty() && !dirs.iter().any(|d| d == dir) {
            dirs.push(dir.to_path_buf());
        }
    }
    // Only fails for a folder containing the separator, which split_paths never yields.
    std::env::join_paths(dirs).unwrap_or_else(|_| path_var.map(OsStr::to_os_string).unwrap_or_default())
}

/// Looks for the CLI: `custom` (a file path) first, then PATH entries and
/// the [`fallback_dirs`]. A non-empty `custom` is authoritative: if it does
/// not resolve the result is `None`, so a mistyped path never silently shows
/// the default CLI as found.
pub fn find(
    kind: CliKind,
    custom: &str,
    path_var: Option<&OsStr>,
    home: Option<&Path>,
    appdata: Option<&Path>,
) -> Option<Program> {
    let custom = custom.trim();
    if !custom.is_empty() {
        let c = Path::new(custom);
        return if c.is_file() { resolve(c, path_var) } else { None };
    }
    let mut dirs: Vec<PathBuf> = path_var.map(|v| std::env::split_paths(v).collect()).unwrap_or_default();
    dirs.extend(fallback_dirs(home, appdata));
    let names = file_names(base_name(kind));
    for dir in dirs.iter().filter(|d| !d.as_os_str().is_empty()) {
        for name in &names {
            let file = dir.join(name);
            if is_runnable(&file)
                && let Some(p) = resolve(&file, path_var)
            {
                return Some(p);
            }
        }
    }
    None
}

/// The user's home folder: `USERPROFILE` on Windows, `HOME` elsewhere.
pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
}

/// [`find`] against the real environment, then (without a custom path) the
/// copy inside the Claude desktop app ([`find_in_desktop_app`]) for Claude,
/// or the Codex home's packages ([`find_in_codex_packages`]) and the desktop
/// app itself ([`find_in_codex_store_app`], on macOS
/// [`find_in_mac_codex_app`]) for Codex.
pub fn find_default(kind: CliKind, custom: &str) -> Option<Program> {
    let path = std::env::var_os("PATH");
    let home = home_dir();
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    find(kind, custom, path.as_deref(), home.as_deref(), appdata.as_deref()).or_else(|| {
        if !custom.trim().is_empty() {
            return None;
        }
        if kind == CliKind::Codex {
            return codex_home(std::env::var_os("CODEX_HOME").as_deref(), home.as_deref())
                .and_then(|dir| find_in_codex_packages(&dir))
                .or_else(|| {
                    #[cfg(windows)]
                    if let Some(p) = store_package_dir(CODEX_STORE_FAMILY).and_then(|dir| find_in_codex_store_app(&dir)) {
                        return Some(p);
                    }
                    if !cfg!(target_os = "macos") {
                        return None;
                    }
                    let mut applications = vec![PathBuf::from("/Applications")];
                    applications.extend(home.as_deref().map(|h| h.join("Applications")));
                    find_in_mac_codex_app(&applications)
                });
        }
        if cfg!(windows) {
            let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
            find_in_desktop_app(&local)
        } else {
            find_in_mac_desktop_app(home.as_deref()?)
        }
    })
}

/// A version folder name (`2.1.331`) as numbers, for ordering; None for other folders.
fn version_key(name: &str) -> Option<Vec<u64>> {
    name.split('.').map(|p| p.parse().ok()).collect()
}

/// The subfolders of `dir` (none when it can't be read).
fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect())
        .unwrap_or_default()
}

/// The version folders (`2.1.331`) among `dirs`, newest first; other folders are left out.
fn newest_versions_first(dirs: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    let mut versions: Vec<(Vec<u64>, PathBuf)> = dirs
        .into_iter()
        .filter_map(|v| Some((version_key(v.file_name()?.to_str()?)?, v)))
        .collect();
    versions.sort_by(|a, b| b.0.cmp(&a.0));
    versions.into_iter().map(|(_, v)| v).collect()
}

/// Claude Code as the Claude desktop app (Microsoft Store) ships it:
/// `<localappdata>\Claude-Data\claude_<id>\claude-code\<version>\<hash>\claude.exe`.
/// The folder changes with every desktop update, so it is never on PATH and
/// a path typed into Settings would break; it is searched each time instead,
/// newest version first.
pub fn find_in_desktop_app(localappdata: &Path) -> Option<Program> {
    let versions = newest_versions_first(
        subdirs(&localappdata.join("Claude-Data"))
            .iter()
            .flat_map(|app| subdirs(&app.join("claude-code"))),
    );
    versions.iter().find_map(|v| {
        subdirs(v)
            .into_iter()
            .map(|d| d.join("claude.exe"))
            .find(|exe| exe.is_file())
            .map(|exe| Program { exe, prefix_args: vec![] })
    })
}

/// Claude Code as the Claude desktop app ships it on macOS:
/// `~/Library/Application Support/Claude/claude-code/<version>/claude.app/Contents/MacOS/claude`
/// (as reported in anthropics/claude-code#90748, #90787 and #94639; the
/// same layout as on Windows, without the hash folder). Like there, the
/// version folder changes with every update, so it is searched each time,
/// newest version first.
pub fn find_in_mac_desktop_app(home: &Path) -> Option<Program> {
    let root = home.join("Library").join("Application Support").join("Claude").join("claude-code");
    newest_versions_first(subdirs(&root)).iter().find_map(|v| {
        let exe = v.join("claude.app").join("Contents").join("MacOS").join("claude");
        is_runnable(&exe).then(|| Program { exe, prefix_args: vec![] })
    })
}

/// Codex's own folder: `CODEX_HOME` when set, else `~/.codex`.
fn codex_home(env: Option<&OsStr>, home: Option<&Path>) -> Option<PathBuf> {
    match env.filter(|e| !e.is_empty()) {
        Some(e) => Some(PathBuf::from(e)),
        None => home.map(|h| h.join(".codex")),
    }
}

/// Codex as OpenAI's standalone installer and the Codex desktop app ship it:
/// `<codex home>/packages/standalone/current/bin/codex(.exe)` (the
/// installer; it puts a link to that folder on the user PATH, which an
/// already running JuliePDF doesn't see) and
/// `<codex home>/packages/app-server-daemon/current/bin/codex(.exe)` (the
/// desktop app, which puts nothing on PATH). `current` is a link to the
/// selected release and moves with each Codex update, so it is looked up
/// each time; the standalone copy is the one installed as a CLI, so it wins.
pub fn find_in_codex_packages(codex_home: &Path) -> Option<Program> {
    let names = file_names(base_name(CliKind::Codex));
    ["standalone", "app-server-daemon"].iter().find_map(|variant| {
        let bin = codex_home.join("packages").join(variant).join("current").join("bin");
        names
            .iter()
            .map(|n| bin.join(n))
            // Only the binary: these packages never hold an npm shim.
            .find(|exe| exe.extension().is_none_or(|e| e.eq_ignore_ascii_case("exe")) && is_runnable(exe))
            .map(|exe| Program { exe, prefix_args: vec![] })
    })
}

/// The ChatGPT app's package in the Microsoft Store (it was the Codex app
/// before the two merged, and kept the name).
#[cfg(windows)]
const CODEX_STORE_FAMILY: &str = "OpenAI.Codex_2p2nqsd0c76g0";

/// The folder a Microsoft Store app is installed in, None when the user
/// doesn't have it. Its name holds the version and `WindowsApps` can't be
/// listed, so Windows is asked each time.
#[cfg(windows)]
fn store_package_dir(family: &str) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::Storage::Packaging::Appx::{GetPackagePathByFullName, GetPackagesByPackageFamily};
    use windows::core::{HSTRING, PWSTR};

    let family = HSTRING::from(family);
    let (mut count, mut len) = (0u32, 0u32);
    // The first call only asks for the sizes (and fails with "buffer too small").
    // SAFETY: the sizes are valid for writes and no buffers are passed.
    let _ = unsafe { GetPackagesByPackageFamily(&family, &mut count, None, &mut len, None) };
    if count == 0 || len == 0 {
        return None;
    }
    let mut names = vec![PWSTR::null(); count as usize];
    let mut buffer = vec![0u16; len as usize];
    // SAFETY: both buffers have the sizes passed along. The names point into
    // `buffer`, which outlives their use below.
    let got = unsafe {
        GetPackagesByPackageFamily(
            &family,
            &mut count,
            Some(names.as_mut_ptr()),
            &mut len,
            Some(PWSTR(buffer.as_mut_ptr())),
        )
    };
    if got != ERROR_SUCCESS || count == 0 {
        return None;
    }
    // One app has one package per user; should there be more, any will do.
    let name = windows::core::PCWSTR(names[0].0);
    let mut len = 0u32;
    // SAFETY: as above, first for the size, then with a buffer of that size.
    let _ = unsafe { GetPackagePathByFullName(name, &mut len, None) };
    let mut path = vec![0u16; len as usize];
    let got = unsafe { GetPackagePathByFullName(name, &mut len, Some(PWSTR(path.as_mut_ptr()))) };
    if got != ERROR_SUCCESS {
        return None;
    }
    let end = path.iter().position(|&c| c == 0).unwrap_or(path.len());
    (end > 0).then(|| PathBuf::from(OsString::from_wide(&path[..end])))
}

/// Codex as the ChatGPT app from the Microsoft Store bundles it:
/// `<package>/app/resources/codex.exe`. A fresh install has only this copy:
/// nothing on PATH and no packages in the Codex home.
#[cfg(any(windows, test))]
fn find_in_codex_store_app(package: &Path) -> Option<Program> {
    let exe = package.join("app").join("resources").join("codex.exe");
    is_runnable(&exe).then(|| Program { exe, prefix_args: vec![] })
}

/// Codex as its macOS desktop app bundles it:
/// `<applications>/ChatGPT.app/Contents/Resources/codex`, or in `Codex.app`
/// from before that app was merged into ChatGPT's. OpenAI doesn't document
/// the path; other tools look for the CLI there too.
pub fn find_in_mac_codex_app(applications: &[PathBuf]) -> Option<Program> {
    applications.iter().find_map(|dir| {
        ["ChatGPT.app", "Codex.app"]
            .iter()
            .map(|app| dir.join(app).join("Contents").join("Resources").join("codex"))
            .find(|exe| is_runnable(exe))
            .map(|exe| Program { exe, prefix_args: vec![] })
    })
}

/// Whether `path` is the copy inside the Claude desktop app (see
/// [`find_in_desktop_app`] and [`find_in_mac_desktop_app`]).
pub fn is_desktop_copy(path: &Path) -> bool {
    let parts: Vec<String> = path.components().map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase()).collect();
    let has = |name: &str| parts.iter().any(|p| p == name);
    has("claude-code") && (has("claude-data") || has("claude.app"))
}

/// What `claude auth status` (JSON) says: whether the user is signed in, and
/// how (`authMethod`: `claude.ai`, `oauth_token` for a `setup-token` token
/// in `CLAUDE_CODE_OAUTH_TOKEN`, `api_key`, …). None when the output is not
/// that JSON (an old CLI without the command).
pub fn parse_auth_status(stdout: &str) -> Option<(bool, Option<String>)> {
    let v: serde_json::Value = serde_json::from_str(stdout.trim()).ok()?;
    let signed_in = v.get("loggedIn")?.as_bool()?;
    let method = v.get("authMethod").and_then(|m| m.as_str()).map(str::to_string);
    Some((signed_in, method))
}

/// First token starting with a digit: `2.1.331 (Claude Code)` and
/// `codex-cli 0.172.0` both yield the bare version.
pub fn parse_version(stdout: &str) -> Option<String> {
    stdout
        .split_whitespace()
        .find(|t| t.starts_with(|c: char| c.is_ascii_digit()))
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// The npm shim exactly as written on a real Windows machine.
    const CODEX_SHIM: &str = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n";

    /// Unique temp dir, removed on drop.
    struct Tmp(PathBuf);
    impl Tmp {
        fn new() -> Tmp {
            static N: AtomicUsize = AtomicUsize::new(0);
            let p = std::env::temp_dir().join(format!(
                "juliepdf-discover-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::SeqCst)
            ));
            fs::create_dir_all(&p).unwrap();
            Tmp(p)
        }
        fn touch(&self, rel: &str, text: &str) -> PathBuf {
            let p = self.0.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, text).unwrap();
            p
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    #[cfg(windows)]
    fn finds_exe_on_path() {
        let t = Tmp::new();
        let exe = t.touch("bin/claude.exe", "");
        let path = std::env::join_paths([t.0.join("bin")]).unwrap();
        let p = find(CliKind::Claude, "", Some(&path), None, None).unwrap();
        assert_eq!(p, Program { exe, prefix_args: vec![] });
    }

    #[test]
    #[cfg(windows)]
    fn finds_in_local_bin_without_path() {
        let t = Tmp::new();
        let exe = t.touch("home/.local/bin/claude.exe", "");
        let p = find(CliKind::Claude, "", None, Some(&t.0.join("home")), None).unwrap();
        assert_eq!(p.exe, exe);
        assert!(p.prefix_args.is_empty());
    }

    #[test]
    #[cfg(windows)]
    fn finds_npm_shim_in_appdata() {
        let t = Tmp::new();
        t.touch("appdata/npm/codex.cmd", CODEX_SHIM);
        let node = t.touch("appdata/npm/node.exe", "");
        t.touch("appdata/npm/node_modules/@openai/codex/bin/codex.js", "");
        let js = t.0.join("appdata").join("npm").join("node_modules").join("@openai").join("codex").join("bin").join("codex.js");
        let p = find(CliKind::Codex, "", None, None, Some(&t.0.join("appdata"))).unwrap();
        assert_eq!(p.exe, node);
        assert_eq!(p.prefix_args, vec![js.to_string_lossy().into_owned()]);
    }

    #[test]
    #[cfg(windows)]
    fn shim_without_adjacent_node_uses_node_on_path() {
        let t = Tmp::new();
        t.touch("appdata/npm/node_modules/@openai/codex/bin/codex.js", "");
        t.touch("appdata/npm/codex.cmd", CODEX_SHIM);
        let node = t.touch("nodedir/node.exe", "");
        let path = std::env::join_paths([t.0.join("nodedir")]).unwrap();
        let p = find(CliKind::Codex, "", Some(&path), None, Some(&t.0.join("appdata"))).unwrap();
        assert_eq!(p.exe, node);
        assert_eq!(p.prefix_args.len(), 1);
    }

    #[test]
    #[cfg(windows)]
    fn unparsable_shim_or_missing_node_is_none() {
        let t = Tmp::new();
        t.touch("a/npm/codex.cmd", "@echo off\r\nrem nothing useful\r\n");
        t.touch("a/npm/node.exe", "");
        assert!(find(CliKind::Codex, "", None, None, Some(&t.0.join("a"))).is_none());
        t.touch("b/npm/codex.cmd", CODEX_SHIM);
        assert!(find(CliKind::Codex, "", Some(OsStr::new("")), None, Some(&t.0.join("b"))).is_none());
    }

    #[test]
    fn custom_path_wins() {
        let t = Tmp::new();
        t.touch("bin/claude.exe", "");
        let custom = t.touch("mine/my-claude.exe", "");
        let path = std::env::join_paths([t.0.join("bin")]).unwrap();
        let p = find(CliKind::Claude, custom.to_str().unwrap(), Some(&path), None, None).unwrap();
        assert_eq!(p.exe, custom);
    }

    #[test]
    fn wrong_custom_path_is_none_even_with_default_installed() {
        let t = Tmp::new();
        t.touch("bin/claude.exe", "");
        let path = std::env::join_paths([t.0.join("bin")]).unwrap();
        let missing = t.0.join("nope").join("claude.exe");
        assert!(find(CliKind::Claude, missing.to_str().unwrap(), Some(&path), None, None).is_none());
    }

    #[test]
    #[cfg(windows)]
    fn shim_wrapping_an_exe_needs_no_node() {
        let t = Tmp::new();
        t.touch("appdata/npm/codex.cmd", "@echo off\r\n\"%dp0%\\vendor\\codex.exe\" %*\r\n");
        let exe = t.0.join("appdata").join("npm").join("vendor").join("codex.exe");
        t.touch("appdata/npm/vendor/codex.exe", "");
        let p = find(CliKind::Codex, "", None, None, Some(&t.0.join("appdata"))).unwrap();
        assert_eq!(p, Program { exe, prefix_args: vec![] });
    }

    #[test]
    #[cfg(windows)]
    fn shim_with_missing_target_is_none() {
        let t = Tmp::new();
        t.touch("a/npm/codex.cmd", "@echo off\r\n\"%dp0%\\vendor\\codex.exe\" %*\r\n");
        assert!(find(CliKind::Codex, "", None, None, Some(&t.0.join("a"))).is_none());
        t.touch("b/npm/codex.cmd", CODEX_SHIM);
        t.touch("b/npm/node.exe", "");
        assert!(find(CliKind::Codex, "", None, None, Some(&t.0.join("b"))).is_none());
    }

    #[test]
    fn shim_script_skips_only_the_shims_own_node() {
        let dir = Path::new("D:\\s");
        let got = shim_script("\"%dp0%\\tools\\node.exe\" %*", dir).unwrap();
        assert_eq!(got, dir.join("tools").join("node.exe"));
    }

    #[test]
    fn shim_script_accepts_mjs_and_cjs() {
        let dir = Path::new("D:\\s");
        assert_eq!(shim_script("\"%dp0%\\a.mjs\" %*", dir).unwrap(), dir.join("a.mjs"));
        assert_eq!(shim_script("\"%dp0%\\a.CJS\" %*", dir).unwrap(), dir.join("a.CJS"));
    }

    #[test]
    fn custom_cmd_with_uppercase_extension_resolves() {
        let t = Tmp::new();
        let cmd = t.touch("mine/CODEX.CMD", CODEX_SHIM);
        t.touch("mine/node_modules/@openai/codex/bin/codex.js", "");
        let node = t.touch("mine/node.exe", "");
        let p = find(CliKind::Codex, cmd.to_str().unwrap(), None, None, None).unwrap();
        assert_eq!(p.exe, node);
        assert_eq!(p.prefix_args.len(), 1);
    }

    #[test]
    #[cfg(windows)]
    fn missing_is_none() {
        let t = Tmp::new();
        let path = std::env::join_paths([t.0.clone()]).unwrap();
        assert!(find(CliKind::Claude, "", Some(&path), Some(&t.0), Some(&t.0)).is_none());
        assert!(find(CliKind::Claude, "", None, None, None).is_none());
    }

    #[test]
    fn shim_script_parses_npm_shim() {
        let dir = Path::new("C:\\nvm4w\\nodejs");
        let got = shim_script(CODEX_SHIM, dir).unwrap();
        assert_eq!(got, dir.join("node_modules").join("@openai").join("codex").join("bin").join("codex.js"));
        let alt = "\"%~dp0\\x\\y.js\" %*";
        assert_eq!(shim_script(alt, dir).unwrap(), dir.join("x").join("y.js"));
        assert!(shim_script("@echo off", dir).is_none());
    }

    /// Windows only: `D:\yarn\bin` is three path components there but a
    /// single file name elsewhere (npm `.cmd` shims only exist on Windows).
    #[test]
    #[cfg(windows)]
    fn shim_script_resolves_parent_segments() {
        let dir = Path::new(r"D:\yarn\bin");
        let got = shim_script(r#""%~dp0\..\global\.\node_modules\x\cli.js" %*"#, dir).unwrap();
        assert_eq!(got, Path::new(r"D:\yarn").join("global").join("node_modules").join("x").join("cli.js"));
        // Nothing above the drive root.
        assert!(shim_script(r#""%dp0%\..\..\..\x.js" %*"#, Path::new(r"D:\a")).is_none());
    }

    #[test]
    fn shim_pointing_up_resolves_only_when_the_target_exists() {
        let t = Tmp::new();
        t.touch("pnpm/bin/codex.cmd", "@echo off\r\n\"%dp0%\\..\\store\\codex.exe\" %*\r\n");
        let custom = t.0.join("pnpm").join("bin").join("codex.cmd");
        assert!(find(CliKind::Codex, custom.to_str().unwrap(), None, None, None).is_none());
        let exe = t.touch("pnpm/store/codex.exe", "");
        let p = find(CliKind::Codex, custom.to_str().unwrap(), None, None, None).unwrap();
        assert_eq!(p, Program { exe, prefix_args: vec![] });
    }

    #[test]
    #[cfg(windows)]
    fn windows_fallback_dirs_are_local_bin_and_npm() {
        let dirs = fallback_dirs(Some(Path::new(r"C:\Users\j")), Some(Path::new(r"C:\Users\j\AppData\Roaming")));
        assert_eq!(dirs, vec![PathBuf::from(r"C:\Users\j\.local\bin"), PathBuf::from(r"C:\Users\j\AppData\Roaming\npm")]);
    }

    /// An executable file, as the installers leave it on macOS.
    #[cfg(unix)]
    fn touch_executable(t: &Tmp, rel: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = t.touch(rel, "#!/bin/sh\n");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    #[test]
    #[cfg(unix)]
    fn finds_the_bare_executable_on_path() {
        let t = Tmp::new();
        let exe = touch_executable(&t, "bin/claude");
        // An .exe beside it is no Mac CLI.
        t.touch("bin/codex.exe", "");
        let path = std::env::join_paths([t.0.join("bin")]).unwrap();
        let p = find(CliKind::Claude, "", Some(&path), None, None).unwrap();
        assert_eq!(p, Program { exe, prefix_args: vec![] });
    }

    #[test]
    #[cfg(unix)]
    fn only_files_with_an_execute_bit_count() {
        let t = Tmp::new();
        let plain = t.touch("bin/claude", "");
        assert!(!is_runnable(&plain));
        assert!(!is_runnable(&t.0.join("bin")));
        assert!(is_runnable(&touch_executable(&t, "bin/codex")));
    }

    #[test]
    #[cfg(unix)]
    fn finds_an_npm_symlink_in_the_home_folders_without_path() {
        let t = Tmp::new();
        // npm -g links bin/codex to the package's script; the link is what runs.
        let target = touch_executable(&t, "home/.npm-global/lib/node_modules/@openai/codex/bin/codex.js");
        let link = t.0.join("home/.npm-global/bin/codex");
        fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let p = find(CliKind::Codex, "", None, Some(&t.0.join("home")), None).unwrap();
        assert_eq!(p, Program { exe: link, prefix_args: vec![] });
    }

    #[test]
    #[cfg(unix)]
    fn mac_fallback_dirs_cover_the_installers_newest_nvm_first() {
        let t = Tmp::new();
        let home = t.0.join("home");
        for v in ["v9.11.2", "v22.3.0", "v18.20.1", "system"] {
            fs::create_dir_all(home.join(".nvm/versions/node").join(v)).unwrap();
        }
        let dirs = fallback_dirs(Some(&home), None);
        assert_eq!(
            dirs,
            vec![
                home.join(".local/bin"),
                home.join(".claude/local"),
                home.join(".npm-global/bin"),
                home.join(".nvm/versions/node/v22.3.0/bin"),
                home.join(".volta/bin"),
                home.join(".bun/bin"),
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/usr/local/bin"),
            ]
        );
        // No home: still Homebrew's folders.
        assert_eq!(fallback_dirs(None, None), vec![PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")]);
    }

    #[test]
    #[cfg(unix)]
    fn child_path_adds_the_clis_folder_and_the_missing_install_folders() {
        let fallback = [PathBuf::from("/Users/j/.local/bin"), PathBuf::from("/opt/homebrew/bin")];
        let got = child_path(Path::new("/opt/homebrew/bin/claude"), Some(OsStr::new("/usr/bin:/bin")), &fallback);
        assert_eq!(got, OsString::from("/usr/bin:/bin:/opt/homebrew/bin:/Users/j/.local/bin"));
        // Already there: nothing twice.
        let got = child_path(Path::new("/usr/bin/claude"), Some(OsStr::new("/opt/homebrew/bin:/usr/bin")), &fallback);
        assert_eq!(got, OsString::from("/opt/homebrew/bin:/usr/bin:/Users/j/.local/bin"));
        // No PATH at all.
        assert_eq!(child_path(Path::new("/x/claude"), None, &[]), OsString::from("/x"));
    }

    #[test]
    fn parses_versions() {
        assert_eq!(parse_version("2.1.331 (Claude Code)\n").as_deref(), Some("2.1.331"));
        assert_eq!(parse_version("codex-cli 0.172.0").as_deref(), Some("0.172.0"));
        assert_eq!(parse_version("no version here"), None);
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn finds_the_desktop_apps_copy_newest_version_first() {
        let t = Tmp::new();
        let root = "Claude-Data/claude_pzs8sxrjxfjjc/claude-code";
        t.touch(&format!("{root}/2.1.9/aaa/claude.exe"), "");
        let newest = t.touch(&format!("{root}/2.1.331/8ceec14ae60c/claude.exe"), "");
        // Newer, but without an executable (an update half done): skipped.
        fs::create_dir_all(t.0.join(root).join("2.2.0").join("bbb")).unwrap();
        // Not a version folder.
        t.touch(&format!("{root}/latest/ccc/claude.exe"), "");
        let p = find_in_desktop_app(&t.0).unwrap();
        assert_eq!(p, Program { exe: newest.clone(), prefix_args: vec![] });
        assert!(is_desktop_copy(&newest));
        assert!(!is_desktop_copy(Path::new(r"C:\Users\x\.local\bin\claude.exe")));
    }

    /// A file that counts as runnable: on Unix it needs the execute bit.
    fn touch_runnable(t: &Tmp, rel: &str) -> PathBuf {
        let p = t.touch(rel, "");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        }
        p
    }

    #[test]
    fn finds_the_mac_desktop_apps_copy_newest_version_first() {
        let t = Tmp::new();
        let root = "home/Library/Application Support/Claude/claude-code";
        let bin = "claude.app/Contents/MacOS/claude";
        touch_runnable(&t, &format!("{root}/2.1.9/{bin}"));
        let newest = touch_runnable(&t, &format!("{root}/2.1.247/{bin}"));
        // Newer, but the bundle has no binary yet (an update half done): skipped.
        fs::create_dir_all(t.0.join(root).join("2.2.0").join("claude.app")).unwrap();
        // Not a version folder.
        touch_runnable(&t, &format!("{root}/current/{bin}"));
        let p = find_in_mac_desktop_app(&t.0.join("home")).unwrap();
        assert_eq!(p, Program { exe: newest.clone(), prefix_args: vec![] });
        assert!(is_desktop_copy(&newest));
        assert!(!is_desktop_copy(Path::new("/Users/j/.local/bin/claude")));
        // Homebrew's cask folder is named claude-code too, but holds no claude.app.
        assert!(!is_desktop_copy(Path::new("/opt/homebrew/Caskroom/claude-code/2.1.247/claude")));
    }

    #[test]
    fn no_mac_desktop_app_means_none() {
        let t = Tmp::new();
        assert!(find_in_mac_desktop_app(&t.0).is_none());
        fs::create_dir_all(t.0.join("Library/Application Support/Claude/claude-code/2.1.247")).unwrap();
        assert!(find_in_mac_desktop_app(&t.0).is_none());
    }

    #[test]
    fn finds_codex_in_its_packages_standalone_first() {
        let t = Tmp::new();
        let exe = if cfg!(windows) { "codex.exe" } else { "codex" };
        // The Codex desktop app's copy (a daemon-only install).
        let daemon = touch_runnable(&t, &format!("packages/app-server-daemon/current/bin/{exe}"));
        let p = find_in_codex_packages(&t.0).unwrap();
        assert_eq!(p, Program { exe: daemon, prefix_args: vec![] });
        // The standalone installer's copy wins: it is the one the user installed as a CLI.
        let standalone = touch_runnable(&t, &format!("packages/standalone/current/bin/{exe}"));
        assert_eq!(find_in_codex_packages(&t.0).unwrap().exe, standalone);
    }

    #[test]
    fn no_codex_packages_means_none() {
        let t = Tmp::new();
        assert!(find_in_codex_packages(&t.0).is_none());
        // A release folder without the selected `current`, or without the binary.
        touch_runnable(&t, "packages/standalone/releases/0.172.0/bin/codex.exe");
        fs::create_dir_all(t.0.join("packages/app-server-daemon/current/bin")).unwrap();
        assert!(find_in_codex_packages(&t.0).is_none());
    }

    #[test]
    fn finds_codex_in_the_mac_desktop_app() {
        let t = Tmp::new();
        let apps = [t.0.join("Applications"), t.0.join("home").join("Applications")];
        // A ChatGPT app without Codex in it.
        fs::create_dir_all(apps[0].join("ChatGPT.app/Contents/Resources")).unwrap();
        assert!(find_in_mac_codex_app(&apps).is_none());
        let user = touch_runnable(&t, "home/Applications/Codex.app/Contents/Resources/codex");
        assert_eq!(find_in_mac_codex_app(&apps), Some(Program { exe: user, prefix_args: vec![] }));
        let old = touch_runnable(&t, "Applications/Codex.app/Contents/Resources/codex");
        assert_eq!(find_in_mac_codex_app(&apps).unwrap().exe, old);
        let merged = touch_runnable(&t, "Applications/ChatGPT.app/Contents/Resources/codex");
        assert_eq!(find_in_mac_codex_app(&apps).unwrap().exe, merged);
    }

    #[test]
    fn finds_codex_in_the_windows_store_app() {
        let t = Tmp::new();
        // Only the desktop app itself (`Codex.exe`), without the CLI in it.
        touch_runnable(&t, "app/Codex.exe");
        assert!(find_in_codex_store_app(&t.0).is_none());
        let exe = touch_runnable(&t, "app/resources/codex.exe");
        assert_eq!(find_in_codex_store_app(&t.0), Some(Program { exe, prefix_args: vec![] }));
    }

    #[test]
    #[cfg(windows)]
    fn no_store_package_means_no_folder() {
        assert_eq!(store_package_dir("JuliePDF.NotInstalled_2p2nqsd0c76g0"), None);
    }

    #[test]
    fn codex_home_honours_the_env_override() {
        let home = Path::new("/h");
        assert_eq!(codex_home(None, Some(home)), Some(home.join(".codex")));
        assert_eq!(codex_home(Some(OsStr::new("")), Some(home)), Some(home.join(".codex")));
        assert_eq!(codex_home(Some(OsStr::new("/c")), Some(home)), Some(PathBuf::from("/c")));
        assert_eq!(codex_home(None, None), None);
    }

    #[test]
    fn no_desktop_app_means_none() {
        let t = Tmp::new();
        assert!(find_in_desktop_app(&t.0).is_none());
        t.touch("Claude-Data/claude_x/other/file.txt", "");
        assert!(find_in_desktop_app(&t.0).is_none());
    }

    #[test]
    fn parses_sign_in_status() {
        assert_eq!(
            parse_auth_status("{\n  \"loggedIn\": false,\n  \"authMethod\": \"none\"\n}\n"),
            Some((false, Some("none".to_string())))
        );
        assert_eq!(
            parse_auth_status("{\"loggedIn\": true, \"authMethod\": \"oauth_token\"}"),
            Some((true, Some("oauth_token".to_string())))
        );
        assert_eq!(parse_auth_status("{\"loggedIn\": true}"), Some((true, None)));
        assert_eq!(parse_auth_status("error: unknown command 'auth'"), None);
        assert_eq!(parse_auth_status("{\"other\": 1}"), None);
    }
}

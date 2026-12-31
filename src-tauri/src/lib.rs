pub mod ai;
pub mod commands;
#[cfg(dev)]
mod dev;
pub mod error;
#[cfg(target_os = "macos")]
mod menu;
pub mod pdf;

use commands::files::{
    LaunchFiles, UntitledFiles, create_blank_pdf, export_without_annotations, get_launch_files, merge_pdfs, open_pdf, path_exists, absolute_in, pdf_args,
    read_document, remove_blank_pdf, save_pdf, startup_files, sweep_blank_pdfs, write_temp_copy,
};
use commands::links::{open_url, reveal_file};
use commands::page_sources::{PageSourceStore, page_source_bytes, snapshot_page_source};
use commands::print::{print_copy, print_window};
use commands::recovery::{delete_recovery, file_stamp, list_recovery, read_recovery_image, write_recovery};
use commands::settings::{load_from, load_settings, save_settings, settings_path};
use commands::toolbar_file::{read_toolbar_file, write_toolbar_file};
use commands::updates::restart_app;
use commands::window::{LastPlacement, WindowState, window_state};
use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // Windows: opening a PDF while JuliePDF runs starts a second instance,
        // which hands its arguments over here and exits.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            open_files(app, absolute_in(pdf_args(args), std::path::Path::new(&cwd)))
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    // macOS: our own menu bar, whose Quit goes through the window's close
    // flow and which leaves ⌘W to the app (see menu.rs).
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu::build).on_menu_event(menu::on_event);
    #[cfg(all(dev, windows))]
    let builder = builder.on_page_load(dev::badge_taskbar_icon);
    let context = tauri::generate_context!();
    #[cfg(dev)]
    let context = dev::own_identity(context);
    builder
        .setup(|app| {
            #[cfg(dev)]
            dev::copy_installed_settings(app.handle());
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                enable_touchpad_pinch(&window);
            }
            // The window starts hidden (tauri.conf.json): place it as it was
            // last left, then show it, before the frontend has even loaded.
            if let Some(window) = app.get_webview_window("main") {
                let saved = settings_path(app.handle())
                    .and_then(|p| load_from(&p))
                    .ok()
                    .flatten()
                    .and_then(|v| WindowState::from_settings(&v));
                commands::window::restore(&window, saved);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
                commands::window::track(window, &window.state::<LastPlacement>());
            }
        })
        .manage(LastPlacement::default())
        // Empty until an AI run starts; nothing AI-related runs at startup.
        .manage(ai::CliRuns::default())
        .manage(PageSourceStore::default())
        .manage(UntitledFiles::default())
        .manage(LaunchFiles::new(startup_files(std::env::args().skip(1))))
        .invoke_handler(tauri::generate_handler![
            open_pdf,
            create_blank_pdf,
            remove_blank_pdf,
            sweep_blank_pdfs,
            write_temp_copy,
            get_launch_files,
            load_settings,
            save_settings,
            read_toolbar_file,
            write_toolbar_file,
            window_state,
            save_pdf,
            read_document,
            path_exists,
            merge_pdfs,
            export_without_annotations,
            print_copy,
            print_window,
            snapshot_page_source,
            page_source_bytes,
            write_recovery,
            list_recovery,
            read_recovery_image,
            delete_recovery,
            file_stamp,
            open_url,
            reveal_file,
            restart_app,
            ai::ai_cli_info,
            ai::ai_cli_generate,
            ai::ai_cli_cancel,
            ai::ai_cli_models
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            // macOS hands PDFs opened from Finder (double-click, Open With)
            // or dropped on the Dock icon over as an event, at startup and
            // while running, never as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                open_files(app, commands::files::pdf_paths(urls));
            }
            // Quitting from the Dock or by logging out skips the window's
            // close flow and can't be stopped: keep at least the placement.
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::RunEvent::Exit) {
                commands::window::save_on_exit(app);
            }
            // A generation still running would outlive the app: stop its CLI
            // tree (it uses the user's plan) and remove its temp folder.
            // Nothing to do, and nothing done, when no run is live.
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit)
                && app.state::<ai::CliRuns>().cancel_all() > 0
            {
                ai::run::remove_own_temp_dirs();
            }
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<UntitledFiles>().remove_all();
            }
        });
}

/// Brings the window to the front and opens `files`: queued with the launch
/// files while the frontend is still starting, else sent as `open-files`.
fn open_files(app: &tauri::AppHandle, files: Vec<String>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    if let Some(files) = app.state::<LaunchFiles>().deliver(files) {
        let _ = app.emit("open-files", files);
    }
}

/// `zoomHotkeysEnabled: false` (no Ctrl+wheel / Ctrl+± zoom of the whole UI)
/// also turns off WebView2 pinch, which swallows touchpad pinch before the page
/// sees it. Turn pinch back on: the page then receives pinch as Ctrl+wheel,
/// the viewer zooms the document, and `guardPageZoom` cancels it elsewhere.
/// This also enables touchscreen pinch, which the frontend turns off with
/// `touch-action` (base.css) and handles in the viewer.
#[cfg(windows)]
fn enable_touchpad_pinch(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings5;
    use windows::core::Interface;

    let result = window.with_webview(|webview| {
        // SAFETY: COM calls on the WebView2 controller, on the thread Tauri runs this closure on.
        let enabled = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.Settings())
                .and_then(|settings| settings.cast::<ICoreWebView2Settings5>())
                .and_then(|settings| settings.SetIsPinchZoomEnabled(true))
        };
        if let Err(e) = enabled {
            eprintln!("Could not enable touchpad pinch zoom: {e}");
        }
    });
    if let Err(e) = result {
        eprintln!("Could not access the webview to enable pinch zoom: {e}");
    }
}

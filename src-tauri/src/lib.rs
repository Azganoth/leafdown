use tauri::WindowEvent;
use tauri_plugin_frame::FramePluginBuilder;
use tauri_plugin_window_state::StateFlags;

#[cfg(test)]
mod command_contract_tests;
#[cfg(windows)]
mod connected;
mod debug;
#[cfg(feature = "desktop-e2e")]
mod desktop_e2e;
mod diagnostics;
mod document;
mod drop;
mod export;
mod file_utils;
mod folder;
#[cfg(windows)]
mod hosting;
#[cfg(windows)]
mod hosting_security;
mod image;
#[cfg(test)]
mod installer_tests;
mod kept_session;
mod launch;
mod link;
#[cfg(windows)]
mod mcp;
#[cfg(windows)]
mod mutation;
mod navigation;
mod path_utils;
mod remote_image;
mod revision_history;
mod sha256;
#[cfg(test)]
mod test_http_server;
#[cfg(test)]
mod test_utils;
mod text_encoding;
mod update_check;
mod watch_scope;
mod window;
mod window_controls;
mod window_documents;
mod window_tab_transfer;

const TITLEBAR_HEIGHT: u32 = 32;
const TITLEBAR_BUTTON_WIDTH: u32 = 52;
const TITLEBAR_BUTTON_HOVER_BACKGROUND: &str = "color-mix(in srgb, currentColor 12%, transparent)";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
// Public because src/main.rs is a separate binary crate that enters through the library crate.
pub fn run() {
    #[cfg(windows)]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp-stdio")) {
        if mcp::run(std::env::args_os().skip(2)).is_err() {
            eprintln!("Leafdown MCP requires an accessible local folder and valid grants.");
            std::process::exit(1);
        }
        return;
    }

    let diagnostics_runtime = diagnostics::DiagnosticsRuntime::new();
    let diagnostics_run_id = diagnostics_runtime.run_id().to_owned();

    let builder = tauri::Builder::default();

    // A second launch hands its arguments to the running process and exits during this plugin's
    // setup, before any later plugin starts. Development runs stay separate from an installed
    // Leafdown, which shares their identifier.
    let builder = if tauri::is_dev() {
        builder
    } else {
        builder.plugin(tauri_plugin_single_instance::init(launch::route_launch))
    };

    let builder = builder.plugin(diagnostics::build_log_plugin(diagnostics_run_id));

    #[cfg(windows)]
    let builder = builder
        .manage(connected::Connections::default())
        .manage(hosting::Hosting::default())
        .manage(hosting_security::HostingSecurity::default())
        .on_menu_event(hosting::on_menu);

    #[cfg(not(feature = "desktop-e2e"))]
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());

    #[cfg(feature = "desktop-e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init())
        .plugin(desktop_e2e::build_opener_plugin())
        .plugin(desktop_e2e::build_dialog_plugin());

    let context = tauri::generate_context!();

    #[cfg(feature = "desktop-e2e")]
    let context = {
        let mut context = context;

        if let Ok(identifier) = std::env::var("LEAFDOWN_E2E_APP_IDENTIFIER") {
            context.config_mut().identifier = identifier;
        }

        context
    };

    builder
        .plugin(
            tauri_plugin_window_state::Builder::new()
                // Startup shows the window after frontend initialization, including failure.
                .with_state_flags(StateFlags::all() ^ StateFlags::VISIBLE)
                .with_filter(|label| label == window::MAIN_WINDOW_LABEL)
                .build(),
        )
        .plugin(navigation::build_navigation_guard_plugin())
        .plugin(
            FramePluginBuilder::new()
                .titlebar_height(TITLEBAR_HEIGHT)
                .button_width(TITLEBAR_BUTTON_WIDTH)
                .auto_titlebar(true)
                .button_hover_bg(TITLEBAR_BUTTON_HOVER_BACKGROUND)
                // The plugin's region keeps its configured size at every zoom level, so
                // `window_controls` places one over the rendered maximize button instead.
                .snap_overlay(false)
                .build(),
        )
        .plugin(tauri_plugin_zustand::init())
        .manage(diagnostics_runtime)
        .manage(document::DocumentWatcherState::default())
        .manage(folder::FolderWatcherState::default())
        .manage(kept_session::KeptSession::default())
        .manage(launch::LaunchDocuments::from_process())
        .manage(window::CloseRequestGuard::default())
        .manage(window::QuitSequence::default())
        .manage(window::WindowFocusOrder::default())
        .manage(window::WindowNumbering::default())
        .manage(window_documents::WindowDocuments::default())
        .manage(window_tab_transfer::TabTransfers::default())
        .setup(|app| {
            let package_info = app.package_info();
            let app_version = package_info.version.to_string();

            log::info!(
                "{}",
                diagnostics::format_app_started_diagnostic(
                    package_info.name.as_str(),
                    app_version.as_str(),
                    app.config().identifier.as_str(),
                )
            );

            kept_session::load_kept_session(app.handle());
            revision_history::History::initialize(app);

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => window::handle_close_requested(window, api),
            WindowEvent::Focused(true) => window::record_window_focus(window),
            WindowEvent::Resized(_) => window_controls::reposition_maximize_control(window),
            WindowEvent::Destroyed => {
                // Decided before the quit moves on, while it still counts as under way.
                let keeps_session = kept_session::keeps_session(window);

                kept_session::forget_window_session(window, keeps_session);
                #[cfg(windows)]
                tauri::Manager::state::<connected::Connections>(window).forget(window.label());
                window::forget_close_request(window);
                window::forget_window_focus(window);
                window_controls::forget_maximize_control(window);
                launch::forget_window_launches(window);
                document::stop_window_document_watchers(window);
                folder::stop_window_folder_watcher(window);
                window_documents::forget_window_documents(window);
                window_tab_transfer::forget_window_tab_transfers(window);
                window::continue_quit(window);
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            document::open_markdown_file,
            document::save_markdown_file,
            document::copy::save_markdown_copy,
            document::inspect_markdown_file,
            document::watch_markdown_document,
            document::unwatch_markdown_document,
            revision_history::list_document_revisions,
            revision_history::read_document_revision,
            revision_history::clear_document_history,
            revision_history::clear_all_document_history,
            drop::inspect_dropped_path,
            export::read_markdown_image,
            export::write_html_export,
            debug::open_webview_devtools,
            diagnostics::get_diagnostics_summary,
            document::drawing::recover_document_drawing,
            document::drawing::trash_document_drawing,
            document::drawing::validate_drawing_image,
            document::drawing::validate_drawing_scene,
            image::resolve_markdown_image_target,
            #[cfg(windows)]
            mcp::local_assistant_setup,
            #[cfg(windows)]
            hosting_security::hosting_access,
            #[cfg(windows)]
            hosting_security::update_browser_pairing,
            #[cfg(windows)]
            hosting_security::grant_hosting_access,
            #[cfg(windows)]
            hosting_security::revoke_hosting_access,
            #[cfg(windows)]
            hosting_security::devices::remembered_browsers,
            #[cfg(windows)]
            hosting_security::devices::revoke_remembered_browser,
            #[cfg(windows)]
            connected::open_connected_window,
            #[cfg(windows)]
            connected::connect_folder,
            #[cfg(windows)]
            connected::connected_request,
            #[cfg(windows)]
            connected::disconnect_folder,
            #[cfg(windows)]
            hosting::hosting_status,
            #[cfg(windows)]
            hosting::easy::easy_hosting,
            #[cfg(windows)]
            hosting::start_hosting,
            #[cfg(windows)]
            hosting::stop_hosting,
            kept_session::clear_kept_session,
            kept_session::enable_kept_session,
            kept_session::report_window_session,
            kept_session::restore_window_session,
            kept_session::named_folders::list_named_folders,
            kept_session::named_folders::create_named_folder,
            kept_session::named_folders::edit_named_folder,
            kept_session::named_folders::select_named_folder,
            kept_session::named_folders::read_parked_document,
            kept_session::named_folders::move_parked_document,
            kept_session::named_folders::detach_retained_folder,
            kept_session::named_folders::focus_folder_session,
            kept_session::named_folders::open_folder_session_in_new_window,
            launch::take_launch_document_paths,
            remote_image::fetch_remote_image,
            update_check::check_for_updates,
            link::resolve_markdown_link_target,
            link::resolve_wiki_link_target,
            link::open_markdown_link_target,
            folder::scan_markdown_folder,
            folder::open_markdown_folder,
            folder::read_folder_search_files,
            folder::preflight_folder_replacement,
            folder::write_folder_replacement_files,
            folder::watch_markdown_folder,
            folder::unwatch_markdown_folder,
            folder::create_folder_file,
            folder::open_folder_asset,
            folder::create_article_directory,
            #[cfg(windows)]
            folder::clipboard::folder_clipboard,
            folder::duplicate::copy_destination_directory,
            folder::duplicate::duplicate_folder_entry,
            folder::rename_folder_entry,
            folder::trash_folder_entry,
            window::decline_window_close,
            window::open_new_window,
            window_tab_transfer::prepare_document_tab_window,
            window_tab_transfer::receive_document_tab_window,
            window_tab_transfer::finish_document_tab_window,
            window::quit_application,
            window_controls::set_maximize_control_bounds,
            kept_session::named_folders::list_other_drafts,
            window_documents::set_window_documents,
            window_documents::claim_window_document,
            window_documents::notify_documents_moved,
            window_documents::notify_documents_removed
        ])
        .build(context)
        .unwrap_or_else(|error| {
            log::error!("error while running tauri application: {error}");
            panic!("error while running tauri application: {error}");
        })
        .run(|app, event| {
            #[cfg(windows)]
            hosting::on_run(app, event);
            #[cfg(not(windows))]
            let _ = (app, event);
        });
}

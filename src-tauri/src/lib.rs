pub mod commands;
pub mod exthost;

use tauri::{Manager, RunEvent, WindowEvent};
use commands::agents::AgentRunnerState;
use commands::ai::AiState;
use commands::discord_rpc::DiscordRpcState;
use commands::fs_ops::WorkspaceRegistry;
use commands::lsp::LspManager;
use commands::preview_proxy::PreviewProxyState;
use commands::pty::PtyManager;
use commands::wakatime::WakaTimeHeartbeatState;
use commands::watcher::FsWatcherState;
use exthost::session::ExtensionHostState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(PtyManager::default())
        .manage(DiscordRpcState::default())
        .manage(WorkspaceRegistry::default())
        .manage(FsWatcherState::default())
        .manage(LspManager::default())
        .manage(AiState::default())
        .manage(AgentRunnerState::default())
        .manage(PreviewProxyState::default())
        .manage(WakaTimeHeartbeatState::default())
        .manage(ExtensionHostState::default())
        .invoke_handler(tauri::generate_handler![
            commands::fs_ops::register_workspace_root,
            commands::fs_ops::list_dir_tree,
            commands::fs_ops::list_dir_children,
            commands::fs_ops::read_text_file,
            commands::fs_ops::read_binary_file,
            commands::fs_ops::write_text_file,
            commands::fs_ops::create_entry,
            commands::fs_ops::rename_entry,
            commands::fs_ops::copy_entry,
            commands::fs_ops::delete_entry,
            commands::fs_ops::reveal_in_explorer,
            commands::fs_ops::get_git_overview,
            commands::fs_ops::get_git_diff,
            commands::fs_ops::create_git_worktree,
            commands::fs_ops::get_git_history,
            commands::fs_ops::get_commit_details,
            commands::search_io::stream_workspace_files,
            commands::search_io::search_workspace_text,
            commands::watcher::watch_workspace,
            commands::lsp::set_eco_mode,
            commands::lsp::get_lsp_status,
            commands::lsp::ensure_lsp_for_file,
            commands::lsp::lsp_did_open,
            commands::pty::spawn_pty,
            commands::pty::write_pty,
            commands::pty::resize_pty,
            commands::pty::kill_pty,
            commands::pty::kill_pty_by_tab,
            commands::pty::kill_all_ptys,
            commands::tools::detect_environment,
            commands::tools::run_eslint,
            commands::tools::get_default_workspace,
            commands::tools::import_vscode_settings,
            commands::tools::is_gpui_available,
            commands::tools::switch_to_gpui_mode,
            commands::github::github_get_profile,
            commands::github::github_sign_in_token,
            commands::github::github_sign_out,
            commands::git_native::git_line_markers,
            commands::git_native::git_blame_line,
            commands::git_native::git_stage_file,
            commands::git_native::git_unstage_file,
            commands::git_native::git_discard_file,
            commands::git_native::git_commit,
            commands::git_native::git_pull,
            commands::git_native::git_push,
            commands::git_native::git_fetch,
            commands::git_native::git_rebase,
            commands::git_native::git_list_branches,
            commands::git_native::git_checkout_branch,
            commands::git_native::git_stash,
            commands::palette::fuzzy_search_files,
            commands::palette::extract_file_symbols,
            commands::palette::detect_workspace_tasks,
            commands::local_history::save_history_snapshot,
            commands::local_history::list_file_history,
            commands::local_history::read_history_snapshot,
            commands::agents::agent_check_statuses,
            commands::agents::agent_run_prompt,
            commands::agents::agent_cancel_run,
            commands::agents::agent_install_antigravity,
            commands::agents::agent_start_agy_oauth,
            commands::agents::agent_save_google_key,
            commands::agents::open_external_url,
            commands::agents::agy_list_history,
            commands::agents::agy_read_history,
            commands::agents::agy_list_models,
            commands::agents::send_windows_notification,
            commands::agents::list_installed_skills,
            commands::agents::install_skill,
            commands::agents::save_pasted_image,
            commands::updater::check_for_updates,
            commands::updater::download_and_install_update,
            commands::discord_rpc::update_discord_rpc,
            commands::discord_rpc::get_discord_rpc_status,
            commands::extensions::search_openvsx,
            commands::extensions::install_vsix_url,
            commands::extensions::install_local_vsix,
            commands::extensions::list_vscode_extensions,
            commands::extensions::import_vscode_extensions,
            commands::extensions::list_installed_extensions,
            commands::extensions::set_extension_enabled,
            commands::extensions::get_extension_stores,
            commands::extensions::save_extension_stores,
            commands::extensions::read_extension_file,
            commands::extensions::read_extension_file_base64,
            commands::extensions::uninstall_extension,
            commands::extensions::start_node_extension_host,
            commands::extensions::send_node_extension_host,
            commands::extensions::get_extension_host_status,
            commands::extensions::activate_extension_event,
            commands::extensions::restart_extension_host,
            commands::extensions::stop_extension_host,
            commands::extensions::reply_ext_host_rpc,
            commands::extensions::call_ext_host_rpc,
            commands::collab::start_collab_host,
            commands::collab::stop_collab_host,
            commands::collab::get_collab_status,
            commands::ai::ai_set_api_key,
            commands::ai::ai_has_api_key,
            commands::ai::ai_delete_api_key,
            commands::ai::ai_load_settings,
            commands::ai::ai_save_settings,
            commands::ai::ai_list_ollama_models,
            commands::ai::ai_list_models,
            commands::ai::ai_stream_chat,
            commands::ai::ai_cancel_stream,
            commands::preview_proxy::ensure_preview_proxy,
            commands::wakatime::wakatime_get_status,
            commands::wakatime::wakatime_save_key,
            commands::wakatime::wakatime_remove_key,
            commands::wakatime::wakatime_send_heartbeat,
        ])
        .on_window_event(|window, event| {
            #[cfg(windows)]
            if let WindowEvent::Focused(focused) = event {
                use webview2_com::Microsoft::Web::WebView2::Win32::{
                    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
                };
                use windows_core::Interface;

                if let Some(main) = window.get_webview_window("main").filter(|_| window.label() == "main") {
                    let target = if *focused {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                    } else {
                        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                    };
                    // The controller belongs to this UI thread. Older runtimes
                    // without ICoreWebView2_19 keep their default memory policy.
                    let _ = main.with_webview(move |view| unsafe {
                        if let Ok(core) = view.controller().CoreWebView2()
                            .and_then(|core| core.cast::<ICoreWebView2_19>())
                        {
                            let _ = core.SetMemoryUsageTargetLevel(target);
                        }
                    });
                }
            }
            if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().state::<PtyManager>().kill_all();
            }
        })
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_icon(tauri::include_image!("icons/128x128.png"));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building MCode")
        .run(|app_handle, event| {
            if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
                app_handle.state::<PtyManager>().kill_all();
            }
        });
}

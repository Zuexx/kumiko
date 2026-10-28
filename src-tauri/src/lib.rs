mod commands;
mod git;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::open_repo,
            commands::repo_summary,
            commands::log,
            commands::refs,
            commands::status,
            commands::commit_files,
            commands::diff,
            commands::stage,
            commands::unstage,
            commands::discard,
            commands::apply_patch,
            commands::intent_to_add,
            commands::commit,
            commands::checkout,
            commands::checkout_remote,
            commands::create_branch,
            commands::delete_branch,
            commands::delete_remote_branch,
            commands::fetch,
            commands::pull,
            commands::push,
            commands::stash_push,
            commands::stash_pop,
            commands::conflict_file,
            commands::resolve_conflict,
            commands::resolve_side,
            commands::unresolve,
            commands::abort_operation,
            commands::continue_operation,
            commands::merge_preview,
            commands::merge,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

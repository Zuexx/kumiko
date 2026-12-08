#[macro_use]
mod i18n;
mod accounts;
mod branch_status;
mod actions;
mod app_update;
mod ado;
mod ado_pr;
mod ado_http;
mod clone;
mod commands;
pub mod events;
mod gh;
mod gh_accounts;
mod gh_pr;
mod git;
mod git_auth;
mod github;
mod github_http;
mod history;
mod logging;
mod new_repo;
mod organize;
mod pr;
mod remote_repos;
mod files;
mod stash;
mod undo;
mod worktree;

pub use logging::LogPlacement;

#[cfg(test)]
mod accounts_tests;
#[cfg(test)]
mod app_update_tests;
#[cfg(test)]
mod ado_tests;
#[cfg(test)]
mod clone_tests;
#[cfg(test)]
mod gh_accounts_tests;
#[cfg(test)]
mod gh_pr_tests;
#[cfg(test)]
mod git_auth_tests;
#[cfg(test)]
mod git_tests;
#[cfg(test)]
mod github_http_tests;
#[cfg(test)]
mod logging_tests;
#[cfg(test)]
mod remote_repos_tests;

#[cfg(target_os = "macos")]
fn mac_menu_leaving_cmd_w_to_close_tab<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as P, Submenu};
    let name = app.package_info().name.clone();
    Menu::with_items(app, &[
        &Submenu::with_items(app, name, true, &[
            &MenuItem::with_id(app, "about", verbatim!("關於 Kumiko"), true, None::<&str>)?,
            &P::separator(app)?,
            &P::services(app, None)?,
            &P::separator(app)?,
            &P::hide(app, None)?,
            &P::hide_others(app, None)?,
            &P::separator(app)?,
            &P::quit(app, None)?,
        ])?,
        &Submenu::with_items(app, "Edit", true, &[
            &P::undo(app, None)?,
            &P::redo(app, None)?,
            &P::separator(app)?,
            &P::cut(app, None)?,
            &P::copy(app, None)?,
            &P::paste(app, None)?,
            &P::select_all(app, None)?,
        ])?,
        &Submenu::with_items(app, "View", true, &[&P::fullscreen(app, None)?])?,
        &Submenu::with_items(app, "Window", true, &[&P::minimize(app, None)?, &P::maximize(app, None)?])?,
    ])
}

#[cfg(all(feature = "bridge", not(debug_assertions)))]
compile_error!("feature `bridge` is for e2e only and must never be in a release build");

#[cfg(feature = "bridge")]
#[doc(hidden)]
pub mod bridge_direct {
    pub use crate::commands::{log, open_repo, status};
}

pub fn invoke_handler<R: tauri::Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        i18n::set_locale,
        app_update::update_check,
        app_update::update_install,
        commands::git_check,
        history::file_history,
        history::blame,
        history::commit_info,
        commands::platform_info,
        accounts::accounts_list,
        accounts::account_connect,
        accounts::account_remove,
        remote_repos::remote_repos,
        clone::clone_repo,
        clone::clone_cancel,
        new_repo::new_repo_dir,
        new_repo::gitignore_templates,
        new_repo::new_repo_init,
        new_repo::new_repo_publish,
        new_repo::gh_new_repo_owners,
        new_repo::gh_repo_name_free,
        new_repo::gh_create_repo,
        gh_accounts::gh_accounts,
        gh_accounts::gh_login_start,
        gh_accounts::gh_login_wait,
        gh_accounts::gh_login_cancel,
        gh_accounts::gh_adopt,
        gh_accounts::gh_account_use,
        gh_accounts::gh_account_remove,
        commands::open_repo,
        undo::undo_history,
        undo::undo_check,
        undo::undo,
        undo::redo,
        pr::forge_repo,
        pr::origin_is_github,
        pr::ado_avatar,
        pr::pr_list,
        pr::pr_detail,
        pr::pr_files,
        pr::pr_template,
        pr::pr_commits_local,
        pr::pr_create,
        pr::pr_merge,
        pr::pr_disable_auto,
        pr::pr_review,
        pr::pr_comment,
        pr::pr_ready,
        pr::pr_update_branch,
        pr::pr_checkout,
        pr::pr_rerun_failed,
        pr::pr_vote,
        pr::pr_thread_reply,
        pr::pr_thread_status,
        pr::pr_line_comment,
        pr::pr_search_people,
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
        commands::delete_branches,
        branch_status::branch_status,
        organize::organize_range,
        organize::organize_count,
        organize::organize_commits,
        worktree::worktree_list,
        worktree::worktree_add,
        worktree::worktree_remove,
        worktree::worktree_changes,
        worktree::dir_state,
        commands::delete_remote_branch,
        commands::check_ref_name,
        commands::remote_tags,
        commands::create_tag,
        commands::push_tag,
        commands::delete_tag,
        commands::rename_branch,
        commands::set_upstream,
        commands::fetch,
        commands::pull,
        commands::push,
        commands::stash_push,
        commands::stash_pop,
        stash::stash_files,
        stash::stash_apply,
        stash::stash_abandon,
        stash::stash_drop,
        stash::stash_rename,
        stash::stash_branch,
        commands::auto_fetch,
        commands::commit_count,
        files::open_file,
        files::reveal_file,
        files::ignore_preview,
        files::ignore_add,
        commands::conflict_file,
        commands::resolve_conflict,
        commands::resolve_side,
        commands::unresolve,
        commands::abort_operation,
        commands::continue_operation,
        commands::merge_preview,
        actions::action_preview,
        actions::reset_to,
        actions::cherry_pick,
        actions::revert_commit,
        actions::push_rejection,
        actions::force_push,
        commands::merge,
        logging::report_frontend_error,
    ]
}

pub fn setup_with<R: tauri::Runtime>(app: &tauri::AppHandle<R>, placement: LogPlacement) -> Result<(), String> {
    app.plugin(logging::plugin(logging::log_policy(cfg!(debug_assertions), placement)))
        .map_err(|e| e.to_string())?;
    logging::install_panic_hook();
    use_app_accounts_for_git(app)
}

fn use_app_accounts_for_git<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    let dir = accounts::data_dir(app)?;
    git_auth::set_source(Box::new(gh_accounts::AppCreds { dir }));
    Ok(())
}

pub fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.menu(mac_menu_leaving_cmd_w_to_close_tab).on_menu_event(|app, e| {
        use tauri::Emitter;
        if e.id() == "about" {
            let _ = app.emit(events::SHOW_ABOUT, ());
        }
    });
    builder
        .setup(|app| {
            setup_with(app.handle(), LogPlacement::Standard)?;
            Ok(())
        })
        .invoke_handler(invoke_handler())
        .run(context())
        .expect("error while running tauri application");
}

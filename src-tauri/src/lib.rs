#[macro_use]
mod i18n;
#[macro_use]
mod str_enum;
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
mod gitlab;
mod gitlab_http;
mod gitlab_pr;
mod gitlab_write;
mod history;
pub mod ipc;
mod logging;
mod new_repo;
mod organize;
mod pr;
mod pr_thread;
mod remote_repos;
mod files;
mod stash;
mod undo;
mod worktree;

pub use ipc::SpectaRuntime;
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
mod gitlab_accounts_tests;
#[cfg(test)]
mod gitlab_local_tests;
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

pub fn invoke_handler<R: SpectaRuntime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    R::specta_builder().invoke_handler()
}

pub fn setup_with<R: SpectaRuntime>(app: &tauri::AppHandle<R>, placement: LogPlacement) -> Result<(), String> {
    app.plugin(logging::plugin(logging::log_policy(cfg!(debug_assertions), placement)))
        .map_err(|e| e.to_string())?;
    logging::install_panic_hook();
    R::specta_builder().mount_events(app);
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
        use tauri_specta::Event;
        if e.id() == "about" {
            let _ = events::ShowAbout.emit(app);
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

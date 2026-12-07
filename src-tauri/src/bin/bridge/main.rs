mod server;

const NATIVE_ONLY: &[&str] = &[
    "open_file",
    "reveal_file",
    "update_install",
    "account_connect",
    "account_remove",
    "gh_login_start",
    "gh_login_wait",
    "gh_adopt",
    "gh_account_use",
    "gh_account_remove",
];

fn main() {
    server::run(server::App {
        identifier: "dev.zuexx.kumiko.bridge",
        native_only: NATIVE_ONLY,
        events: kumiko_lib::events::ALL,
        trace_env: "KUMIKO_BRIDGE_TRACE",
        context: kumiko_lib::context,
        invoke_handler: || Box::new(kumiko_lib::invoke_handler()),
        setup: kumiko_lib::use_app_accounts_for_git,
        prepare_home: |home| std::fs::write(home.join(".gitconfig"), "[user]\n\tuseConfigOnly = true\n"),
    });
}

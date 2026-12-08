use std::time::{SystemTime, UNIX_EPOCH};

use tauri::test::{mock_builder, mock_context, noop_assets};
use kumiko_lib::{LogPlacement, setup_with};

#[test]
fn a_panic_is_written_to_the_log_before_the_process_ends() {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).expect("clock").as_nanos();
    let dir = std::env::temp_dir().join(format!("kumiko-panic-log-{}-{nanos}", std::process::id()));
    let marker = format!("panic-marker-{nanos}");

    let app = mock_builder().build(mock_context(noop_assets())).expect("mock app");
    setup_with(app.handle(), LogPlacement::Folder(dir.clone())).expect("setup");
    let caught = std::panic::catch_unwind(|| panic!("{marker}"));
    assert!(caught.is_err());

    let logged: String = std::fs::read_dir(&dir)
        .expect("log folder")
        .map(|entry| std::fs::read_to_string(entry.expect("log entry").path()).expect("log file"))
        .collect();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(
        logged.contains("panic:") && logged.contains(&marker),
        "the log should have the panic and {marker}, got:\n{logged}"
    );
}

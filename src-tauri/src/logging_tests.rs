use std::path::PathBuf;

use log::LevelFilter;

use crate::logging::{FileSink, KEEP_OLD_FILES, LogPlacement, LogPolicy, MAX_FILE_BYTES, log_policy};

#[test]
fn development_logs_debug_to_the_console_only() {
    assert_eq!(
        log_policy(true, LogPlacement::Standard),
        LogPolicy { level: LevelFilter::Debug, console: true, file: None }
    );
}

#[test]
fn release_logs_info_to_the_system_log_folder() {
    assert_eq!(
        log_policy(false, LogPlacement::Standard),
        LogPolicy { level: LevelFilter::Info, console: false, file: Some(FileSink::LogDir) }
    );
}

#[test]
fn a_given_folder_gets_debug_logs_in_any_build() {
    let dir = PathBuf::from("/tmp/bridge-home/logs");
    for debug in [true, false] {
        assert_eq!(
            log_policy(debug, LogPlacement::Folder(dir.clone())),
            LogPolicy { level: LevelFilter::Debug, console: false, file: Some(FileSink::Folder(dir.clone())) }
        );
    }
}

#[test]
fn log_files_stop_at_5_mb_and_keep_2_old_files() {
    assert_eq!((MAX_FILE_BYTES, KEEP_OLD_FILES), (5_000_000, 2));
}

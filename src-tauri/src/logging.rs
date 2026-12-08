use std::backtrace::Backtrace;
use std::path::PathBuf;

use log::LevelFilter;
use tauri::Runtime;
use tauri::plugin::TauriPlugin;
use tauri_plugin_log::{Builder, RotationStrategy, Target, TargetKind};

pub enum LogPlacement {
    Standard,
    Folder(PathBuf),
}

#[derive(Debug, PartialEq)]
pub(crate) struct LogPolicy {
    pub(crate) level: LevelFilter,
    pub(crate) console: bool,
    pub(crate) file: Option<FileSink>,
}

#[derive(Debug, PartialEq)]
pub(crate) enum FileSink {
    LogDir,
    Folder(PathBuf),
}

pub(crate) const MAX_FILE_BYTES: u128 = 5_000_000;
pub(crate) const KEEP_OLD_FILES: usize = 2;

pub(crate) fn log_policy(debug: bool, placement: LogPlacement) -> LogPolicy {
    match placement {
        LogPlacement::Folder(dir) => LogPolicy { level: LevelFilter::Debug, console: false, file: Some(FileSink::Folder(dir)) },
        LogPlacement::Standard if debug => LogPolicy { level: LevelFilter::Debug, console: true, file: None },
        LogPlacement::Standard => LogPolicy { level: LevelFilter::Info, console: false, file: Some(FileSink::LogDir) },
    }
}

pub(crate) fn plugin<R: Runtime>(policy: LogPolicy) -> TauriPlugin<R> {
    let mut builder = Builder::new()
        .clear_targets()
        .level(policy.level)
        .max_file_size(MAX_FILE_BYTES)
        .rotation_strategy(RotationStrategy::KeepSome(KEEP_OLD_FILES));
    if policy.console {
        builder = builder.target(Target::new(TargetKind::Stdout));
    }
    builder = match policy.file {
        Some(FileSink::LogDir) => builder.target(Target::new(TargetKind::LogDir { file_name: None })),
        Some(FileSink::Folder(path)) => builder.target(Target::new(TargetKind::Folder { path, file_name: None })),
        None => builder,
    };
    builder.build()
}

pub(crate) fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}\n{}", Backtrace::force_capture());
        log::logger().flush();
        previous(info);
    }));
}

#[tauri::command]
#[specta::specta]
pub fn report_frontend_error(report: String) {
    log::error!(target: "frontend", "{report}");
}

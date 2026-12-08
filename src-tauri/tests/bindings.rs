use std::path::{Path, PathBuf};

use kumiko_lib::SpectaRuntime;
use kumiko_lib::ipc::typescript;

fn committed_bindings() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/ipc/bindings.ts")
}

fn export_to(path: &Path) {
    tauri::Wry::specta_builder().export(typescript(), path).expect("export bindings");
}

fn read_normalized(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_default().replace("\r\n", "\n")
}

#[test]
fn bindings_are_fresh() {
    let fresh = std::env::temp_dir().join(format!("kumiko-bindings-{}.ts", std::process::id()));
    export_to(&fresh);
    let expected = read_normalized(&fresh);
    let _ = std::fs::remove_file(&fresh);
    assert!(
        read_normalized(&committed_bindings()) == expected,
        "src/ipc/bindings.ts 和 Rust 指令、事件對不上：跑 `pnpm bindings` 重新產生，連同 Rust 改動一起提交"
    );
}

#[test]
#[ignore = "pnpm bindings 專用：重新產生 src/ipc/bindings.ts"]
fn write_bindings() {
    export_to(&committed_bindings());
}

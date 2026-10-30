// 找 git 與「沒裝 Git」的判斷。

use crate::commands::tests::Tmp;
use crate::gh::locate_exe;
use crate::git::{check_with, spawn_error_text, GIT_MISSING};
use std::io::{Error, ErrorKind};

fn exe(name: &str) -> String {
    if cfg!(windows) { format!("{name}.exe") } else { name.to_string() }
}

#[test]
fn locate_exe_uses_extra_dirs_when_path_is_short() {
    let t = Tmp::new();
    let dir = t.path("brew");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(format!("{dir}/{}", exe("git")), "").unwrap();
    // 從 Finder／Dock 啟動時 PATH 很短
    assert_eq!(
        locate_exe("git", Some(t.path("nonexistent").into()), &[dir.as_str()]),
        Some(std::path::Path::new(&dir).join(exe("git")))
    );
    assert_eq!(locate_exe("git", Some(t.path("nonexistent").into()), &[t.path("nothing").as_str()]), None);
}

#[test]
fn spawn_not_found_is_git_missing() {
    assert_eq!(spawn_error_text(Error::from(ErrorKind::NotFound)), GIT_MISSING);
    let other = spawn_error_text(Error::from(ErrorKind::PermissionDenied));
    assert!(other.contains("無法執行 git"), "{other}");
}

#[test]
fn check_with_missing_program_is_false() {
    let t = Tmp::new();
    assert!(!check_with(std::path::Path::new(&t.path("no-git-here"))));
}

#[cfg(unix)]
fn script(t: &Tmp, name: &str, body: &str) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let p = std::path::PathBuf::from(t.path(name));
    std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    p
}

#[cfg(unix)]
#[test]
fn check_with_failing_git_is_not_missing() {
    let t = Tmp::new();
    let p = script(&t, "git", "echo 'fatal: something else' >&2; exit 1");
    assert!(check_with(&p));
}

#[cfg(unix)]
#[test]
fn check_with_mac_shim_without_tools_is_missing() {
    // macOS 沒裝命令列工具時，/usr/bin/git 是佔位程式，會印這段後失敗
    let t = Tmp::new();
    let p = script(
        &t,
        "git",
        "echo 'xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun' >&2; exit 1",
    );
    assert!(!check_with(&p));
}

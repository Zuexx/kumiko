use crate::commands::tests::Tmp;
use crate::gh::locate_exe;
use crate::git::{check_with, program_from, windows_git_dirs, spawn_error_text, GIT_MISSING};
use std::path::PathBuf;
use std::sync::Mutex;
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
    let t = Tmp::new();
    let p = script(
        &t,
        "git",
        "echo 'xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun' >&2; exit 1",
    );
    assert!(!check_with(&p));
}

#[cfg(unix)]
#[test]
fn check_with_fresh_mac_without_tools_is_missing() {
    let t = Tmp::new();
    let p = script(
        &t,
        "git",
        "echo 'xcode-select: note: No developer tools were found, requesting install.' >&2; exit 1",
    );
    assert!(!check_with(&p));
}

#[test]
fn program_from_keeps_looking_until_git_is_found_then_remembers_it() {
    let cache = Mutex::new(None);
    assert_eq!(program_from(&cache, || None), PathBuf::from("git"));
    assert_eq!(program_from(&cache, || Some(PathBuf::from("/new/git"))), PathBuf::from("/new/git"));
    assert_eq!(program_from(&cache, || Some(PathBuf::from("/other/git"))), PathBuf::from("/new/git"));
}

#[test]
fn windows_git_dirs_include_per_user_install() {
    let d = windows_git_dirs(Some(r"C:\Users\a\AppData\Local".into()));
    assert!(d.contains(&r"C:\Program Files\Git\cmd".to_string()));
    assert!(d.contains(&r"C:\Users\a\AppData\Local\Programs\Git\cmd".to_string()), "{d:?}");
    assert_eq!(windows_git_dirs(None), vec![r"C:\Program Files\Git\cmd".to_string()]);
}

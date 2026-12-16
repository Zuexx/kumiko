use crate::clone::*;
use crate::commands::tests::{init_repo, Tmp};
use std::path::Path;
use std::sync::Mutex;

fn source_repo_url(t: &Tmp) -> String {
    let src = init_repo(&t.path("src"));
    format!("file://{src}")
}

#[test]
fn clone_local_bare() {
    let t = Tmp::new();
    let url = source_repo_url(&t);
    let dest = t.path("out/dest");
    clone_with(&url, Path::new(&dest), &[], &|_, _| {}, &|| false).unwrap();
    assert!(Path::new(&dest).join(".git").exists());
    assert!(Path::new(&dest).join("README.md").exists());
}

#[test]
fn progress_lines_split_on_carriage_return_reach_100() {
    let t = Tmp::new();
    let url = source_repo_url(&t);
    let dest = t.path("dest");
    let seen = Mutex::new(Vec::new());
    clone_with(&url, Path::new(&dest), &[], &|p, n| seen.lock().unwrap().push((p, n)), &|| false).unwrap();
    let seen = seen.into_inner().unwrap();
    assert!(seen.contains(&(Phase::Receiving, 100)), "{seen:?}");
    assert!(seen.len() > 1, "{seen:?}");
}

#[test]
fn exists_nonempty_blocks() {
    let t = Tmp::new();
    let url = source_repo_url(&t);
    let dest = t.path("dest");
    std::fs::create_dir_all(&dest).unwrap();
    std::fs::write(format!("{dest}/a.txt"), "x").unwrap();
    let r = clone_with(&url, Path::new(&dest), &[], &|_, _| {}, &|| false);
    assert_eq!(r, Err("CLONE_EXISTS".into()));
    assert!(Path::new(&dest).join("a.txt").exists());
}

#[test]
fn cancel_removes_created_dir() {
    let t = Tmp::new();
    let url = source_repo_url(&t);
    let dest = t.path("new/dest");
    let r = clone_with(&url, Path::new(&dest), &[], &|_, _| {}, &|| true);
    assert_eq!(r, Err("CANCELLED".into()));
    assert!(!Path::new(&dest).exists());
}

#[test]
fn cancel_keeps_preexisting_empty_dir() {
    let t = Tmp::new();
    let url = source_repo_url(&t);
    let dest = t.path("dest");
    std::fs::create_dir_all(&dest).unwrap();
    let r = clone_with(&url, Path::new(&dest), &[], &|_, _| {}, &|| true);
    assert_eq!(r, Err("CANCELLED".into()));
    assert!(Path::new(&dest).is_dir());
    assert_eq!(std::fs::read_dir(&dest).unwrap().count(), 0);
}

#[test]
fn failed_clone_cleans_up() {
    let t = Tmp::new();
    let dest = t.path("x/dest");
    let r = clone_with(&format!("file://{}", t.path("nope")), Path::new(&dest), &[], &|_, _| {}, &|| false);
    assert!(r.unwrap_err().starts_with("CLONE_FAILED:"));
    assert!(!Path::new(&dest).exists());
}

#[test]
fn parse_progress_lines() {
    assert_eq!(parse_progress("Receiving objects:  45% (9/20)"), Some((Phase::Receiving, 45)));
    assert_eq!(parse_progress("Resolving deltas: 100% (3/3), done."), Some((Phase::Resolving, 100)));
    assert_eq!(parse_progress("remote: Counting objects"), None);
}

#[test]
fn failed_strips_credentials() {
    let e = classify_error("fatal: unable to access 'https://u:tok@github.com/o/r/': The requested URL returned error: 500\n");
    assert!(e.starts_with("CLONE_FAILED:"));
    assert!(!e.contains("tok"));
    assert_eq!(classify_error("fatal: Authentication failed for x"), "CLONE_AUTH");
    assert_eq!(classify_error("fatal: Could not resolve host: github.com"), "CLONE_NET");
}

#[test]
fn https_only() {
    assert!(check_https("http://github.com/o/r").is_err());
    assert!(check_https("file:///x").is_err());
    assert!(check_https("https://github.com/o/r").is_ok());
    assert!(check_https("http://localhost:8929/acme/platform/web.git").is_ok());
    assert!(check_https("http://127.0.0.1:8929/a/b.git").is_ok());
    assert!(check_https("http://localhost.evil.com/a/b.git").is_err());
    assert!(check_https("http://user@localhost.evil.com/a/b.git").is_err());
}

#[test]
fn unreachable_connected_gitlab_says_vpn() {
    let hosts = [crate::gitlab::GlHost { base: "https://gitlab.acme.com".into(), names: vec!["gitlab.acme.com".into()] }];
    assert_eq!(with_gitlab_hint("https://gitlab.acme.com/a/b.git", &hosts, "CLONE_NET".into()), CLONE_UNREACHABLE_GITLAB);
    assert_eq!(with_gitlab_hint("https://gitlab.acme.com/a/b.git", &hosts, "CLONE_AUTH".into()), "CLONE_AUTH");
    assert_eq!(with_gitlab_hint("https://github.com/a/b.git", &hosts, "CLONE_NET".into()), "CLONE_NET");
    assert_eq!(with_gitlab_hint("https://gitlab.com/a/b.git", &hosts, "CLONE_NET".into()), "CLONE_NET");
}

#[test]
fn cleanup_removes_created_parents_but_keeps_preexisting_ones() {
    let t = Tmp::new();
    let url = source_repo_url(&t);
    let dest = t.path("root/owner/dest");
    let r = clone_with(&url, Path::new(&dest), &[], &|_, _| {}, &|| true);
    assert_eq!(r, Err("CANCELLED".into()));
    assert!(!Path::new(&t.path("root")).exists());
    std::fs::create_dir_all(t.path("keep")).unwrap();
    let dest = t.path("keep/owner/dest");
    let r = clone_with(&format!("file://{}", t.path("nope")), Path::new(&dest), &[], &|_, _| {}, &|| false);
    assert!(r.unwrap_err().starts_with("CLONE_FAILED:"));
    assert!(Path::new(&t.path("keep")).is_dir());
    assert!(!Path::new(&t.path("keep/owner")).exists());
}

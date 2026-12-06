use super::*;
use crate::commands::tests::{init_repo, sh, Tmp};
use crate::github_http::Res;
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;

const ID: &[(&str, &str)] = &[
    ("GIT_AUTHOR_NAME", "測試"),
    ("GIT_AUTHOR_EMAIL", "test@example.com"),
    ("GIT_COMMITTER_NAME", "測試"),
    ("GIT_COMMITTER_EMAIL", "test@example.com"),
];

fn opts(path: &str) -> InitOpts {
    InitOpts {
        path: path.into(),
        name: "my-notes".into(),
        branch: "main".into(),
        gitignore: None,
        readme: true,
        commit_existing: false,
    }
}

fn exists(p: &str) -> bool {
    Path::new(p).exists()
}

#[test]
fn dir_info_missing_empty_files_repo() {
    let t = Tmp::new();
    assert_eq!(dir_info(Path::new(&t.path("nope"))), DirInfo { exists: false, is_repo: false, files: 0 });
    std::fs::create_dir_all(t.path("empty")).unwrap();
    assert_eq!(dir_info(Path::new(&t.path("empty"))), DirInfo { exists: true, is_repo: false, files: 0 });
    std::fs::create_dir_all(t.path("full/sub")).unwrap();
    std::fs::write(t.path("full/a.txt"), "a").unwrap();
    std::fs::write(t.path("full/sub/b.txt"), "b").unwrap();
    assert_eq!(dir_info(Path::new(&t.path("full"))), DirInfo { exists: true, is_repo: false, files: 2 });
    let r = init_repo(&t.path("repo"));
    assert!(dir_info(Path::new(&r)).is_repo);
}

#[test]
fn init_new_folder_with_readme_and_ignore() {
    let t = Tmp::new();
    let p = t.path("a/b/my-notes");
    let mut o = opts(&p);
    o.gitignore = Some("Node".into());
    let r = init_with(&o, ID).unwrap();
    assert!(r.committed);
    assert_eq!(std::fs::read_to_string(format!("{p}/README.md")).unwrap(), "# my-notes\n");
    assert!(std::fs::read_to_string(format!("{p}/.gitignore")).unwrap().contains("node_modules/"));
    assert_eq!(sh(&p, &["symbolic-ref", "--short", "HEAD"]).trim(), "main");
    assert_eq!(sh(&p, &["log", "--format=%s"]).trim(), first_commit());
    assert_eq!(sh(&p, &["ls-files"]).lines().count(), 2);
}

#[test]
fn init_custom_branch_without_files_has_no_commit() {
    let t = Tmp::new();
    let p = t.path("empty-one");
    let mut o = opts(&p);
    o.readme = false;
    o.branch = "trunk".into();
    let r = init_with(&o, &[]).unwrap();
    assert!(!r.committed);
    assert_eq!(sh(&p, &["symbolic-ref", "--short", "HEAD"]).trim(), "trunk");
    assert!(git(&p, &["rev-parse", "HEAD"]).is_err());
}

#[test]
fn init_existing_folder_commits_existing_files() {
    let t = Tmp::new();
    let p = t.path("photo");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(format!("{p}/a.js"), "x").unwrap();
    std::fs::create_dir_all(format!("{p}/node_modules")).unwrap();
    std::fs::write(format!("{p}/node_modules/dep.js"), "y").unwrap();
    let mut o = opts(&p);
    o.readme = false;
    o.gitignore = Some("Node".into());
    o.commit_existing = true;
    assert!(init_with(&o, ID).unwrap().committed);
    let files = sh(&p, &["ls-files"]);
    assert!(files.contains("a.js") && files.contains(".gitignore"));
    assert!(!files.contains("node_modules"));
}

#[test]
fn init_existing_folder_without_commit_leaves_changes_and_adds_no_readme() {
    let t = Tmp::new();
    let p = t.path("photo");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(format!("{p}/a.js"), "x").unwrap();
    let mut o = opts(&p);
    o.gitignore = Some("Node".into());
    o.commit_existing = false;
    let r = init_with(&o, ID).unwrap();
    assert!(!r.committed);
    assert!(!exists(&format!("{p}/README.md")));
    assert!(exists(&format!("{p}/.gitignore")));
    assert!(sh(&p, &["status", "--porcelain"]).contains("a.js"));
}

#[test]
fn existing_gitignore_and_readme_are_kept() {
    let t = Tmp::new();
    let p = t.path("keep");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(format!("{p}/.gitignore"), "mine\n").unwrap();
    let mut o = opts(&p);
    o.gitignore = Some("Python".into());
    o.commit_existing = true;
    init_with(&o, ID).unwrap();
    assert_eq!(std::fs::read_to_string(format!("{p}/.gitignore")).unwrap(), "mine\n");
}

#[test]
fn refuses_existing_repo() {
    let t = Tmp::new();
    let p = init_repo(&t.path("r"));
    assert_eq!(init_with(&opts(&p), ID).unwrap_err(), "NEW_REPO_IS_REPO");
}

#[test]
fn refuses_bad_branch_and_unknown_template() {
    let t = Tmp::new();
    let p = t.path("x");
    let mut o = opts(&p);
    o.branch = "bad..name".into();
    assert_eq!(init_with(&o, ID).unwrap_err(), "NEW_REPO_BAD_BRANCH");
    let mut o = opts(&p);
    o.gitignore = Some("Cobol".into());
    assert_eq!(init_with(&o, ID).unwrap_err(), "NEW_REPO_BAD_TEMPLATE");
    assert!(!exists(&p));
}

#[test]
fn no_identity_fails_before_touching_disk() {
    let t = Tmp::new();
    let p = t.path("who/am/i");
    let r = init_with(&opts(&p), &[("GIT_AUTHOR_NAME", ""), ("GIT_AUTHOR_EMAIL", ""), ("EMAIL", ""), ("GIT_COMMITTER_EMAIL", "")]);
    assert_eq!(r.unwrap_err(), "NEW_REPO_NO_IDENTITY");
    assert!(!exists(&t.path("who")));
}

fn id_with_failing_commit(t: &Tmp) -> Vec<(&'static str, String)> {
    let mut env: Vec<(&str, String)> = ID.iter().map(|(k, v)| (*k, v.to_string())).collect();
    env.push(("GIT_INDEX_FILE", t.path("no/such/dir/index")));
    env
}

#[test]
fn failed_init_in_new_folder_removes_the_folders_it_created() {
    let t = Tmp::new();
    std::fs::create_dir_all(t.path("keep")).unwrap();
    let p = t.path("keep/a/b/my-notes");
    let env = id_with_failing_commit(&t);
    let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
    assert!(init_with(&opts(&p), &env).unwrap_err().starts_with("NEW_REPO_FAILED:"));
    assert!(exists(&t.path("keep")));
    assert!(!exists(&t.path("keep/a")));
}

#[test]
fn failed_init_in_existing_folder_removes_only_dot_git_and_files_it_wrote() {
    let t = Tmp::new();
    let p = t.path("photo");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(format!("{p}/a.js"), "x").unwrap();
    std::fs::write(format!("{p}/README.md"), "mine\n").unwrap();
    let mut o = opts(&p);
    o.gitignore = Some("Node".into());
    o.commit_existing = true;
    let env = id_with_failing_commit(&t);
    let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
    assert!(init_with(&o, &env).unwrap_err().starts_with("NEW_REPO_FAILED:"));
    assert!(!exists(&format!("{p}/.git")));
    assert!(!exists(&format!("{p}/.gitignore")));
    assert_eq!(std::fs::read_to_string(format!("{p}/a.js")).unwrap(), "x");
    assert_eq!(std::fs::read_to_string(format!("{p}/README.md")).unwrap(), "mine\n");
}

#[test]
fn templates_are_listed() {
    let names: Vec<&str> = TEMPLATES.iter().map(|(n, _)| *n).collect();
    assert!(names.contains(&"Node") && names.contains(&"Python") && names.contains(&"Rust"));
}

#[test]
fn publish_adds_origin_and_pushes_and_can_publish_again() {
    let t = Tmp::new();
    let bare = t.path("remote.git");
    std::fs::create_dir_all(&bare).unwrap();
    sh(&bare, &["init", "-q", "--bare"]);
    let p = t.path("local");
    init_with(&opts(&p), ID).unwrap();
    let url = format!("file://{bare}");
    publish(&p, &url, "main").unwrap();
    assert_eq!(sh(&p, &["remote", "get-url", "origin"]).trim(), url);
    assert_eq!(sh(&p, &["rev-parse", "--abbrev-ref", "main@{u}"]).trim(), "origin/main");
    assert_eq!(sh(&bare, &["log", "--format=%s", "main"]).trim(), first_commit());
    publish(&p, &url, "main").unwrap();
}

#[test]
fn publish_without_commit_only_sets_origin() {
    let t = Tmp::new();
    let p = t.path("local");
    let mut o = opts(&p);
    o.readme = false;
    init_with(&o, &[]).unwrap();
    publish(&p, "https://github.com/me/x.git", "main").unwrap();
    assert_eq!(sh(&p, &["remote", "get-url", "origin"]).trim(), "https://github.com/me/x.git");
}

#[test]
fn publish_failure_keeps_origin() {
    let t = Tmp::new();
    let p = t.path("local");
    init_with(&opts(&p), ID).unwrap();
    let url = format!("file://{}", t.path("missing.git"));
    assert!(publish(&p, &url, "main").is_err());
    assert_eq!(sh(&p, &["remote", "get-url", "origin"]).trim(), url);
}

struct Fake {
    res: Mutex<Vec<(&'static str, u16, &'static str)>>,
    calls: Mutex<Vec<(String, String, Option<Value>)>>,
}

impl Fake {
    fn new(res: Vec<(&'static str, u16, &'static str)>) -> Self {
        Self { res: Mutex::new(res), calls: Mutex::new(vec![]) }
    }
    fn reply(&self, method: &str, url: &str, body: Option<&Value>) -> Result<Res, String> {
        self.calls.lock().unwrap().push((method.into(), url.into(), body.cloned()));
        let res = self.res.lock().unwrap();
        let (_, status, body) = res.iter().find(|(k, _, _)| url.contains(k)).expect("no rule");
        Ok(Res { status: *status, body: (*body).into(), next: None })
    }
}

impl GhHttp for Fake {
    fn get(&self, url: &str, _: &str) -> Result<Res, String> {
        self.reply("GET", url, None)
    }
    fn post_form(&self, _: &str, _: &[(&str, &str)]) -> Result<Res, String> {
        Err("GH_NET".into())
    }
    fn send(&self, method: &str, url: &str, _: &str, body: Option<&Value>) -> Result<Res, String> {
        self.reply(method, url, body)
    }
}

#[test]
fn owners_lists_me_then_orgs() {
    let f = Fake::new(vec![("/user/orgs", 200, r#"[{"login":"kumiko-lab"},{"login":"acme"}]"#)]);
    assert_eq!(owners(&f, "t", "Zuexx"), vec!["Zuexx", "kumiko-lab", "acme"]);
    let f = Fake::new(vec![("/user/orgs", 403, "{}")]);
    assert_eq!(owners(&f, "t", "Zuexx"), vec!["Zuexx"]);
}

#[test]
fn name_free_by_status() {
    assert!(name_free(&Fake::new(vec![("/repos/me/x", 404, "{}")]), "t", "me", "x").unwrap());
    assert!(!name_free(&Fake::new(vec![("/repos/me/x", 200, "{}")]), "t", "me", "x").unwrap());
    assert_eq!(name_free(&Fake::new(vec![("/repos/me/x", 401, "{}")]), "t", "me", "x").unwrap_err(), "GH_AUTH_EXPIRED");
}

#[test]
fn create_for_user_and_org() {
    let f = Fake::new(vec![("/user/repos", 201, r#"{"clone_url":"https://github.com/me/x.git"}"#)]);
    let url = create(&f, "t", "me", "me", "x", true, "說明").unwrap();
    assert_eq!(url, "https://github.com/me/x.git");
    let calls = f.calls.lock().unwrap();
    let body = calls[0].2.as_ref().unwrap();
    assert_eq!((calls[0].0.as_str(), body["name"].as_str(), body["private"].as_bool()), ("POST", Some("x"), Some(true)));
    assert_eq!(body["description"], "說明");

    let f = Fake::new(vec![("/orgs/acme/repos", 201, r#"{"clone_url":"https://github.com/acme/x.git"}"#)]);
    assert_eq!(create(&f, "t", "me", "acme", "x", false, "").unwrap(), "https://github.com/acme/x.git");
    assert!(f.calls.lock().unwrap()[0].2.as_ref().unwrap().get("description").is_none());
}

#[test]
fn create_name_taken() {
    let f = Fake::new(vec![(
        "/user/repos",
        422,
        r#"{"message":"Repository creation failed.","errors":[{"resource":"Repository","code":"custom","field":"name","message":"name already exists on this account"}]}"#,
    )]);
    assert_eq!(create(&f, "t", "me", "me", "x", true, "").unwrap_err(), "NEW_REPO_TAKEN");
}

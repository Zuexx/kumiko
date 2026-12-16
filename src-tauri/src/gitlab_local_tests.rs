use crate::accounts::{gitlab_account, gitlab_connect_with, gitlab_hosts};
use crate::accounts_tests::{tmp, MemSecrets};
use crate::commands::tests::Tmp;
use crate::git_auth::{env_for, Cred, CredSource};
use crate::gitlab_http::{Reqwest, GL_AUTH, GL_UNREACHABLE};
use crate::pr::{forge, Forge};
use std::path::{Path, PathBuf};

const HOST: &str = "http://localhost:8929";

fn token(who: &str) -> String {
    let home = std::env::var("HOME").unwrap();
    let text = std::fs::read_to_string(PathBuf::from(home).join(".kumiko-gitlab/tokens.json")).expect("先跑 tests/fixtures/gitlab/up.sh");
    let v: serde_json::Value = serde_json::from_str(&text).unwrap();
    v[who].as_str().unwrap().to_string()
}

struct Accounts<'a> {
    dir: &'a Path,
    s: &'a MemSecrets,
}

impl CredSource for Accounts<'_> {
    fn github(&self) -> Option<Result<Cred, String>> {
        None
    }
    fn ado(&self, _org: &str) -> Option<Cred> {
        None
    }
    fn gitlab_hosts(&self) -> Vec<crate::gitlab::GlHost> {
        gitlab_hosts(self.dir)
    }
    fn gitlab(&self, host: &str) -> Option<Cred> {
        gitlab_account(self.dir, self.s, host).ok().map(|(a, token)| Cred { user: a.username, token })
    }
}

#[test]
#[ignore = "要本機 GitLab：tests/fixtures/gitlab/up.sh"]
fn local_gitlab_connect_list_clone_fetch_and_ssh_alias() {
    let alice = token("alice");
    let dir = tmp("gl-local");
    let s = MemSecrets::default();

    let bad = gitlab_connect_with(&dir, &s, &Reqwest::new("glpat-wrong".into()), HOST, "glpat-wrong", &[], false);
    assert_eq!(bad.unwrap_err(), GL_AUTH);
    let down = gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), "http://127.0.0.1:1", &alice, &[], false);
    assert_eq!(down.unwrap_err(), GL_UNREACHABLE);

    let a = gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), "http://localhost:8929/", &alice, &["gitlab-work".into()], false).unwrap();
    assert_eq!((a.org.as_str(), a.username.as_str()), (HOST, "alice"));
    assert!(a.expires.is_some(), "到期日要從 API 讀到");

    let mk = |h: &str| -> Result<Box<dyn crate::gitlab_http::GlHttp>, String> { Ok(Box::new(Reqwest::new(gitlab_account(&dir, &s, h)?.1))) };
    let (repos, errors) = crate::remote_repos::list_gitlab_hosts(&[HOST.into()], &mk);
    assert!(errors.is_empty(), "{errors:?}");
    let web = repos.iter().find(|r| r.key == "gitlab/localhost:8929/acme/platform/web").expect("要列出 acme/platform/web");
    assert_eq!(web.clone_url, "http://localhost:8929/acme/platform/web.git");

    let t = Tmp::new();
    let dest = t.path("web");
    let src = Accounts { dir: &dir, s: &s };
    let env = env_for(std::slice::from_ref(&web.clone_url), &src);
    assert!(!env.is_empty(), "GitLab 的 http 遠端要帶帳號");
    crate::clone::check_https(&web.clone_url).unwrap();
    crate::clone::clone_with(&web.clone_url, Path::new(&dest), &env, &|_, _| {}, &|| false).expect("用 alice 的權杖 clone");
    assert!(Path::new(&dest).join("README.md").exists());

    let without = crate::clone::clone_with(&web.clone_url, Path::new(&t.path("anon")), &[], &|_, _| {}, &|| false);
    assert!(without.is_err(), "沒帶權杖不能 clone 私有專案");

    let out = crate::git::run_env_with(Some(&src), &dest, &["fetch", "origin"], None, &[]).unwrap();
    assert_eq!(out.code, 0, "{}", out.stderr);

    let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("http 遠端應該認得是 GitLab") };
    assert_eq!((id.host.as_str(), id.path.as_str()), (HOST, "acme/platform/web"));
    for url in ["ssh://git@localhost:2224/acme/platform/web.git", "gitlab-work:acme/platform/web.git"] {
        crate::commands::tests::sh(&dest, &["remote", "set-url", "origin", url]);
        let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("{url} 應該認得是 GitLab") };
        assert_eq!((id.host.as_str(), id.path.as_str()), (HOST, "acme/platform/web"), "{url}");
    }
    let env = env_for(&["ssh://git@localhost:2224/acme/platform/web.git".into()], &src);
    assert!(env.is_empty(), "SSH 不帶權杖");
}

#[test]
#[ignore = "要本機 GitLab：tests/fixtures/gitlab/up.sh、capture.sh"]
fn local_gitlab_mr_list_detail_and_local_diff() {
    use crate::gitlab_pr::{detail_with, files_with, forge_with, list_with};
    let alice = token("alice");
    let dir = tmp("gl-local-mr");
    let s = MemSecrets::default();
    gitlab_connect_with(&dir, &s, &Reqwest::new(alice.clone()), HOST, &alice, &[], false).unwrap();

    let t = Tmp::new();
    let dest = t.path("web");
    let with_token = format!("http://alice:{alice}@localhost:8929/acme/platform/web.git");
    crate::clone::clone_with(&with_token, Path::new(&dest), &[], &|_, _| {}, &|| false).unwrap();
    let Forge::Gitlab(id) = forge(&dir, &dest) else { panic!("要認得是 GitLab") };

    let mk = |tok: String| -> Box<dyn crate::gitlab_http::GlHttp> { Box::new(Reqwest::new(tok)) };
    let crate::pr::ForgeResult::Gitlab { repo } = forge_with(&dir, &s, &mk, &id).unwrap() else { panic!("要連得上") };
    assert_eq!((repo.viewer.as_str(), repo.default_branch.as_str()), ("alice", "main"));
    assert_eq!(repo.merge_ways, [crate::github::MergeWay::Merge, crate::github::MergeWay::Squash]);

    let http = Reqwest::new(alice.clone());
    let list = list_with(&http, &id, "alice").unwrap();
    let mut nums: Vec<u64> = list.iter().map(|p| p.number).collect();
    nums.sort();
    assert_eq!(nums, [1, 2, 3]);
    let mr = |n: u64| list.iter().find(|p| p.number == n).unwrap();
    assert_eq!(mr(1).checks, [crate::github::CheckState::Bad], "!1 的 pipeline 失敗");
    assert_eq!(mr(1).gitlab.as_ref().unwrap().approved_by.len(), 1, "bob 核准了 !1");
    assert!(mr(2).is_draft);
    assert!(mr(3).gitlab.as_ref().unwrap().has_conflicts);

    let detail = detail_with(&http, &id, 1).unwrap();
    assert_eq!(detail.checks.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["test", "lint"]);
    assert!(detail.threads.iter().any(|t| t.path.as_deref() == Some("hello.txt") && t.start == Some(1) && t.end == Some(2)));

    let files = files_with(&http, &dest, "origin", &id, 1).unwrap();
    assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["app.txt", "hello.txt"]);
    crate::commands::tests::sh(&dest, &["update-ref", "-d", "refs/remotes/origin/feature/greet"]);
    crate::commands::tests::sh(&dest, &["reflog", "expire", "--expire=now", "--all"]);
    crate::commands::tests::sh(&dest, &["gc", "-q", "--prune=now"]);
    let again = files_with(&http, &dest, "origin", &id, 1).unwrap();
    assert_eq!(again.len(), 2, "來源提交不在本機時擷取 refs/merge-requests/1/head");
    assert_eq!(crate::commands::tests::sh(&dest, &["rev-parse", "refs/kumiko/mr/1"]).trim(), mr(1).gitlab.as_ref().unwrap().head_sha);

    if let Ok(out) = std::env::var("KUMIKO_GITLAB_LOCAL_OUT") {
        let out = PathBuf::from(out);
        std::fs::create_dir_all(&out).unwrap();
        let save = |name: &str, v: serde_json::Value| std::fs::write(out.join(name), v.to_string()).unwrap();
        save("forge.json", serde_json::json!({ "kind": "gitlab", "repo": repo }));
        save("list.json", serde_json::to_value(&list).unwrap());
        for n in [1, 2, 3] {
            save(&format!("detail-{n}.json"), serde_json::to_value(detail_with(&http, &id, n).unwrap()).unwrap());
            save(&format!("files-{n}.json"), serde_json::to_value(files_with(&http, &dest, "origin", &id, n).unwrap()).unwrap());
        }
    }
}

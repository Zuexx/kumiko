use crate::ado_http::Http;
use crate::accounts_tests::{tmp, FakeHttp, MemSecrets};
use crate::gh_accounts_tests::FakeCli;
use crate::github_http::{GhHttp, Res};
use crate::remote_repos::*;
use serde_json::Value;
use std::path::Path;

const P1: &str = include_str!("../tests/fixtures/gh_repos_p1.json");
const P2: &str = include_str!("../tests/fixtures/gh_repos_p2.json");
const ADO: &str = include_str!("../tests/fixtures/ado_repos.json");

struct FakeGh(Vec<(String, Res)>);

impl GhHttp for FakeGh {
    fn get(&self, url: &str, _token: &str) -> Result<Res, String> {
        self.0.iter().find(|(k, _)| url.contains(k.as_str())).map(|(_, r)| r.clone()).ok_or_else(|| "GH_NET".into())
    }
    fn post_form(&self, _url: &str, _form: &[(&str, &str)]) -> Result<Res, String> {
        Err("GH_NET".into())
    }
}

fn res(body: &str, next: Option<&str>) -> Res {
    Res { status: 200, body: body.into(), next: next.map(String::from) }
}

#[test]
fn service_and_group_serialize_to_the_strings_the_frontend_matches() {
    let j = |v: serde_json::Value| v.to_string();
    assert_eq!(j(serde_json::json!([RemoteService::Github, RemoteService::Ado])), r#"["github","ado"]"#);
    assert_eq!(j(serde_json::json!([RepoGroup::Mine, RepoGroup::Org, RepoGroup::Collab, RepoGroup::Ado])), r#"["mine","org","collab","ado"]"#);
    assert_eq!(serde_json::from_str::<RemoteService>(r#""github""#).unwrap(), RemoteService::Github);
}

#[test]
fn remote_key_forms() {
    for u in [
        "https://github.com/Zuexx/Kumiko.git",
        "git@github.com:zuexx/kumiko",
        "ssh://git@github.com/zuexx/kumiko/",
        "https://user:pw@github.com/zuexx/kumiko",
    ] {
        assert_eq!(remote_key(u, &[]).as_deref(), Some("github.com/zuexx/kumiko"), "{u}");
    }
    for u in [
        "https://zuexxstudio@dev.azure.com/zuexxstudio/kumiko/_git/kumiko",
        "https://zuexxstudio.visualstudio.com/kumiko/_git/kumiko",
        "git@ssh.dev.azure.com:v3/zuexxstudio/kumiko/kumiko",
    ] {
        assert_eq!(remote_key(u, &[]).as_deref(), Some("ado/zuexxstudio/kumiko/kumiko"), "{u}");
    }
    assert_eq!(remote_key("https://gitlab.com/a/b", &[]).as_deref(), Some("gitlab/gitlab.com/a/b"));
    assert_eq!(remote_key("https://git.example.com/a/b", &[]), None);
}

#[test]
fn gh_repos_paging_and_groups() {
    let http = FakeGh(vec![
        ("page=2".into(), res(P2, None)),
        ("affiliation=owner,collaborator,organization_member".into(), res(P1, Some("https://api.github.com/user/repos?page=2"))),
    ]);
    let repos = list_github(&http, "tk", "zuexx").unwrap();
    assert_eq!(repos.len(), 3);
    let g = |n: &str| repos.iter().find(|r| r.name == n).unwrap();
    assert_eq!(g("kumiko").group, RepoGroup::Mine);
    assert_eq!(g("kumiko").key, "github.com/zuexx/kumiko");
    assert!(g("kumiko").private);
    assert_eq!(g("kumiko").language.as_deref(), Some("TypeScript"));
    assert_eq!(g("kumiko-site").group, RepoGroup::Org);
    assert_eq!(g("shared-lib").group, RepoGroup::Collab);
    assert_eq!(g("shared-lib").service, RemoteService::Github);
    assert_eq!(g("shared-lib").clone_url, "https://github.com/someone/shared-lib.git");
    assert!(g("shared-lib").local_path.is_none());
}

#[test]
fn gh_list_propagates_401() {
    let http = FakeGh(vec![("user/repos".into(), Res { status: 401, body: "{}".into(), next: None })]);
    assert_eq!(list_github(&http, "tk", "zuexx").unwrap_err(), "GH_AUTH_EXPIRED");
}

#[test]
fn ado_repos_skip_disabled() {
    let v: Value = serde_json::from_str(ADO).unwrap();
    let repos = parse_ado_repos(&v, "zuexxstudio");
    assert_eq!(repos.len(), 1);
    let r = &repos[0];
    assert_eq!((r.service, r.group), (RemoteService::Ado, RepoGroup::Ado));
    assert_eq!(r.owner, "zuexxstudio");
    assert_eq!(r.project.as_deref(), Some("kumiko"));
    assert_eq!(r.key, "ado/zuexxstudio/kumiko/kumiko");
    assert_eq!(r.clone_url, "https://zuexxstudio@dev.azure.com/zuexxstudio/kumiko/_git/kumiko");
    assert!(r.pushed_at.is_none());
}

#[test]
fn ado_orgs_fail_independently() {
    let mk = |_org: &str| -> Result<Box<dyn Http>, String> {
        Ok(Box::new(FakeHttp::new(&[("zuexxstudio/_apis/git/repositories", 200, ADO), ("bad/_apis/git/repositories", 401, "")])))
    };
    let (repos, errors) = list_ado_orgs(&["bad".into(), "zuexxstudio".into()], &mk);
    assert_eq!(repos.len(), 1);
    assert_eq!(errors.len(), 1);
    assert_eq!((errors[0].org.as_str(), errors[0].code.as_str()), ("bad", "ADO_AUTH"));
}

fn repo_with(path: &Path, remotes: &[(&str, &str)]) {
    std::fs::create_dir_all(path).unwrap();
    let r = git2::Repository::init(path).unwrap();
    for (n, u) in remotes {
        r.remote(n, u).unwrap();
    }
}

#[test]
fn find_local_scans() {
    let base = tmp("remote-local");
    let root = base.join("root");
    repo_with(&root.join("zuexx/kumiko"), &[("origin", "git@github.com:zuexx/kumiko.git")]);
    repo_with(&root.join("one"), &[("origin", "https://GitHub.com/Someone/One.git")]);
    repo_with(&root.join("a/b/c/d"), &[("origin", "https://github.com/deep/four")]);
    repo_with(&root.join(".hidden/x"), &[("origin", "https://github.com/hid/den")]);
    repo_with(&root.join("node_modules/y"), &[("origin", "https://github.com/nm/y")]);
    let other = base.join("elsewhere/mine");
    repo_with(&other, &[("origin", "https://github.com/me/fork"), ("upstream", "https://github.com/up/stream.git")]);

    let m = find_local(&[other.to_string_lossy().into()], &root, &[]);
    let canon = |s: &String| std::fs::canonicalize(s).unwrap();
    assert_eq!(canon(&m["github.com/zuexx/kumiko"]), std::fs::canonicalize(root.join("zuexx/kumiko")).unwrap());
    assert!(m.contains_key("github.com/someone/one"));
    assert_eq!(canon(&m["github.com/up/stream"]), std::fs::canonicalize(&other).unwrap());
    assert!(m.contains_key("github.com/me/fork"));
    for k in ["github.com/deep/four", "github.com/hid/den", "github.com/nm/y"] {
        assert!(!m.contains_key(k), "{k}");
    }
}

#[test]
fn find_local_missing_root_is_empty() {
    assert!(find_local(&[], Path::new("/nonexistent/kumiko-root"), &[]).is_empty());
}

fn store(dir: &Path, invalid: bool) {
    let json = format!(r#"{{"active":"zuexx","accounts":[{{"login":"zuexx","avatar":"","source":"gh","invalid":{invalid}}}]}}"#);
    std::fs::write(dir.join("github-accounts.json"), json).unwrap();
}

fn invalid(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join("github-accounts.json")).unwrap().contains("\"invalid\": true")
}

#[test]
fn github_glue_codes_where_token_unavailable_is_not_no_account_and_validity() {
    let s = MemSecrets::default();
    let ok = FakeGh(vec![("user/repos".into(), res(P2, None))]);
    let dir = tmp("remote-glue-none");
    assert_eq!(list_github_active(&dir, &s, &FakeCli::default(), &ok).unwrap_err(), "GH_NO_ACCOUNT");
    let dir = tmp("remote-glue");
    store(&dir, false);
    assert_eq!(list_github_active(&dir, &s, &FakeCli::default(), &ok).unwrap_err(), "GH_TOKEN_UNAVAILABLE:zuexx");
    let cli = FakeCli { tokens: vec![("zuexx".into(), "t".into())], ..Default::default() };
    let bad = FakeGh(vec![("user/repos".into(), Res { status: 401, body: "{}".into(), next: None })]);
    assert_eq!(list_github_active(&dir, &s, &cli, &bad).unwrap_err(), "GH_AUTH_EXPIRED");
    assert!(invalid(&dir));
    let (repos, login) = list_github_active(&dir, &s, &cli, &ok).unwrap();
    assert_eq!((repos.len(), login.as_str()), (1, "zuexx"));
    assert!(!invalid(&dir));
}

const GL_PROJECTS: &str = include_str!("../tests/fixtures/gitlab/projects.json");

#[test]
fn gitlab_projects_from_fixture_skip_pending_deletion() {
    let items: Vec<Value> = serde_json::from_str(GL_PROJECTS).unwrap();
    let repos = parse_gitlab_repos(&items, "http://localhost:8929");
    assert_eq!(repos.len(), 1);
    let r = &repos[0];
    assert_eq!((r.service, r.group), (RemoteService::Gitlab, RepoGroup::Gitlab));
    assert_eq!((r.owner.as_str(), r.project.as_deref(), r.name.as_str()), ("localhost:8929", Some("acme/platform"), "web"));
    assert_eq!(r.key, "gitlab/localhost:8929/acme/platform/web");
    assert_eq!(r.clone_url, "http://localhost:8929/acme/platform/web.git");
    assert!(r.private);
    let web = items.iter().find(|p| p["path_with_namespace"] == "acme/platform/web").unwrap();
    assert_eq!(r.pushed_at.as_deref(), web["last_activity_at"].as_str());
}

#[test]
fn gitlab_ssh_remote_with_alias_matches_the_listed_key() {
    let hosts = [crate::gitlab::GlHost { base: "http://localhost:8929".into(), names: vec!["localhost".into(), "gitlab-work".into()] }];
    for u in ["ssh://git@localhost:2224/acme/platform/web.git", "gitlab-work:acme/platform/web.git", "http://localhost:8929/acme/platform/web.git"] {
        assert_eq!(remote_key(u, &hosts).as_deref(), Some("gitlab/localhost:8929/acme/platform/web"), "{u}");
    }
}

#[test]
fn gitlab_each_host_lists_or_errors_on_its_own() {
    use crate::gitlab_http::tests::FakeGl;
    use crate::gitlab_http::GlHttp;
    let mk = |host: &str| -> Result<Box<dyn GlHttp>, String> {
        if host.contains("vpn") {
            return Ok(Box::new(FakeGl::new(&[])));
        }
        Ok(Box::new(FakeGl::paged(&[
            ("/projects?page=2", 200, r#"[{"path_with_namespace":"g/two","http_url_to_repo":"https://ok.example/g/two.git","visibility":"public"}]"#, None),
            ("/projects", 200, GL_PROJECTS, Some("https://ok.example/api/v4/projects?page=2")),
        ])))
    };
    let (repos, errors) = list_gitlab_hosts(&["https://vpn.example".into(), "https://ok.example".into()], &mk);
    assert_eq!(repos.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), vec!["web", "two"]);
    assert!(!repos[1].private);
    assert_eq!(errors, vec![OrgError { org: "vpn.example".into(), code: "GL_UNREACHABLE".into() }]);
}

use crate::commands::tests::{init_repo, sh, Tmp};
use crate::git;
use crate::git_auth::*;

struct FakeSource {
    none: bool,
}
impl CredSource for FakeSource {
    fn github(&self) -> Option<Result<Cred, String>> {
        (!self.none).then(|| Ok(Cred { user: "kumiko-user".into(), token: "tok-123".into() }))
    }
    fn ado(&self, org: &str) -> Option<Cred> {
        (!self.none).then(|| Cred { user: format!("ado-{org}"), token: format!("ado-tok-{org}") })
    }
}

fn fill(repo: &str, env: &[(String, String)], stdin: &str) -> String {
    let e: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let out = git::run_env(repo, &["credential", "fill"], Some(stdin.as_bytes()), &e).unwrap();
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn urls(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

#[test]
fn fills_from_kumiko() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    let env = env_for(&urls(&["https://github.com/o/r.git"]), &FakeSource { none: false });
    let out = fill(&repo, &env, "protocol=https\nhost=github.com\npath=o/r.git\n\n");
    assert!(out.contains("username=kumiko-user"), "{out}");
    assert!(out.contains("password=tok-123"), "{out}");
}

#[test]
fn ignores_user_helper() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    sh(&repo, &["config", "credential.helper", "!f() { echo username=old; echo password=wrong; }; f"]);
    let env = env_for(&urls(&["https://github.com/o/r.git"]), &FakeSource { none: false });
    let out = fill(&repo, &env, "protocol=https\nhost=github.com\npath=o/r.git\n\n");
    assert!(out.contains("password=tok-123"), "{out}");
    assert!(!out.contains("wrong"), "{out}");
}

#[test]
fn env_per_remote() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    let env = env_for(
        &urls(&[
            "https://github.com/a/b",
            "https://dev.azure.com/org1/p/_git/r",
            "https://org2@dev.azure.com/org2/p/_git/r",
            "git@github.com:a/b.git",
        ]),
        &FakeSource { none: false },
    );
    let users = env.iter().filter(|(k, _)| k.starts_with("KUMIKO_CRED_USER_")).count();
    assert_eq!(users, 3);
    let out = fill(&repo, &env, "protocol=https\nhost=dev.azure.com\npath=org2/p/_git/r\n\n");
    assert!(out.contains("password=ado-tok-org2"), "{out}");
    let out = fill(&repo, &env, "protocol=https\nhost=dev.azure.com\npath=org1/p/_git/r\n\n");
    assert!(out.contains("password=ado-tok-org1"), "{out}");
    let out = fill(&repo, &env, "protocol=https\nhost=github.com\npath=a/b\n\n");
    assert!(out.contains("password=tok-123"), "{out}");
}

#[test]
fn no_account_no_env() {
    let env = env_for(&urls(&["https://github.com/o/r", "https://dev.azure.com/o/p/_git/r"]), &FakeSource { none: true });
    assert!(env.is_empty());
}

#[test]
fn token_not_in_config_values() {
    let env = env_for(
        &urls(&["https://github.com/o/r", "https://dev.azure.com/org1/p/_git/r"]),
        &FakeSource { none: false },
    );
    assert!(!env.is_empty());
    for (k, v) in &env {
        if k.starts_with("GIT_CONFIG_") {
            assert!(!v.contains("tok-123") && !v.contains("ado-tok"), "{k}={v}");
        }
    }
}

#[test]
fn net_urls_only_for_network() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    sh(&repo, &["remote", "add", "origin", "https://github.com/o/r.git"]);
    sh(&repo, &["remote", "add", "upstream", "git@github.com:u/r.git"]);
    let mut got = net_urls(&repo, &["push"]).unwrap();
    got.sort();
    assert_eq!(got, vec!["git@github.com:u/r.git", "https://github.com/o/r.git"]);
    assert!(net_urls(&repo, &["status"]).is_none());
}

struct GithubAccountWithoutToken;
impl CredSource for GithubAccountWithoutToken {
    fn github(&self) -> Option<Result<Cred, String>> {
        Some(Err("GH_TOKEN_UNAVAILABLE:zuexx".into()))
    }
    fn ado(&self, _org: &str) -> Option<Cred> {
        None
    }
}

#[test]
fn account_without_token_fails_closed() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    sh(&repo, &["config", "credential.helper", "!f() { echo username=old; echo password=wrong; }; f"]);
    let env = env_for(&urls(&["https://github.com/o/r.git"]), &GithubAccountWithoutToken);
    assert!(!env.iter().any(|(k, _)| k.starts_with("KUMIKO_CRED_")), "{env:?}");
    let e: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let out = git::run_env(&repo, &["credential", "fill"], Some(b"protocol=https\nhost=github.com\npath=o/r.git\n\n"), &e).unwrap();
    assert_ne!(out.code, 0);
    assert!(!String::from_utf8_lossy(&out.stdout).contains("wrong"));
}

fn credential_fill_seen_by_pre_push_hook_when_pushing_via_run_env_with(src: &dyn CredSource) -> String {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    let bare = t.path("bare.git");
    sh(&repo, &["init", "-q", "--bare", &bare]);
    sh(&repo, &["remote", "add", "origin", "https://github.com/o/r.git"]);
    sh(&repo, &["remote", "set-url", "--push", "origin", &bare]);
    sh(&repo, &["config", "credential.helper", "!f() { echo username=old; echo password=wrong; }; f"]);
    let out_file = t.path("fill.txt");
    let hook = format!(
        "#!/bin/sh\nprintf 'protocol=https\\nhost=github.com\\npath=o/r.git\\n\\n' | git credential fill > '{out_file}' 2>&1\nexit 0\n"
    );
    let hook_path = std::path::Path::new(&repo).join(".git/hooks/pre-push");
    std::fs::write(&hook_path, hook).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook_path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let out = git::run_env_with(Some(src), &repo, &["push", "origin", "main"], None, &[]).unwrap();
    assert_eq!(out.code, 0, "{}", out.stderr);
    std::fs::read_to_string(&out_file).unwrap()
}

#[test]
fn run_env_with_fails_closed_without_token() {
    let out = credential_fill_seen_by_pre_push_hook_when_pushing_via_run_env_with(&GithubAccountWithoutToken);
    assert!(!out.contains("wrong"), "{out}");
    let out = credential_fill_seen_by_pre_push_hook_when_pushing_via_run_env_with(&FakeSource { none: false });
    assert!(out.contains("password=tok-123"), "{out}");
}

#[test]
fn github_url_forms() {
    for u in ["HTTPS://GitHub.com/o/r", "https://github.com:443/o/r.git", "https://u:p@github.com:443/o/r"] {
        let env = env_for(&urls(&[u]), &FakeSource { none: false });
        assert!(env.iter().any(|(k, _)| k == "KUMIKO_CRED_USER_0"), "{u}");
        assert!(is_https_github(u), "{u}");
    }
    for u in ["https://github.com:8443/o/r", "https://github.com.evil.io/o/r", "http://github.com/o/r"] {
        assert!(env_for(&urls(&[u]), &FakeSource { none: false }).is_empty(), "{u}");
        assert!(!is_https_github(u), "{u}");
    }
}

struct GitlabSource;
impl CredSource for GitlabSource {
    fn github(&self) -> Option<Result<Cred, String>> {
        None
    }
    fn ado(&self, _org: &str) -> Option<Cred> {
        None
    }
    fn gitlab_hosts(&self) -> Vec<crate::gitlab::GlHost> {
        vec![
            crate::gitlab::GlHost { base: "https://gitlab.acme.com".into(), names: vec!["gitlab.acme.com".into(), "gitlab-work".into()] },
            crate::gitlab::GlHost { base: "http://localhost:8929".into(), names: vec!["localhost".into()] },
        ]
    }
    fn gitlab(&self, host: &str) -> Option<Cred> {
        match host {
            "https://gitlab.acme.com" => Some(Cred { user: "alice".into(), token: "glpat-acme".into() }),
            "http://localhost:8929" => Some(Cred { user: "alice".into(), token: "glpat-local".into() }),
            _ => None,
        }
    }
}

#[test]
fn gitlab_https_remote_gets_that_host_account() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    let env = env_for(&urls(&["https://gitlab.acme.com/a/sub/p.git", "http://localhost:8929/acme/web.git"]), &GitlabSource);
    let out = fill(&repo, &env, "protocol=https\nhost=gitlab.acme.com\npath=a/sub/p.git\n\n");
    assert!(out.contains("username=alice") && out.contains("password=glpat-acme"), "{out}");
    let out = fill(&repo, &env, "protocol=https\nhost=gitlab.acme.com\npath=other/repo.git\n\n");
    assert!(out.contains("password=glpat-acme"), "useHttpPath 應該是關的：{out}");
    let out = fill(&repo, &env, "protocol=http\nhost=localhost:8929\npath=acme/web.git\n\n");
    assert!(out.contains("password=glpat-local"), "{out}");
    for (k, v) in &env {
        if k.starts_with("GIT_CONFIG_") {
            assert!(!v.contains("glpat"), "{k}={v}");
        }
    }
}

#[test]
fn gitlab_ssh_and_unconnected_hosts_get_nothing() {
    let env = env_for(
        &urls(&["git@gitlab.acme.com:a/p.git", "ssh://git@gitlab-work:2224/a/p", "https://gitlab.other.com/a/p.git", "https://gitlab.acme.com:8443/a/p.git", "https://gitlab.com/a/p.git"]),
        &GitlabSource,
    );
    assert!(env.is_empty(), "{env:?}");
}

#[test]
fn vpn_hint_only_for_connected_gitlab_when_unreachable() {
    let hosts = GitlabSource.gitlab_hosts();
    let refused = "fatal: unable to access 'https://gitlab.acme.com/a/p.git/': Failed to connect to gitlab.acme.com port 443: Connection refused";
    let dns = "ssh: Could not resolve hostname gitlab-work: nodename nor servname provided";
    assert_eq!(vpn_hint(&urls(&["https://gitlab.acme.com/a/p.git"]), &hosts, refused).as_deref(), Some("連不上 GitLab（gitlab.acme.com），VPN 有開嗎？"));
    assert!(vpn_hint(&urls(&["gitlab-work:a/p.git"]), &hosts, dns).is_some());
    assert_eq!(vpn_hint(&urls(&["https://gitlab.acme.com/a/p.git"]), &hosts, "fatal: Authentication failed"), None);
    assert_eq!(vpn_hint(&urls(&["https://github.com/o/r.git"]), &hosts, refused), None);
    assert_eq!(vpn_hint(&urls(&["https://gitlab.com/o/r.git"]), &hosts, refused), None);
}

struct SubpathSource;
impl CredSource for SubpathSource {
    fn github(&self) -> Option<Result<Cred, String>> {
        None
    }
    fn ado(&self, _org: &str) -> Option<Cred> {
        None
    }
    fn gitlab_hosts(&self) -> Vec<crate::gitlab::GlHost> {
        vec![crate::gitlab::GlHost { base: "https://devops.example.test/gitlab".into(), names: vec!["devops.example.test".into()] }]
    }
    fn gitlab(&self, host: &str) -> Option<Cred> {
        (host == "https://devops.example.test/gitlab").then(|| Cred { user: "alice".into(), token: "glpat-sub".into() })
    }
}

#[test]
fn gitlab_under_a_subpath_gets_its_account_only_for_remotes_under_it() {
    let t = Tmp::new();
    let repo = init_repo(&t.path("r"));
    let env = env_for(&urls(&["https://devops.example.test/gitlab/ra/radix.git"]), &SubpathSource);
    let out = fill(&repo, &env, "protocol=https\nhost=devops.example.test\npath=gitlab/ra/radix.git\n\n");
    assert!(out.contains("username=alice") && out.contains("password=glpat-sub"), "{out}");
    assert!(env_for(&urls(&["https://devops.example.test/plan/x.git"]), &SubpathSource).is_empty());
}

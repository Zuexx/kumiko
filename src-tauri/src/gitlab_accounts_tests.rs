use crate::accounts::*;
use crate::accounts_tests::{tmp, MemSecrets};
use crate::gitlab_http::tests::FakeGl;
use crate::gitlab_http::*;

const USER: &str = include_str!("../tests/fixtures/gitlab/user.json");
const PAT: &str = include_str!("../tests/fixtures/gitlab/token-self.json");
const READ_API_PAT: &str = r#"{"scopes":["read_api"],"expires_at":"2027-01-01"}"#;

fn ok_gl() -> FakeGl {
    FakeGl::new(&[("/api/v4/user", 200, USER), ("/api/v4/personal_access_tokens/self", 200, PAT)])
}

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

#[test]
fn host_must_be_https_except_localhost() {
    assert_eq!(normalize_gitlab_host("https://GitLab.Acme.com/").as_deref(), Some("https://gitlab.acme.com"));
    assert_eq!(normalize_gitlab_host(" https://gitlab.acme.com/some/path?x=1 ").as_deref(), Some("https://gitlab.acme.com"));
    assert_eq!(normalize_gitlab_host("https://gitlab.acme.com:8443").as_deref(), Some("https://gitlab.acme.com:8443"));
    assert_eq!(normalize_gitlab_host("https://gitlab.acme.com:443").as_deref(), Some("https://gitlab.acme.com"));
    assert_eq!(normalize_gitlab_host("http://localhost:8929/").as_deref(), Some("http://localhost:8929"));
    assert_eq!(normalize_gitlab_host("http://127.0.0.1:8929").as_deref(), Some("http://127.0.0.1:8929"));
    for bad in ["http://gitlab.acme.com", "gitlab.acme.com", "ftp://gitlab.acme.com", "https://", "https://a b", "https://h:x"] {
        assert_eq!(normalize_gitlab_host(bad), None, "{bad}");
    }
}

#[test]
fn connect_reads_user_and_token_expiry_and_stores_token_in_keyring_only() {
    let dir = tmp("gl-ok");
    let sec = MemSecrets::default();
    let http = ok_gl();
    let a = gitlab_connect_with(&dir, &sec, &http, "http://localhost:8929/", "glpat-secret", &s(&["gitlab-work"]), false).unwrap();
    assert_eq!((a.service, a.org.as_str(), a.username.as_str(), a.name.as_str()), (AccountService::Gitlab, "http://localhost:8929", "alice", "Alice Chen"));
    assert_eq!((a.id.as_str(), a.email.as_str(), a.expires.as_deref()), ("2", "alice@example.test", Some("2027-10-12")));
    assert_eq!(a.aliases, s(&["gitlab-work"]));
    assert_eq!(http.urls(), vec!["http://localhost:8929/api/v4/user", "http://localhost:8929/api/v4/personal_access_tokens/self"]);
    assert_eq!(sec.get("gitlab:http://localhost:8929").unwrap().as_deref(), Some("glpat-secret"));
    let file = std::fs::read_to_string(dir.join("accounts.json")).unwrap();
    assert!(!file.contains("glpat-secret"), "{file}");
    assert_eq!(list(&dir, &sec).unwrap().len(), 1);
}

#[test]
fn connect_without_api_scope_is_refused_and_nothing_is_saved() {
    let dir = tmp("gl-scope");
    let sec = MemSecrets::default();
    let http = FakeGl::new(&[("/api/v4/user", 200, USER), ("/personal_access_tokens/self", 200, READ_API_PAT)]);
    assert_eq!(gitlab_connect_with(&dir, &sec, &http, "https://gitlab.acme.com", "t", &[], false).unwrap_err(), GL_SCOPE);
    assert!(sec.map.lock().unwrap().is_empty());
    assert!(list(&dir, &sec).unwrap().is_empty());
}

#[test]
fn connect_errors_pass_through_as_codes() {
    for (http, want) in [
        (FakeGl::new(&[("/api/v4/user", 401, r#"{"message":"401 Unauthorized"}"#)]), GL_AUTH),
        (FakeGl::new(&[("/api/v4/user", 200, "<html>")]), GL_NOT_GITLAB),
        (FakeGl::new(&[("/api/v4/user", 200, "{}")]), GL_NOT_GITLAB),
        (FakeGl::new(&[]), GL_UNREACHABLE),
    ] {
        let dir = tmp("gl-err");
        assert_eq!(gitlab_connect_with(&dir, &MemSecrets::default(), &http, "https://gitlab.acme.com", "t", &[], false).unwrap_err(), want);
    }
}

#[test]
fn bad_host_is_refused_before_any_request() {
    let http = ok_gl();
    let e = gitlab_connect_with(&tmp("gl-bad"), &MemSecrets::default(), &http, "http://gitlab.acme.com", "t", &[], false).unwrap_err();
    assert!(e.contains("https://"), "{e}");
    assert!(http.urls().is_empty());
}

#[test]
fn one_account_per_host_and_replace_may_switch_user() {
    let dir = tmp("gl-one");
    let sec = MemSecrets::default();
    gitlab_connect_with(&dir, &sec, &ok_gl(), "https://gitlab.acme.com", "t1", &[], false).unwrap();
    let http = ok_gl();
    assert_eq!(gitlab_connect_with(&dir, &sec, &http, "https://GITLAB.acme.com/", "t2", &[], false).unwrap_err(), "GL_ALREADY");
    assert!(http.urls().is_empty());
    let bob = USER.replace("\"alice\"", "\"bob\"");
    let http = FakeGl::new(&[("/api/v4/user", 200, &bob), ("/personal_access_tokens/self", 200, PAT)]);
    let a = gitlab_connect_with(&dir, &sec, &http, "https://gitlab.acme.com", "t2", &[], true).unwrap();
    assert_eq!(a.username, "bob");
    let all = list(&dir, &sec).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].username, "bob");
    assert_eq!(sec.get("gitlab:https://gitlab.acme.com").unwrap().as_deref(), Some("t2"));
}

#[test]
fn several_hosts_can_be_connected() {
    let dir = tmp("gl-many");
    let sec = MemSecrets::default();
    gitlab_connect_with(&dir, &sec, &ok_gl(), "https://gitlab.acme.com", "a", &[], false).unwrap();
    gitlab_connect_with(&dir, &sec, &ok_gl(), "https://gitlab.com", "b", &[], false).unwrap();
    assert_eq!(gitlab_hosts(&dir).len(), 2);
    assert_eq!(gitlab_account(&dir, &sec, "https://gitlab.com").unwrap().1, "b");
}

#[test]
fn aliases_are_normalized_and_editable() {
    let dir = tmp("gl-alias");
    let sec = MemSecrets::default();
    gitlab_connect_with(&dir, &sec, &ok_gl(), "https://gitlab.acme.com", "t", &s(&[" Gitlab-Work ", "git@ssh.gitlab.acme.com", "gitlab.acme.com", "gitlab-work", ""]), false).unwrap();
    let hosts = gitlab_hosts(&dir);
    assert_eq!(hosts[0].base, "https://gitlab.acme.com");
    assert_eq!(hosts[0].names, s(&["gitlab.acme.com", "gitlab-work", "ssh.gitlab.acme.com"]));
    let a = gitlab_set_aliases_with(&dir, "https://gitlab.acme.com/", &s(&["other"])).unwrap();
    assert_eq!(a.aliases, s(&["other"]));
    assert_eq!(gitlab_hosts(&dir)[0].names, s(&["gitlab.acme.com", "other"]));
    assert!(gitlab_set_aliases_with(&dir, "https://gitlab.acme.com", &s(&["bad host"])).is_err());
    assert_eq!(gitlab_set_aliases_with(&dir, "https://nope.example", &[]).unwrap_err(), GL_NO_ACCOUNT);
}

#[test]
fn remove_deletes_only_that_gitlab_host_and_its_token() {
    let dir = tmp("gl-rm");
    let sec = MemSecrets::default();
    gitlab_connect_with(&dir, &sec, &ok_gl(), "https://gitlab.acme.com", "a", &[], false).unwrap();
    gitlab_connect_with(&dir, &sec, &ok_gl(), "https://gitlab.com", "b", &[], false).unwrap();
    remove_service(&dir, &sec, AccountService::Gitlab, "https://gitlab.acme.com/").unwrap();
    let all = list(&dir, &sec).unwrap();
    assert_eq!(all.iter().map(|a| a.org.as_str()).collect::<Vec<_>>(), vec!["https://gitlab.com"]);
    assert_eq!(sec.get("gitlab:https://gitlab.acme.com").unwrap(), None);
    assert_eq!(gitlab_account(&dir, &sec, "https://gitlab.acme.com").unwrap_err(), GL_NO_ACCOUNT);
}

#[test]
fn old_ado_only_file_still_reads_with_empty_gitlab_fields() {
    let dir = tmp("gl-old");
    std::fs::write(dir.join("accounts.json"), r#"[{"service":"ado","org":"contoso","id":"u","name":"n","email":"e","expires":null}]"#).unwrap();
    let all = list(&dir, &MemSecrets::default()).unwrap();
    assert_eq!((all[0].username.as_str(), all[0].aliases.len()), ("", 0));
    assert!(gitlab_hosts(&dir).is_empty());
}

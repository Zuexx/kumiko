use super::*;

fn acme() -> Vec<GlHost> {
    vec![
        GlHost { base: "https://gitlab.acme.com".into(), names: vec!["gitlab.acme.com".into(), "gitlab-work".into(), "ssh.gitlab.acme.com".into()] },
        GlHost { base: "http://localhost:8929".into(), names: vec!["localhost".into()] },
    ]
}

fn id(host: &str, path: &str) -> Option<GlId> {
    Some(GlId { host: host.into(), path: path.into() })
}

#[test]
fn https_with_and_without_dot_git_user_and_port() {
    let h = acme();
    let want = id("https://gitlab.acme.com", "group/sub/proj");
    for u in [
        "https://gitlab.acme.com/group/sub/proj.git",
        "https://gitlab.acme.com/group/sub/proj",
        "https://gitlab.acme.com/group/sub/proj/",
        "https://alice@gitlab.acme.com/group/sub/proj.git",
        "https://alice:tok@gitlab.acme.com/group/sub/proj.git",
        "https://gitlab.acme.com:8443/group/sub/proj.git",
        "HTTPS://GITLAB.ACME.COM/group/sub/proj.git",
    ] {
        assert_eq!(parse_gitlab_remote(u, &h), want, "{u}");
    }
}

#[test]
fn ssh_scp_and_ssh_scheme_with_port() {
    let h = acme();
    let want = id("https://gitlab.acme.com", "group/sub/proj");
    for u in [
        "git@gitlab.acme.com:group/sub/proj.git",
        "git@gitlab.acme.com:group/sub/proj",
        "ssh://git@gitlab.acme.com/group/sub/proj.git",
        "ssh://git@gitlab.acme.com:2222/group/sub/proj",
    ] {
        assert_eq!(parse_gitlab_remote(u, &h), want, "{u}");
    }
}

#[test]
fn other_host_names_count_as_that_gitlab() {
    let h = acme();
    assert_eq!(parse_gitlab_remote("gitlab-work:group/proj.git", &h), id("https://gitlab.acme.com", "group/proj"));
    assert_eq!(parse_gitlab_remote("ssh://git@ssh.gitlab.acme.com:2224/a/b", &h), id("https://gitlab.acme.com", "a/b"));
    assert_eq!(parse_gitlab_remote("ssh://git@localhost:2224/acme/platform/web.git", &h), id("http://localhost:8929", "acme/platform/web"));
}

#[test]
fn deep_subgroups_keep_full_path() {
    assert_eq!(parse_gitlab_remote("https://gitlab.com/a/b/c/d/e.git", &[]), id(GITLAB_COM, "a/b/c/d/e"));
}

#[test]
fn gitlab_com_counts_without_account() {
    assert_eq!(parse_gitlab_remote("git@gitlab.com:me/proj.git", &[]), id(GITLAB_COM, "me/proj"));
}

#[test]
fn host_not_connected_is_not_gitlab() {
    assert_eq!(parse_gitlab_remote("https://git.other.com/a/b.git", &acme()), None);
    assert_eq!(parse_gitlab_remote("git@git.other.com:a/b.git", &acme()), None);
}

#[test]
fn github_and_ado_are_not_gitlab() {
    let h = acme();
    for u in [
        "https://github.com/o/r.git",
        "git@github.com:o/r.git",
        "https://dev.azure.com/org/p/_git/r",
        "git@ssh.dev.azure.com:v3/org/p/r",
    ] {
        assert_eq!(parse_gitlab_remote(u, &h), None, "{u}");
    }
}

#[test]
fn needs_namespace_and_project() {
    let h = acme();
    for u in ["https://gitlab.acme.com/proj.git", "https://gitlab.acme.com/", "git@gitlab.acme.com:proj", "https://gitlab.acme.com/a//b", "https://gitlab.acme.com/a/../b"] {
        assert_eq!(parse_gitlab_remote(u, &h), None, "{u}");
    }
}

#[test]
fn local_paths_are_not_gitlab() {
    assert_eq!(parse_gitlab_remote("/Users/me/repos/a", &acme()), None);
    assert_eq!(parse_gitlab_remote("file:///tmp/gitlab.com/a/b", &acme()), None);
}

#[test]
fn key_uses_host_and_full_path() {
    let g = GlId { host: "https://gitlab.acme.com".into(), path: "Group/sub/proj".into() };
    assert_eq!(g.key(), "gitlab/gitlab.acme.com/group/sub/proj");
}

#[test]
fn origin_keeps_port_drops_user_and_default_https_port() {
    assert_eq!(origin_of("https://alice@GitLab.Acme.com:443/a/b.git").as_deref(), Some("https://gitlab.acme.com"));
    assert_eq!(origin_of("http://localhost:8929/acme/web.git").as_deref(), Some("http://localhost:8929"));
    assert_eq!(origin_of("https://h:8443").as_deref(), Some("https://h:8443"));
    assert_eq!(origin_of("git@h:a/b"), None);
    assert_eq!(origin_of("ssh://git@h/a/b"), None);
}

#[test]
fn host_name_drops_scheme_and_port() {
    assert_eq!(host_name("http://localhost:8929"), "localhost");
    assert_eq!(host_name("https://gitlab.acme.com"), "gitlab.acme.com");
}

#[test]
fn api_url_encodes_the_full_project_path() {
    let id = GlId { host: "https://gitlab.acme.com:8443".into(), path: "acme/platform/web.app".into() };
    assert_eq!(id.api("/merge_requests"), "https://gitlab.acme.com:8443/api/v4/projects/acme%2Fplatform%2Fweb.app/merge_requests");
    assert_eq!(id.web_url(), "https://gitlab.acme.com:8443/acme/platform/web.app");
    assert_eq!(enc("a b/中"), "a%20b%2F%E4%B8%AD");
}

fn lotus() -> Vec<GlHost> {
    vec![GlHost { base: "https://devops.example.test/gitlab".into(), names: vec!["devops.example.test".into()] }]
}

#[test]
fn gitlab_under_a_subpath_takes_https_and_ssh_remotes() {
    let h = lotus();
    let want = id("https://devops.example.test/gitlab", "ra/radix");
    for u in [
        "https://devops.example.test/gitlab/ra/radix.git",
        "https://alice@devops.example.test/gitlab/ra/radix",
        "ssh://git@devops.example.test:2222/ra/radix.git",
        "git@devops.example.test:ra/radix.git",
    ] {
        assert_eq!(parse_gitlab_remote(u, &h), want, "{u}");
    }
    let gl = want.unwrap();
    assert_eq!(gl.web_url(), "https://devops.example.test/gitlab/ra/radix");
    assert_eq!(gl.api("/merge_requests"), "https://devops.example.test/gitlab/api/v4/projects/ra%2Fradix/merge_requests");
    assert_eq!(parse_gitlab_remote("https://devops.example.test/gitlab/radix.git", &h), None);
}

#[test]
fn host_name_and_authority_leave_the_subpath_out() {
    assert_eq!(host_name("https://devops.example.test/gitlab"), "devops.example.test");
    assert_eq!(host_name("https://devops.example.test:8443/a/b"), "devops.example.test");
    assert_eq!(authority("https://devops.example.test/gitlab"), "devops.example.test");
}

#[test]
fn is_under_matches_whole_path_segments_of_the_same_origin() {
    let base = "https://devops.example.test/gitlab";
    assert!(is_under("https://devops.example.test/gitlab/ra/radix.git", base));
    assert!(is_under("https://alice@DEVOPS.example.test/gitlab", base));
    assert!(is_under("https://devops.example.test/gitlab/uploads/a.png?x=1", base));
    assert!(!is_under("https://devops.example.test/gitlabx/ra/radix.git", base));
    assert!(!is_under("https://devops.example.test/plan/x", base));
    assert!(!is_under("http://devops.example.test/gitlab/ra/radix.git", base));
    assert!(!is_under("https://devops.example.test.evil/gitlab/a", base));
    assert!(is_under("https://gitlab.acme.com/a/b.git", "https://gitlab.acme.com"));
}

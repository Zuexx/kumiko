use super::*;
use crate::commands::tests::{commit_file, init_repo, sh, Tmp};
use crate::gh::{locate, Gh, GH_MISSING};
#[cfg(unix)]
use crate::gh::GH_AUTH;

#[cfg(unix)]
pub(crate) fn fake_gh(t: &Tmp, stdout: &str, code: i32, stderr: &str) -> Gh {
    use std::os::unix::fs::PermissionsExt;
    let dir = t.path("fakegh");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(format!("{dir}/out.txt"), stdout).unwrap();
    std::fs::write(format!("{dir}/err.txt"), stderr).unwrap();
    let script = format!(
        "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{dir}/args.txt'\ncat > '{dir}/stdin.txt'\ncat '{dir}/out.txt'\ncat '{dir}/err.txt' >&2\nexit {code}\n"
    );
    let p = format!("{dir}/gh");
    std::fs::write(&p, script).unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    Gh { program: p.into() }
}

#[cfg(unix)]
pub(crate) fn gh_args(t: &Tmp) -> Vec<String> {
    std::fs::read_to_string(t.path("fakegh/args.txt")).unwrap().lines().map(String::from).collect()
}

#[cfg(unix)]
pub(crate) fn gh_stdin(t: &Tmp) -> String {
    std::fs::read_to_string(t.path("fakegh/stdin.txt")).unwrap_or_default()
}

fn id() -> RepoId {
    RepoId { host: "github.com".into(), owner: "Zuexx".into(), name: "kumiko".into() }
}

#[test]
fn parse_remote_https_and_ssh_forms() {
    for url in [
        "https://github.com/Zuexx/kumiko.git",
        "https://github.com/Zuexx/kumiko",
        "https://github.com/Zuexx/kumiko/",
        "https://user@github.com/Zuexx/kumiko.git",
        "git@github.com:Zuexx/kumiko.git",
        "ssh://git@github.com/Zuexx/kumiko.git",
        "ssh://git@github.com:22/Zuexx/kumiko",
    ] {
        assert_eq!(parse_remote(url), Some(id()), "{url}");
    }
}

#[test]
fn parse_remote_enterprise_host() {
    let r = parse_remote("git@github.mycorp.com:team/app.git").unwrap();
    assert_eq!((r.host.as_str(), r.owner.as_str(), r.name.as_str()), ("github.mycorp.com", "team", "app"));
    assert_eq!(r.slug(), "github.mycorp.com/team/app");
}

#[test]
fn parse_remote_rejects_non_github() {
    for url in [
        "https://gitlab.com/a/b.git",
        "git@bitbucket.org:a/b.git",
        "/tmp/remote.git",
        "C:\\repos\\remote.git",
        "https://github.com/onlyowner",
        "https://github.com/a/b/c",
    ] {
        assert_eq!(parse_remote(url), None, "{url}");
    }
}

#[test]
fn locate_finds_gh_on_path() {
    let t = Tmp::new();
    let dir = t.path("bin");
    std::fs::create_dir_all(&dir).unwrap();
    let exe = if cfg!(windows) { "gh.exe" } else { "gh" };
    std::fs::write(format!("{dir}/{exe}"), "").unwrap();
    assert_eq!(locate(Some(dir.clone().into()), &[]), Some(std::path::Path::new(&dir).join(exe)));
}

#[test]
fn locate_falls_back_to_extra_dirs() {
    let t = Tmp::new();
    let dir = t.path("brew");
    std::fs::create_dir_all(&dir).unwrap();
    let exe = if cfg!(windows) { "gh.exe" } else { "gh" };
    std::fs::write(format!("{dir}/{exe}"), "").unwrap();
    let path_like_an_app_launched_from_the_dock = Some(t.path("empty").into());
    assert_eq!(locate(path_like_an_app_launched_from_the_dock, &[dir.as_str()]), Some(std::path::Path::new(&dir).join(exe)));
    assert_eq!(locate(None, &[t.path("nothing").as_str()]), None);
}

#[test]
fn run_missing_program_is_gh_missing() {
    let t = Tmp::new();
    let gh = Gh { program: t.path("no-such-gh").into() };
    assert_eq!(gh.run(&t.path(""), &["--version".into()], None), Err(GH_MISSING.to_string()));
}

#[cfg(unix)]
#[test]
fn run_not_logged_in_is_gh_auth() {
    let t = Tmp::new();
    let gh = fake_gh(&t, "", 4, "To get started with GitHub CLI, please run:  gh auth login");
    assert_eq!(gh.run(&t.path(""), &["api".into()], None), Err(GH_AUTH.to_string()));
}

#[cfg(unix)]
#[test]
fn run_other_failure_returns_stderr_and_passes_stdin() {
    let t = Tmp::new();
    let gh = fake_gh(&t, "", 1, "GraphQL: Could not resolve to a PullRequest\n");
    assert_eq!(gh.run(&t.path(""), &["pr".into(), "view".into()], Some("內文")), Err("GraphQL: Could not resolve to a PullRequest".to_string()));
    assert_eq!(gh_stdin(&t), "內文");
}

#[test]
fn data_returns_graphql_error_message() {
    assert_eq!(data(r#"{"data":null,"errors":[{"message":"壞掉了"}]}"#).unwrap_err(), "壞掉了");
    assert!(data("不是 JSON").unwrap_err().starts_with("看不懂 GitHub 的回應"));
    assert_eq!(data(r#"{"data":{"x":1}}"#).unwrap()["x"], 1);
}

#[test]
fn graphql_args_pass_owner_name_and_number() {
    let a = graphql_args(&id(), "query{x}", Some(42));
    assert_eq!(a, ["api", "graphql", "--hostname", "github.com", "-f", "query=query{x}", "-f", "owner=Zuexx", "-f", "name=kumiko", "-F", "number=42"]);
    assert!(!graphql_args(&id(), "q", None).contains(&"-F".to_string()));
}

#[test]
fn parse_repo_reads_merge_ways_and_viewer() {
    let r = parse_repo(&id(), &data(include_str!("../tests/fixtures/repo.json")).unwrap());
    assert_eq!(r.default_branch, "main");
    assert_eq!(r.merge_ways, [MergeWay::Merge, MergeWay::Squash]);
    assert!(r.auto_merge);
    assert_eq!(r.viewer, "Zuexx");
}

#[test]
fn gh_repo_without_github_origin_is_not_github() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let gh = Gh { program: t.path("no-such-gh").into() };
    assert!(matches!(gh_repo_with(&gh, &r), Ok(ForgeResult::NotGithub)));
    sh(&r, &["remote", "add", "origin", "https://gitlab.com/a/b.git"]);
    assert!(matches!(gh_repo_with(&gh, &r), Ok(ForgeResult::NotGithub)));
}

#[test]
fn gh_repo_without_gh_is_missing() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "git@github.com:Zuexx/kumiko.git"]);
    let gh = Gh { program: t.path("no-such-gh").into() };
    assert!(matches!(gh_repo_with(&gh, &r), Ok(ForgeResult::Missing)));
}

#[cfg(unix)]
#[test]
fn gh_repo_reads_repo_through_gh() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "git@github.com:Zuexx/kumiko.git"]);
    let gh = fake_gh(&t, include_str!("../tests/fixtures/repo.json"), 0, "");
    match gh_repo_with(&gh, &r).unwrap() {
        ForgeResult::Ok { repo } => assert_eq!((repo.owner.as_str(), repo.default_branch.as_str()), ("Zuexx", "main")),
        _ => panic!("應該是 Ok"),
    }
    assert!(gh_args(&t).contains(&"owner=Zuexx".to_string()));
    let gh = fake_gh(&t, "", 4, "gh auth login");
    assert!(matches!(gh_repo_with(&gh, &r), Ok(ForgeResult::Auth { host }) if host == "github.com"));
}

#[test]
fn origin_url_prefers_origin_then_first_remote() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(origin_url(&r), None);
    sh(&r, &["remote", "add", "backup", "https://github.com/a/up.git"]);
    assert_eq!(origin_url(&r).as_deref(), Some("https://github.com/a/up.git"));
    sh(&r, &["remote", "add", "origin", "https://github.com/a/mine.git"]);
    assert_eq!(origin_url(&r).as_deref(), Some("https://github.com/a/mine.git"));
    assert_eq!(remote_name(&r).as_deref(), Some("origin"));
}

#[test]
fn check_state_maps_check_runs_and_statuses() {
    let v: serde_json::Value = serde_json::from_str(include_str!("../tests/fixtures/list.json")).unwrap();
    let ctx = rollup(&v["data"]["repository"]["pullRequests"]["nodes"][0], "commits");
    let got: Vec<CheckState> = ctx.iter().map(check_state).collect();
    assert_eq!(got, [CheckState::Ok, CheckState::Bad, CheckState::Run, CheckState::Skip, CheckState::Run, CheckState::Bad]);
}

#[test]
fn parse_list_reads_summary_fields() {
    let prs = parse_list(&data(include_str!("../tests/fixtures/list.json")).unwrap());
    assert_eq!(prs.len(), 2);
    let a = &prs[0];
    assert_eq!((a.number, a.head.as_str(), a.base.as_str()), (42, "feat/repo-tabs", "main"));
    assert_eq!(a.author.login, "mei");
    assert_eq!(a.requested, ["Zuexx"]);
    assert_eq!(a.review_decision.as_deref(), Some("REVIEW_REQUIRED"));
    assert_eq!((a.mergeable.as_str(), a.merge_state.as_str()), ("MERGEABLE", "BLOCKED"));
    assert!(!a.cross_repo && !a.is_draft && !a.auto_merge && !a.viewer_is_author);
    assert_eq!(a.checks, [CheckState::Ok, CheckState::Bad, CheckState::Run, CheckState::Skip, CheckState::Run, CheckState::Bad]);
    assert!(a.ado.is_none());
    assert!(!serde_json::to_value(a).unwrap().as_object().unwrap().contains_key("ado"));
    let d = parse_detail(&data(include_str!("../tests/fixtures/detail.json")).unwrap());
    assert!(d.threads.is_empty());
}

#[test]
fn parse_list_handles_fork_ghost_and_no_checks() {
    let prs = parse_list(&data(include_str!("../tests/fixtures/list.json")).unwrap());
    let b = &prs[1];
    assert!(b.cross_repo && b.is_draft && b.auto_merge);
    assert_eq!(b.author.login, "ghost");
    assert_eq!(b.review_decision, None);
    assert!(b.checks.is_empty());
}

#[cfg(unix)]
#[test]
fn pr_list_queries_open_prs_of_origin() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "https://github.com/Zuexx/kumiko.git"]);
    let gh = fake_gh(&t, include_str!("../tests/fixtures/list.json"), 0, "");
    assert_eq!(pr_list_with(&gh, &r).unwrap().len(), 2);
    let a = gh_args(&t);
    assert!(a.iter().any(|x| x.starts_with("query=") && x.contains("states:OPEN")));
    assert!(a.contains(&"name=kumiko".to_string()));
}

#[test]
fn parse_detail_reads_comments_reviews_and_inline() {
    let d = parse_detail(&data(include_str!("../tests/fixtures/detail.json")).unwrap());
    assert_eq!(d.body, "把畫面搬進 `RepoView`");
    assert_eq!(d.comments.len(), 1);
    assert_eq!(d.comments[0].path, None);
    assert_eq!(d.reviews.len(), 2, "PENDING 的審查不算");
    let inline = &d.reviews[0].comments[0];
    assert_eq!((inline.path.as_deref(), inline.line), (Some("src/tabs.ts"), Some(48)));
    assert_eq!(d.reviews[1].author.login, "ghost");
    assert_eq!(d.reviews[1].state, "APPROVED");
}

#[test]
fn parse_detail_reads_commits_and_checks() {
    let d = parse_detail(&data(include_str!("../tests/fixtures/detail.json")).unwrap());
    assert_eq!(d.commits[0].author.login, "Zuexx");
    assert_eq!(d.commits[1].author.login, "某人", "沒有 GitHub 帳號時用提交者姓名");
    assert_eq!(d.checks.len(), 3);
    assert_eq!((d.checks[1].name.as_str(), d.checks[1].state, d.checks[1].run_id), ("測試", CheckState::Bad, Some(111)));
    assert_eq!((d.checks[2].name.as_str(), d.checks[2].state, d.checks[2].run_id), ("vercel", CheckState::Run, None));
    assert_eq!(d.checks[0].url.as_deref(), Some("https://github.com/x/runs/1"));
}

#[cfg(unix)]
#[test]
fn pr_detail_passes_number() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", "https://github.com/Zuexx/kumiko.git"]);
    let gh = fake_gh(&t, include_str!("../tests/fixtures/detail.json"), 0, "");
    assert_eq!(pr_detail_with(&gh, &r, 42).unwrap().commits.len(), 2);
    assert!(gh_args(&t).contains(&"number=42".to_string()));
}

#[test]
fn files_args_use_paginate_and_jq() {
    assert_eq!(files_args(&id(), 42), ["api", "--hostname", "github.com", "--paginate", "--jq", ".[]", "repos/Zuexx/kumiko/pulls/42/files?per_page=100"]);
}

#[test]
fn parse_files_keeps_missing_patch() {
    let raw = "{\"filename\":\"src/a.ts\",\"status\":\"modified\",\"additions\":3,\"deletions\":1,\"patch\":\"@@ -1 +1 @@\\n-a\\n+b\"}\n{\"filename\":\"logo.png\",\"status\":\"added\",\"additions\":0,\"deletions\":0}\n";
    let f = parse_files_one_json_per_line(raw).unwrap();
    assert_eq!(f.len(), 2);
    assert_eq!((f[0].path.as_str(), f[0].additions, f[0].deletions), ("src/a.ts", 3, 1));
    assert_eq!(f[0].patch.as_deref(), Some("@@ -1 +1 @@\n-a\n+b"));
    assert_eq!(f[1].patch, None);
    assert!(parse_files_one_json_per_line("").unwrap().is_empty());
}

#[test]
fn find_template_is_case_insensitive_and_ordered() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    assert_eq!(find_template(std::path::Path::new(&r)), None);
    std::fs::create_dir_all(format!("{r}/docs")).unwrap();
    std::fs::write(format!("{r}/docs/pull_request_template.md"), "docs 版").unwrap();
    assert_eq!(find_template(std::path::Path::new(&r)).as_deref(), Some("docs 版"));
    std::fs::create_dir_all(format!("{r}/.github")).unwrap();
    std::fs::write(format!("{r}/.github/PULL_REQUEST_TEMPLATE.md"), "## 改了什麼\n").unwrap();
    assert_eq!(find_template(std::path::Path::new(&r)).as_deref(), Some("## 改了什麼\n"));
}

#[test]
fn commits_local_lists_head_only_commits() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "a.txt", "a\n", "第一筆");
    commit_file(&r, "b.txt", "b\n", "第二筆");
    let c = commits_local(&r, "main", "feat").unwrap();
    assert_eq!(c.iter().map(|x| x.subject.as_str()).collect::<Vec<_>>(), ["第二筆", "第一筆"]);
    assert_eq!(c[0].hash.len(), 40);
    assert!(commits_local(&r, "feat", "main").unwrap().is_empty());
}

#[test]
fn commits_local_prefers_remote_base() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let remote = t.path("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    sh(&remote, &["init", "-q", "--bare", "-b", "main"]);
    sh(&r, &["remote", "add", "origin", &remote]);
    sh(&r, &["push", "-q", "-u", "origin", "main"]);
    commit_file(&r, "local.txt", "x\n", "本機 main 的新提交");
    sh(&r, &["checkout", "-q", "-b", "feat"]);
    commit_file(&r, "f.txt", "f\n", "功能");
    let c = commits_local(&r, "main", "feat").unwrap();
    assert_eq!(c.len(), 2, "以 origin/main 為基準，本機 main 的新提交也會進 PR");
}

#[test]
fn merge_args_by_way_and_auto_never_delete_the_branch_since_gh_would_switch_the_worktree() {
    let base = ["pr", "merge", "42", "-R", "github.com/Zuexx/kumiko"];
    assert_eq!(merge_args(&id(), 42, "merge", false).unwrap(), [&base[..], &["--merge"]].concat());
    assert_eq!(merge_args(&id(), 42, "squash", true).unwrap(), [&base[..], &["--squash", "--auto"]].concat());
    assert_eq!(merge_args(&id(), 42, "rebase", false).unwrap(), [&base[..], &["--rebase"]].concat());
    assert!(merge_args(&id(), 42, "octopus", false).is_err());
    for way in ["merge", "squash", "rebase"] {
        assert!(!merge_args(&id(), 42, way, true).unwrap().iter().any(|a| a.contains("delete-branch")));
    }
    assert!(!merge_args(&id(), 42, "merge", false).unwrap().iter().any(|a| a.contains("delete")), "不能讓 gh 刪本機分支");
    assert_eq!(disable_auto_args(&id(), 42), [&base[..], &["--disable-auto"]].concat());
}

#[test]
fn review_args_by_kind_read_body_from_stdin() {
    let pre = ["pr", "review", "7", "-R", "github.com/Zuexx/kumiko"];
    for (k, flag) in [("approve", "--approve"), ("request-changes", "--request-changes"), ("comment", "--comment")] {
        assert_eq!(review_args(&id(), 7, k).unwrap(), [&pre[..], &[flag, "--body-file", "-"]].concat());
    }
    assert!(review_args(&id(), 7, "lgtm").is_err());
    assert_eq!(comment_args(&id(), 7), ["pr", "comment", "7", "-R", "github.com/Zuexx/kumiko", "--body-file", "-"]);
}

#[test]
fn other_write_args() {
    let r = "github.com/Zuexx/kumiko";
    assert_eq!(ready_args(&id(), 3), ["pr", "ready", "3", "-R", r]);
    assert_eq!(update_branch_args(&id(), 3), ["pr", "update-branch", "3", "-R", r]);
    assert_eq!(rerun_args(&id(), 111), ["run", "rerun", "111", "-R", r, "--failed"]);
    assert_eq!(checkout_args(&id(), 3), ["pr", "checkout", "3", "-R", r]);
    assert_eq!(create_args(&id(), "feat/x", "main", "標題", true),
        ["pr", "create", "-R", r, "--head", "feat/x", "--base", "main", "--title", "標題", "--body-file", "-", "--draft"]);
    assert!(!create_args(&id(), "feat/x", "main", "標題", false).contains(&"--draft".to_string()));
}

#[test]
fn pr_number_from_create_output() {
    assert_eq!(pr_number_from_last_url_line("https://github.com/Zuexx/kumiko/pull/43\n"), Some(43));
    assert_eq!(pr_number_from_last_url_line("Warning: 1 uncommitted change\nhttps://github.com/Zuexx/kumiko/pull/7"), Some(7));
    assert_eq!(pr_number_from_last_url_line("沒有網址"), None);
}

#[cfg(unix)]
#[test]
fn pr_create_pushes_first_and_sends_body_via_stdin() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    let bare = t.path("remote.git");
    std::fs::create_dir_all(&bare).unwrap();
    sh(&bare, &["init", "-q", "--bare", "-b", "main"]);
    sh(&r, &["remote", "add", "origin", "https://github.com/Zuexx/kumiko.git"]);
    sh(&r, &["remote", "set-url", "--push", "origin", &bare]);
    sh(&r, &["checkout", "-q", "-b", "feat/x"]);
    commit_file(&r, "x.txt", "x\n", "功能 x");
    let gh = fake_gh(&t, "https://github.com/Zuexx/kumiko/pull/43\n", 0, "");
    let body = "第一行\n- 第二行 \"引號\" $HOME";
    assert_eq!(pr_create_with(&gh, &r, "feat/x", "main", "功能 x", body, false, true).unwrap(), 43);
    assert!(sh(&bare, &["branch", "--list", "feat/x"]).contains("feat/x"), "應該先推送");
    assert_eq!(gh_stdin(&t), body);
    assert!(gh_args(&t).contains(&"--head".to_string()));
}

#[test]
fn push_head_refuses_option_like_branch_names_before_running_git() {
    let t = Tmp::new();
    let r = init_repo(&t.path("r"));
    sh(&r, &["remote", "add", "origin", &t.path("nowhere.git")]);
    let err = push_head(&r, "--upload-pack=touch pwned").unwrap_err();
    assert!(err == "分支名稱不正確" || err == "Invalid branch name", "{err}");
    assert!(push_head(&r, "main").unwrap_err().contains("nowhere"));
}

#[test]
fn https_github_com_only() {
    for url in ["https://github.com/zuexx/kumiko.git", "https://github.com/zuexx/kumiko", "HTTPS://GitHub.com/zuexx/kumiko", "https://user:tok@github.com/zuexx/kumiko.git", "https://github.com:443/zuexx/kumiko", "HTTPS://GITHUB.COM:443/zuexx/kumiko"] {
        assert!(is_https_github(url), "{url}");
    }
    for url in ["git@github.com:zuexx/kumiko.git", "ssh://git@github.com/zuexx/kumiko.git", "http://github.com/zuexx/kumiko", "https://github.corp.com/a/b", "https://dev.azure.com/o/p/_git/r", "https://github.com.evil.io/a/b", "https://notgithub.com/a/b", "https://github.com:8443/a/b", ""] {
        assert!(!is_https_github(url), "{url}");
    }
}

mod route {
    use super::*;
    use crate::accounts_tests::{tmp, MemSecrets};
    use crate::gh_accounts::{active_login, state};
    use crate::gh_accounts_tests::FakeCli;
    #[cfg(unix)]
    use crate::gh_pr_tests::res;
    use crate::gh_pr_tests::Seq;

    #[cfg(unix)]
    const REPO_JSON: &str = include_str!("../tests/fixtures/repo.json");

    fn write_accounts(dir: &std::path::Path, active: &str, login_and_source: &[(&str, &str)]) {
        let list: Vec<_> = login_and_source
            .iter()
            .map(|(l, src)| serde_json::json!({ "login": l, "avatar": "", "source": src, "invalid": false }))
            .collect();
        let text = serde_json::json!({ "active": active, "accounts": list }).to_string();
        std::fs::write(dir.join("github-accounts.json"), text).unwrap();
    }

    fn secrets(pairs: &[(&str, &str)]) -> MemSecrets {
        let s = MemSecrets::default();
        for (l, t) in pairs {
            s.map.lock().unwrap().insert(format!("gh:{l}"), (*t).into());
        }
        s
    }

    fn repo_at(t: &Tmp, url: &str) -> String {
        let r = init_repo(&t.path("r"));
        sh(&r, &["remote", "add", "origin", url]);
        r
    }

    fn token_of(r: Result<GhRoute, String>) -> (String, String) {
        match r.unwrap() {
            GhRoute::Api { token, login, .. } => (token, login),
            GhRoute::Cli => panic!("expected Api"),
        }
    }

    #[test]
    fn route_api_when_account() {
        let dir = tmp("route-api");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        for url in ["https://github.com/Zuexx/kumiko.git", "git@github.com:Zuexx/kumiko.git"] {
            let t = Tmp::new();
            let r = repo_at(&t, url);
            match gh_route(&dir, &s, &FakeCli::default(), &r).unwrap() {
                GhRoute::Api { token, login, id } => {
                    assert_eq!((token.as_str(), login.as_str()), ("tok-a", "a"), "{url}");
                    assert_eq!((id.host.as_str(), id.owner.as_str(), id.name.as_str()), ("github.com", "Zuexx", "kumiko"));
                }
                GhRoute::Cli => panic!("expected Api for {url}"),
            }
        }
    }

    #[test]
    fn route_cli_when_no_account() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-none");
        assert!(matches!(gh_route(&dir, &MemSecrets::default(), &FakeCli::default(), &r), Ok(GhRoute::Cli)));
    }

    #[test]
    fn route_enterprise_is_cli() {
        let t = Tmp::new();
        let r = repo_at(&t, "git@github.mycorp.com:team/app.git");
        let dir = tmp("route-ent");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        assert!(matches!(gh_route(&dir, &s, &FakeCli::default(), &r), Ok(GhRoute::Cli)));
    }

    #[test]
    fn route_is_expired_when_kumiko_account_has_no_keyring_token() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-exp");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let e = gh_route(&dir, &MemSecrets::default(), &FakeCli::default(), &r).err().unwrap();
        assert_eq!(e, "GH_AUTH_EXPIRED");
    }

    #[test]
    fn route_is_unavailable_when_gh_account_gives_no_token() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-gone");
        write_accounts(&dir, "g", &[("g", "gh")]);
        let e = gh_route(&dir, &MemSecrets::default(), &FakeCli::default(), &r).err().unwrap();
        assert!(e.starts_with("GH_TOKEN_UNAVAILABLE:"), "{e}");
    }

    #[test]
    fn route_follows_account_changes() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-follow");
        write_accounts(&dir, "a", &[("a", "kumiko"), ("b", "kumiko")]);
        let s = secrets(&[("a", "tok-a"), ("b", "tok-b")]);
        let cli = FakeCli::default();
        assert_eq!(token_of(gh_route(&dir, &s, &cli, &r)), ("tok-a".into(), "a".into()));
        crate::gh_accounts::use_account(&dir, "b").unwrap();
        assert_eq!(token_of(gh_route(&dir, &s, &cli, &r)), ("tok-b".into(), "b".into()));
        crate::gh_accounts::remove(&dir, &s, "b").unwrap();
        crate::gh_accounts::remove(&dir, &s, "a").unwrap();
        assert!(matches!(gh_route(&dir, &s, &cli, &r), Ok(GhRoute::Cli)));
        assert!(state(&dir, &s, &cli).unwrap().accounts.is_empty());
    }

    #[test]
    fn active_login_reads_without_token() {
        let dir = tmp("route-login");
        assert_eq!(active_login(&dir), None);
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        assert_eq!(active_login(&dir).as_deref(), Some("a"));
    }

    #[test]
    fn api_call_marks_account_state() {
        let dir = tmp("route-mark");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        let invalid = || state(&dir, &s, &FakeCli::default()).unwrap().accounts[0].invalid;
        assert_eq!(api_call_marking_account_validity::<()>(&dir, "a", Err("GH_AUTH_EXPIRED".into())), Err("GH_AUTH_EXPIRED".into()));
        assert!(invalid());
        assert_eq!(api_call_marking_account_validity::<()>(&dir, "a", Err("GH_NET".into())), Err("GH_NET".into()));
        assert!(invalid(), "other errors do not clear invalid");
        assert_eq!(api_call_marking_account_validity(&dir, "a", Ok(5)), Ok(5));
        assert!(!invalid());
    }

    #[cfg(unix)]
    #[test]
    fn forge_api_does_not_call_gh() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let gh = fake_gh(&t, "", 1, "boom");
        let dir = tmp("forge-api");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        let http = Seq::new(vec![res(200, REPO_JSON, None)]);
        let mk = |_t: String| -> Box<dyn crate::ado_http::Http> { panic!("ADO not used") };
        let mk_gl = |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> { panic!("GitLab not used") };
        match forge_repo_with(&gh, &r, &dir, &s, &mk, &mk_gl, &FakeCli::default(), &http).unwrap() {
            ForgeResult::Ok { repo } => assert_eq!(repo.name, "kumiko"),
            _ => panic!("expected Ok"),
        }
        assert!(!std::path::Path::new(&t.path("fakegh/args.txt")).exists());
    }

    #[test]
    fn forge_on_github_com_without_account_or_gh_is_no_account_but_enterprise_stays_missing() {
        let t = Tmp::new();
        let gh = Gh { program: t.path("no-such-gh").into() };
        let dir = tmp("forge-noacc");
        let mk = |_t: String| -> Box<dyn crate::ado_http::Http> { panic!("ADO not used") };
        let mk_gl = |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> { panic!("GitLab not used") };
        let http = Seq::new(vec![]);
        let cli = FakeCli::default();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let out = forge_repo_with(&gh, &r, &dir, &MemSecrets::default(), &mk, &mk_gl, &cli, &http).unwrap();
        assert!(matches!(out, ForgeResult::GhNoAccount));
        let t2 = Tmp::new();
        let r2 = repo_at(&t2, "git@github.mycorp.com:team/app.git");
        let out = forge_repo_with(&gh, &r2, &dir, &MemSecrets::default(), &mk, &mk_gl, &cli, &http).unwrap();
        assert!(matches!(out, ForgeResult::Missing));
        assert_eq!(http.count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn forge_expired_is_gh_auth() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let gh = fake_gh(&t, "", 0, "");
        let dir = tmp("forge-exp");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        let http = Seq::new(vec![res(401, "{}", None)]);
        let mk = |_t: String| -> Box<dyn crate::ado_http::Http> { panic!("ADO not used") };
        let mk_gl = |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> { panic!("GitLab not used") };
        let cli = FakeCli::default();
        let out = forge_repo_with(&gh, &r, &dir, &s, &mk, &mk_gl, &cli, &http).unwrap();
        assert!(matches!(out, ForgeResult::GhAuth { login } if login == "a"));
        assert!(state(&dir, &s, &cli).unwrap().accounts[0].invalid);
        assert!(!std::path::Path::new(&t.path("fakegh/args.txt")).exists());
    }

    #[cfg(unix)]
    #[test]
    fn forge_token_missing_is_gh_auth() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let gh = fake_gh(&t, "", 0, "");
        let dir = tmp("forge-nokey");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let mk = |_t: String| -> Box<dyn crate::ado_http::Http> { panic!("ADO not used") };
        let mk_gl = |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> { panic!("GitLab not used") };
        let out = forge_repo_with(&gh, &r, &dir, &MemSecrets::default(), &mk, &mk_gl, &FakeCli::default(), &Seq::new(vec![])).unwrap();
        assert!(matches!(out, ForgeResult::GhAuth { login } if login == "a"));
    }

    #[derive(Default)]
    struct WhichRouteRan(std::sync::Mutex<Vec<&'static str>>);

    impl WhichRouteRan {
        fn hit(&self, w: &'static str) {
            self.0.lock().unwrap().push(w);
        }
        fn list(&self) -> Vec<&'static str> {
            self.0.lock().unwrap().clone()
        }
    }

    fn fake_ado_http(org: &str) -> Result<Box<dyn crate::ado_http::Http>, String> {
        assert_eq!(org, "contoso");
        Ok(Box::new(crate::accounts_tests::FakeHttp::new(&[])))
    }

    fn fake_gl_http(host: &str) -> Result<(String, Box<dyn crate::gitlab_http::GlHttp>), String> {
        assert_eq!(host, "https://gitlab.acme.com");
        Ok(("alice".into(), Box::new(crate::gitlab_http::tests::FakeGl::new(&[]))))
    }

    fn route_with<T>(dir: &std::path::Path, s: &MemSecrets, repo: &str, calls: ForgeCalls<'_, T>) -> Result<T, String> {
        route(dir, s, &FakeCli::default(), &Seq::new(vec![]), &fake_ado_http, &fake_gl_http, repo, calls)
    }

    fn run_route(dir: &std::path::Path, s: &MemSecrets, repo: &str, api_result: Result<u8, String>, hits: &WhichRouteRan) -> Result<u8, String> {
        route_with(
            dir,
            s,
            repo,
            ForgeCalls::new()
                .ado(|_, id, _| {
                    assert_eq!((id.org.as_str(), id.repo.as_str()), ("contoso", "web"));
                    hits.hit("ado");
                    Ok(1)
                })
                .api(|_, token, id| {
                    assert_eq!((token, id.owner.as_str(), id.name.as_str()), ("tok-a", "Zuexx", "kumiko"));
                    hits.hit("api");
                    api_result
                })
                .gh(|| {
                    hits.hit("gh");
                    Ok(3)
                }),
        )
    }

    #[test]
    fn forge_calls_left_out_are_unsupported_on_ado() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://dev.azure.com/contoso/Shop%20Web/_git/web");
        let dir = tmp("route-ado-unsupported");
        let hits = WhichRouteRan::default();
        let calls = ForgeCalls::<u8>::new().api(|_, _, _| { hits.hit("api"); Ok(2) }).gh(|| { hits.hit("gh"); Ok(3) });
        assert_eq!(route_with(&dir, &MemSecrets::default(), &r, calls), Err(ado_pr::unsupported().to_string()));
        assert!(hits.list().is_empty());
    }

    #[test]
    fn forge_calls_with_only_ado_refuse_github_without_reading_github_accounts() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-gh-unsupported");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let hits = WhichRouteRan::default();
        let calls = ForgeCalls::<u8>::new().ado(|_, _, _| { hits.hit("ado"); Ok(1) });
        assert_eq!(route_with(&dir, &MemSecrets::default(), &r, calls), Err(not_ado().to_string()));
        assert!(hits.list().is_empty());
    }

    #[test]
    fn forge_calls_without_cli_refuse_when_route_picks_gh() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let calls = ForgeCalls::<u8>::new().api(|_, _, _| Ok(2));
        assert!(route_with(&tmp("route-no-cli"), &MemSecrets::default(), &r, calls).is_err());
    }

    fn dir_with_gitlab(name: &str) -> std::path::PathBuf {
        let dir = tmp(name);
        std::fs::write(
            dir.join("accounts.json"),
            r#"[{"service":"gitlab","org":"https://gitlab.acme.com","id":"2","name":"A","email":"","expires":null,"username":"alice","aliases":["gitlab-work"]}]"#,
        )
        .unwrap();
        dir
    }

    #[test]
    fn forge_is_gitlab_only_for_connected_hosts_and_gitlab_com() {
        let dir = dir_with_gitlab("forge-gl");
        for (url, want) in [
            ("https://gitlab.acme.com/a/b/c.git", Some("https://gitlab.acme.com")),
            ("gitlab-work:a/b/c.git", Some("https://gitlab.acme.com")),
            ("git@gitlab.com:me/p.git", Some("https://gitlab.com")),
            ("https://gitlab.other.com/a/b.git", None),
        ] {
            let t = Tmp::new();
            let r = repo_at(&t, url);
            let got = match forge(&dir, &r) {
                Forge::Gitlab(id) => Some(id.host),
                _ => None,
            };
            assert_eq!(got.as_deref(), want, "{url}");
        }
        let t = Tmp::new();
        let r = repo_at(&t, "https://gitlab.acme.com/a/b.git");
        assert!(matches!(forge(&tmp("forge-gl-none"), &r), Forge::None));
    }

    #[test]
    fn route_on_gitlab_runs_no_github_or_ado_call() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://gitlab.acme.com/acme/platform/web.git");
        let dir = dir_with_gitlab("route-gl");
        let hits = WhichRouteRan::default();
        let calls = ForgeCalls::<u8>::new()
            .ado(|_, _, _| { hits.hit("ado"); Ok(1) })
            .api(|_, _, _| { hits.hit("api"); Ok(2) })
            .gh(|| { hits.hit("gh"); Ok(3) });
        assert_eq!(route_with(&dir, &MemSecrets::default(), &r, calls), Err("GitLab（gitlab.acme.com）還不支援這個操作".to_string()));
        assert!(hits.list().is_empty());
    }

    #[test]
    fn route_on_gitlab_runs_the_gitlab_call_with_the_account_viewer() {
        let t = Tmp::new();
        let r = repo_at(&t, "git@gitlab.acme.com:acme/platform/web.git");
        let dir = dir_with_gitlab("route-gl-call");
        let hits = WhichRouteRan::default();
        let calls = ForgeCalls::<u8>::new()
            .ado(|_, _, _| { hits.hit("ado"); Ok(1) })
            .gitlab(|viewer, id, _| {
                assert_eq!((viewer, id.host.as_str(), id.path.as_str()), ("alice", "https://gitlab.acme.com", "acme/platform/web"));
                hits.hit("gitlab");
                Ok(4)
            })
            .api(|_, _, _| { hits.hit("api"); Ok(2) })
            .gh(|| { hits.hit("gh"); Ok(3) });
        assert_eq!(route_with(&dir, &MemSecrets::default(), &r, calls), Ok(4));
        assert_eq!(hits.list(), ["gitlab"]);
    }

    #[test]
    fn forge_repo_on_gitlab_maps_each_outcome() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://gitlab.acme.com/acme/platform/web.git");
        let dir = dir_with_gitlab("forge-gl-kinds");
        let s = MemSecrets::default();
        s.map.lock().unwrap().insert("gitlab:https://gitlab.acme.com".into(), "glpat".into());
        let gh = Gh { program: t.path("no-such-gh").into() };
        let mk = |_t: String| -> Box<dyn crate::ado_http::Http> { panic!("ADO not used") };
        let run = |status: u16, secrets: &MemSecrets| {
            let mk_gl = move |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> {
                Box::new(crate::gitlab_http::tests::FakeGl::new(&[("/projects/acme%2Fplatform%2Fweb", status, r#"{"id":6,"default_branch":"main"}"#)]))
            };
            forge_repo_with(&gh, &r, &dir, secrets, &mk, &mk_gl, &FakeCli::default(), &Seq::new(vec![])).unwrap()
        };
        assert!(matches!(run(200, &s), ForgeResult::Gitlab { repo } if repo.viewer == "alice" && repo.project_id == 6));
        assert!(matches!(run(401, &s), ForgeResult::GitlabAuth { host } if host == "https://gitlab.acme.com"));
        assert!(matches!(run(200, &MemSecrets::default()), ForgeResult::GitlabNoAccount { .. }));
        let down = |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> { Box::new(crate::gitlab_http::tests::FakeGl::new(&[])) };
        let out = forge_repo_with(&gh, &r, &dir, &s, &mk, &down, &FakeCli::default(), &Seq::new(vec![])).unwrap();
        assert!(matches!(out, ForgeResult::GitlabUnreachable { .. }));
    }

    #[test]
    fn ssh_remote_on_an_unmatched_host_hints_aliases_when_gitlab_is_connected() {
        let mk = |_t: String| -> Box<dyn crate::ado_http::Http> { panic!("ADO not used") };
        let mk_gl = |_t: String| -> Box<dyn crate::gitlab_http::GlHttp> { panic!("GitLab not used") };
        let with_gl = dir_with_gitlab("forge-gl-unmatched");
        let without_gl = tmp("forge-gl-unmatched-none");
        for (url, dir, want) in [
            ("git@ssh.gitlab.acme.com:acme/web.git", &with_gl, Some("ssh.gitlab.acme.com")),
            ("ssh://git@ssh.gitlab.acme.com:2222/acme/platform/web.git", &with_gl, Some("ssh.gitlab.acme.com")),
            ("gitlab-home:acme/web.git", &with_gl, Some("gitlab-home")),
            ("https://git.acme.com/acme/web.git", &with_gl, None),
            ("/srv/git/web.git", &with_gl, None),
            ("git@ssh.gitlab.acme.com:acme/web.git", &without_gl, None),
        ] {
            let t = Tmp::new();
            let r = repo_at(&t, url);
            let gh = Gh { program: t.path("no-such-gh").into() };
            let got = match forge_repo_with(&gh, &r, dir, &MemSecrets::default(), &mk, &mk_gl, &FakeCli::default(), &Seq::new(vec![])).unwrap() {
                ForgeResult::GitlabUnmatchedHost { host } => Some(host),
                ForgeResult::NotGithub => None,
                _ => panic!("{url}"),
            };
            assert_eq!(got.as_deref(), want, "{url}");
        }
    }

    #[test]
    fn route_picks_api_with_account() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-fn-api");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        let invalid = || state(&dir, &s, &FakeCli::default()).unwrap().accounts[0].invalid;
        let hits = WhichRouteRan::default();
        assert_eq!(run_route(&dir, &s, &r, Ok(2), &hits), Ok(2));
        assert_eq!(hits.list(), ["api"]);
        let hits = WhichRouteRan::default();
        assert_eq!(run_route(&dir, &s, &r, Err("GH_AUTH_EXPIRED".into()), &hits), Err("GH_AUTH_EXPIRED".into()));
        assert_eq!(hits.list(), ["api"]);
        assert!(invalid());
        assert_eq!(run_route(&dir, &s, &r, Ok(2), &WhichRouteRan::default()), Ok(2));
        assert!(!invalid());
    }

    #[test]
    fn route_picks_gh_without_account() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let hits = WhichRouteRan::default();
        assert_eq!(run_route(&tmp("route-fn-gh"), &MemSecrets::default(), &r, Ok(2), &hits), Ok(3));
        assert_eq!(hits.list(), ["gh"]);
    }

    #[test]
    fn route_expired_skips_both() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://github.com/Zuexx/kumiko.git");
        let dir = tmp("route-fn-exp");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let hits = WhichRouteRan::default();
        assert_eq!(run_route(&dir, &MemSecrets::default(), &r, Ok(2), &hits), Err("GH_AUTH_EXPIRED".into()));
        assert!(hits.list().is_empty());
    }

    #[test]
    fn route_ado_unchanged() {
        let t = Tmp::new();
        let r = repo_at(&t, "https://dev.azure.com/contoso/Shop%20Web/_git/web");
        let dir = tmp("route-fn-ado");
        write_accounts(&dir, "a", &[("a", "kumiko")]);
        let s = secrets(&[("a", "tok-a")]);
        let hits = WhichRouteRan::default();
        assert_eq!(run_route(&dir, &s, &r, Ok(2), &hits), Ok(1));
        assert_eq!(hits.list(), ["ado"]);
    }
}

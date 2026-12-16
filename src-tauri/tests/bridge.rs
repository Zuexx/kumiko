#![cfg(test)]

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc;
use std::time::Duration;

static SEQ: AtomicU32 = AtomicU32::new(0);

struct Tmp(PathBuf);

impl Tmp {
    fn new(tag: &str) -> Self {
        let p = std::env::temp_dir().join(format!(
            "kumiko-bridge-test-{}-{}-{}",
            std::process::id(),
            tag,
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        Tmp(p)
    }
}

impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Bridge {
    child: Child,
    base: String,
    token: String,
    home: Tmp,
    _site: Tmp,
}

impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Bridge {
    fn start() -> Bridge {
        Self::start_with(&[("GIT_CONFIG_NOSYSTEM", "1")])
    }

    fn start_with(env: &[(&str, &str)]) -> Bridge {
        let site = Tmp::new("site");
        let dist = site.0.join("dist");
        std::fs::create_dir_all(dist.join("assets")).unwrap();
        std::fs::write(dist.join("index.html"), "<!doctype html><title>kumiko</title>").unwrap();
        std::fs::write(dist.join("assets/app.js"), "console.log(1)").unwrap();
        std::fs::write(site.0.join("secret.txt"), "secret").unwrap();
        let home = Tmp::new("home");
        let mut child = Command::new(env!("CARGO_BIN_EXE_bridge"))
            .args(["--dist", &dist.to_string_lossy(), "--home", &home.0.to_string_lossy()])
            .envs(env.iter().copied())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let hello: serde_json::Value = serde_json::from_str(&line).unwrap();
        Bridge {
            child,
            base: format!("http://127.0.0.1:{}", hello["port"].as_u64().unwrap()),
            token: hello["token"].as_str().unwrap().to_string(),
            home,
            _site: site,
        }
    }

    fn client() -> reqwest::blocking::Client {
        reqwest::blocking::Client::builder().timeout(Duration::from_secs(60)).build().unwrap()
    }

    fn invoke(&self, cmd: &str, args: serde_json::Value) -> (u16, serde_json::Value) {
        let res = Self::client()
            .post(format!("{}/invoke/{}", self.base, cmd.replace('|', "%7C")))
            .header("x-bridge-token", &self.token)
            .body(args.to_string())
            .send()
            .unwrap();
        let code = res.status().as_u16();
        let text = res.text().unwrap();
        (code, serde_json::from_str(&text).unwrap_or(serde_json::Value::String(text)))
    }
}

fn git(dir: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap()
        .status
        .success();
    assert!(ok, "git {args:?}");
}

fn repo_with_history() -> Tmp {
    let t = Tmp::new("repo");
    git(&t.0, &["init", "-q", "-b", "main"]);
    std::fs::write(t.0.join("a.txt"), "one\n").unwrap();
    git(&t.0, &["add", "."]);
    git(&t.0, &["commit", "-qm", "first"]);
    git(&t.0, &["checkout", "-qb", "feature"]);
    std::fs::write(t.0.join("a.txt"), "two\n").unwrap();
    git(&t.0, &["commit", "-qam", "second"]);
    std::fs::write(t.0.join("b.txt"), "untracked\n").unwrap();
    std::fs::write(t.0.join("a.txt"), "dirty\n").unwrap();
    t
}

fn repo_path(t: &Tmp) -> String {
    t.0.to_string_lossy().replace('\\', "/")
}

#[test]
fn status_and_log_through_bridge_match_direct_calls() {
    let b = Bridge::start();
    let repo = repo_with_history();
    let path = repo_path(&repo);

    let (code, via_bridge) = b.invoke("status", serde_json::json!({ "repo": path }));
    assert_eq!(code, 200, "{via_bridge}");
    let direct = tauri::async_runtime::block_on(kumiko_lib::bridge_direct::status(path.clone())).unwrap();
    assert_eq!(via_bridge, serde_json::to_value(direct).unwrap());

    let (code, via_bridge) = b.invoke("log", serde_json::json!({ "repo": path, "limit": 50, "hidden": [] }));
    assert_eq!(code, 200, "{via_bridge}");
    let direct = tauri::async_runtime::block_on(kumiko_lib::bridge_direct::log(path, 50, vec![])).unwrap();
    assert_eq!(via_bridge, serde_json::to_value(direct).unwrap());
    assert_eq!(via_bridge.as_array().unwrap().len(), 2);
}

#[test]
fn command_errors_come_back_as_500_with_the_original_message() {
    let b = Bridge::start();
    let missing = b.home.0.join("not-a-repo");
    std::fs::create_dir_all(&missing).unwrap();
    let (code, body) = b.invoke("open_repo", serde_json::json!({ "path": missing.to_string_lossy() }));
    assert_eq!(code, 500);
    let direct = tauri::async_runtime::block_on(kumiko_lib::bridge_direct::open_repo(missing.to_string_lossy().into_owned())).err().unwrap();
    assert_eq!(body, serde_json::Value::String(direct));
}

fn registered_commands() -> Vec<String> {
    let src = include_str!("../src/ipc.rs");
    let open = "collect_commands![";
    let start = src.find(open).unwrap();
    let end = start + src[start..].find(']').unwrap();
    src[start + open.len()..end]
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.split("::<").next().unwrap().rsplit("::").next().unwrap().to_string())
        .collect()
}

const PROBE_SKIP_NETWORK: &[&str] = &["update_check", "gh_new_repo_owners"];

#[test]
fn every_registered_command_is_reachable_through_the_bridge() {
    let names = registered_commands();
    assert!(names.len() >= 120, "{}", names.len());
    let b = Bridge::start();
    for name in names.iter().filter(|n| !PROBE_SKIP_NETWORK.contains(&n.as_str())) {
        let (_, body) = b.invoke(name, serde_json::json!({}));
        let text = body.to_string();
        assert!(!text.contains("not found"), "{name}: {text}");
    }
    let (code, body) = b.invoke("nope", serde_json::json!({}));
    assert_eq!(code, 500);
    assert!(body.to_string().contains("not found"), "{body}");
}

#[test]
fn native_only_commands_are_refused_without_running() {
    let b = Bridge::start();
    for name in ["open_file", "reveal_file", "update_install", "account_connect", "account_remove", "gitlab_connect", "gitlab_set_aliases", "gh_login_start", "gh_login_wait", "gh_adopt", "gh_account_use", "gh_account_remove"] {
        let (code, body) = b.invoke(name, serde_json::json!({}));
        assert_eq!(code, 500, "{name}");
        assert_eq!(body, serde_json::Value::String(format!("not run in browser mode: {name}")), "{name}");
    }
}

fn raw_invoke(b: &Bridge, stream: &mut std::net::TcpStream) -> String {
    let req = format!(
        "POST /invoke/platform_info HTTP/1.1\r\nHost: x\r\nx-bridge-token: {}\r\nContent-Length: 2\r\n\r\n{{}}",
        b.token
    );
    stream.write_all(req.as_bytes()).unwrap();
    let mut out = String::new();
    std::io::Read::read_to_string(stream, &mut out).unwrap();
    out
}

fn connect(b: &Bridge) -> std::net::TcpStream {
    let s = std::net::TcpStream::connect(b.base.trim_start_matches("http://")).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
    s
}

#[test]
fn every_response_closes_its_connection() {
    let b = Bridge::start();
    let out = raw_invoke(&b, &mut connect(&b));
    assert!(out.starts_with("HTTP/1.1 200"), "{out}");
    assert!(out.to_ascii_lowercase().contains("connection: close"), "{out}");
}

#[test]
fn idle_and_streaming_connections_never_hold_up_a_new_request() {
    let b = Bridge::start();
    let idle: Vec<_> = (0..50).map(|_| connect(&b)).collect();
    let mut events = connect(&b);
    write!(events, "GET /events?token={} HTTP/1.1\r\nHost: x\r\n\r\n", b.token).unwrap();
    for _ in 0..20 {
        let out = raw_invoke(&b, &mut connect(&b));
        assert!(out.starts_with("HTTP/1.1 200"), "{out}");
    }
    drop(idle);
}

#[test]
fn requests_without_the_token_are_forbidden() {
    let b = Bridge::start();
    let c = Bridge::client();
    let no_token = c.post(format!("{}/invoke/platform_info", b.base)).body("{}").send().unwrap();
    assert_eq!(no_token.status().as_u16(), 403);
    let wrong = c.post(format!("{}/invoke/platform_info", b.base)).header("x-bridge-token", "x").body("{}").send().unwrap();
    assert_eq!(wrong.status().as_u16(), 403);
    assert_eq!(c.get(format!("{}/events", b.base)).send().unwrap().status().as_u16(), 403);
    assert_eq!(c.post(format!("{}/emit/show-about", b.base)).send().unwrap().status().as_u16(), 403);
    let (code, _) = b.invoke("platform_info", serde_json::json!({}));
    assert_eq!(code, 200);
}

#[test]
fn plugin_command_names_are_url_decoded() {
    let b = Bridge::start();
    let (code, body) = b.invoke("plugin:app|version", serde_json::json!({}));
    assert_eq!(code, 200, "{body}");
    assert!(body.is_string());
}

#[test]
fn the_capability_lets_the_frontend_set_the_window_title() {
    let b = Bridge::start();
    let (code, body) = b.invoke("plugin:window|set_title", serde_json::json!({ "label": "main", "value": "repo — Kumiko" }));
    assert_eq!(code, 200, "{body}");
}

#[test]
fn serves_dist_files_and_refuses_paths_outside_it() {
    let b = Bridge::start();
    let c = Bridge::client();
    let index = c.get(format!("{}/", b.base)).send().unwrap();
    assert_eq!(index.status().as_u16(), 200);
    assert!(index.headers()["content-type"].to_str().unwrap().starts_with("text/html"));
    assert!(index.text().unwrap().contains("kumiko"));
    let js = c.get(format!("{}/assets/app.js?v=1", b.base)).send().unwrap();
    assert!(js.headers()["content-type"].to_str().unwrap().starts_with("text/javascript"));
    for path in ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt", "/missing.js"] {
        let mut s = std::net::TcpStream::connect(b.base.trim_start_matches("http://")).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").unwrap();
        let mut first = String::new();
        BufReader::new(s).read_line(&mut first).unwrap();
        assert!(first.contains(" 404 "), "{path}: {first}");
    }
}

#[test]
fn events_reach_sse_subscribers_and_unknown_events_are_refused() {
    let b = Bridge::start();
    let res = reqwest::blocking::Client::builder()
        .build()
        .unwrap()
        .get(format!("{}/events?token={}", b.base, b.token))
        .send()
        .unwrap();
    assert_eq!(res.status().as_u16(), 200);
    assert!(res.headers()["content-type"].to_str().unwrap().starts_with("text/event-stream"));
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(res).lines() {
            let Ok(line) = line else { break };
            if let Some(data) = line.strip_prefix("data: ") {
                let _ = tx.send(data.to_string());
            }
        }
    });
    let c = Bridge::client();
    let emit = c
        .post(format!("{}/emit/show-about", b.base))
        .header("x-bridge-token", &b.token)
        .body("null")
        .send()
        .unwrap();
    assert_eq!(emit.status().as_u16(), 204);
    let got: serde_json::Value = serde_json::from_str(&rx.recv_timeout(Duration::from_secs(10)).unwrap()).unwrap();
    assert_eq!(got, serde_json::json!({ "event": "show-about", "payload": null }));

    let unknown = c
        .post(format!("{}/emit/not-an-event", b.base))
        .header("x-bridge-token", &b.token)
        .body("null")
        .send()
        .unwrap();
    assert_eq!(unknown.status().as_u16(), 404);
}

#[test]
fn app_data_stays_inside_the_given_home() {
    let b = Bridge::start();
    let (code, body) = b.invoke("accounts_list", serde_json::json!({}));
    assert_eq!(code, 200, "{body}");
    let (code, body) = b.invoke("plugin:path|resolve_directory", serde_json::json!({ "directory": 14 }));
    assert_eq!(code, 200, "{body}");
    let dir = PathBuf::from(body.as_str().unwrap());
    assert!(dir.starts_with(&b.home.0) || dir.starts_with(b.home.0.canonicalize().unwrap()), "{}", dir.display());
    assert!(dir.ends_with("dev.zuexx.kumiko.bridge"), "{}", dir.display());
}

#[test]
fn closing_stdin_stops_the_bridge() {
    let mut b = Bridge::start();
    drop(b.child.stdin.take());
    for _ in 0..100 {
        if b.child.try_wait().unwrap().is_some() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("bridge still running after stdin closed");
}

fn unauthorized_server() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut s) = stream else { continue };
            let mut reader = BufReader::new(s.try_clone().unwrap());
            let mut line = String::new();
            while reader.read_line(&mut line).is_ok_and(|n| n > 0) && line != "\r\n" {
                line.clear();
            }
            let _ = s.write_all(b"HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        }
    });
    format!("http://127.0.0.1:{port}/x.git")
}

fn repo_with_remote(url: &str) -> Tmp {
    let t = Tmp::new("remote-repo");
    git(&t.0, &["init", "-q", "-b", "main"]);
    git(&t.0, &["remote", "add", "origin", url]);
    t
}

fn slashes(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

fn helper_touching(marker: &Path) -> String {
    format!("[credential]\n\thelper = \"!f() {{ touch '{}'; }}; f\"\n", slashes(marker))
}

#[test]
fn git_never_asks_credential_helpers_configured_outside_home() {
    let scratch = Tmp::new("scratch");
    let system_cfg = scratch.0.join("system.gitconfig");
    let global_cfg = scratch.0.join("global.gitconfig");
    let system_marker = scratch.0.join("system-helper-ran");
    let global_marker = scratch.0.join("global-helper-ran");
    let env_marker = scratch.0.join("env-helper-ran");
    std::fs::write(&system_cfg, helper_touching(&system_marker)).unwrap();
    std::fs::write(&global_cfg, helper_touching(&global_marker)).unwrap();
    let env_helper = format!("!f() {{ touch '{}'; }}; f", slashes(&env_marker));
    let trace = scratch.0.join("trace.log");
    let b = Bridge::start_with(&[
        ("GIT_CONFIG_SYSTEM", &slashes(&system_cfg)),
        ("GIT_CONFIG_GLOBAL", &slashes(&global_cfg)),
        ("GIT_CONFIG_COUNT", "1"),
        ("GIT_CONFIG_KEY_0", "credential.helper"),
        ("GIT_CONFIG_VALUE_0", &env_helper),
        ("GIT_TRACE", &slashes(&trace)),
    ]);
    let repo = repo_with_remote(&unauthorized_server());

    let (code, body) = b.invoke("fetch", serde_json::json!({ "repo": repo_path(&repo) }));

    assert_eq!(code, 500, "{body}");
    let trace = std::fs::read_to_string(&trace).unwrap();
    assert!(trace.contains("fetch"), "{trace}");
    assert!(!trace.contains("credential"), "{trace}");
    for marker in [&system_marker, &global_marker, &env_marker] {
        assert!(!marker.exists(), "{}", marker.display());
    }
}

#[test]
fn git_and_gh_children_do_not_inherit_tokens_or_config_dirs() {
    let scratch = Tmp::new("scratch");
    let outside = slashes(&scratch.0.join("outside"));
    let b = Bridge::start_with(&[
        ("GIT_CONFIG_NOSYSTEM", "1"),
        ("GH_TOKEN", "leaked-gh-token"),
        ("GITHUB_TOKEN", "leaked-github-token"),
        ("GH_CONFIG_DIR", &outside),
        ("XDG_CONFIG_HOME", &outside),
        ("XDG_DATA_HOME", &outside),
        ("SSH_AUTH_SOCK", &outside),
        ("GIT_SSH_COMMAND", "ssh -i leaked-key"),
    ]);
    let dump = scratch.0.join("env.txt");
    std::fs::write(
        b.home.0.join(".gitconfig"),
        format!("[credential]\n\thelper = \"!f() {{ env > '{}'; }}; f\"\n", slashes(&dump)),
    )
    .unwrap();
    let repo = repo_with_remote(&unauthorized_server());

    let (code, body) = b.invoke("fetch", serde_json::json!({ "repo": repo_path(&repo) }));

    assert_eq!(code, 500, "{body}");
    let env = std::fs::read_to_string(&dump).expect("helper in the isolated home should run");
    assert!(!env.contains("leaked"), "{env}");
    assert!(!env.contains(&outside), "{env}");
    assert!(!env.lines().any(|l| l.starts_with("GH_CONFIG_DIR=")), "{env}");
}

#[test]
fn git_ignores_the_machines_system_config() {
    let scratch = Tmp::new("scratch");
    let trace = scratch.0.join("trace.log");
    let b = Bridge::start_with(&[("GIT_TRACE", &slashes(&trace))]);
    let repo = repo_with_remote(&unauthorized_server());

    let (code, body) = b.invoke("fetch", serde_json::json!({ "repo": repo_path(&repo) }));

    assert_eq!(code, 500, "{body}");
    let trace = std::fs::read_to_string(&trace).unwrap();
    assert!(trace.contains("fetch"), "{trace}");
    assert!(!trace.contains("credential"), "{trace}");
}

fn directives(policy: &str) -> std::collections::BTreeMap<String, Vec<String>> {
    policy
        .split(';')
        .filter_map(|d| {
            let mut tokens = d.split_whitespace();
            Some((tokens.next()?.to_string(), tokens.map(str::to_string).collect()))
        })
        .collect()
}

#[test]
fn html_carries_the_app_csp_so_browser_e2e_hits_the_same_blocks_as_the_app() {
    let b = Bridge::start();
    let c = Bridge::client();
    let page = c.get(format!("{}/", b.base)).send().unwrap();
    let sent = directives(page.headers()["content-security-policy"].to_str().unwrap());
    let csp = kumiko_lib::context::<tauri::test::MockRuntime>().config().app.security.csp.clone().expect("tauri.conf.json sets a csp");
    let configured: std::collections::HashMap<String, tauri::utils::config::CspDirectiveSources> = csp.into();
    let configured: std::collections::BTreeMap<String, Vec<String>> = configured.into_iter().map(|(k, v)| (k, v.into())).collect();
    assert_eq!(sent.keys().collect::<Vec<_>>(), configured.keys().collect::<Vec<_>>());
    for (name, sources) in &configured {
        let mut want = sources.clone();
        if name == "connect-src" && !want.iter().any(|s| s == "'self'") {
            want.insert(0, "'self'".into());
        }
        assert_eq!(sent[name], want, "{name}");
    }
    assert!(sent["connect-src"].iter().any(|s| s == "'self'"), "bridge /invoke and /events need connect-src 'self'");
    let script = c.get(format!("{}/assets/app.js", b.base)).send().unwrap();
    assert!(script.headers().get("content-security-policy").is_none());
}

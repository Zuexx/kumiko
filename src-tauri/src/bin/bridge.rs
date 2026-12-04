use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{Emitter, Listener, WebviewWindow};
use tiny_http::{Header, Method, Request, Response, Server};

const IDENTIFIER: &str = "dev.zuexx.kumiko.bridge";

const NATIVE_ONLY: &[&str] = &[
    "open_file",
    "reveal_file",
    "update_install",
    "account_connect",
    "account_remove",
    "gh_login_start",
    "gh_login_wait",
    "gh_adopt",
    "gh_account_use",
    "gh_account_remove",
];

struct Args {
    dist: PathBuf,
    home: PathBuf,
}

fn parse_args() -> Result<Args, String> {
    let mut dist = None;
    let mut home = None;
    let mut it = std::env::args().skip(1);
    while let Some(flag) = it.next() {
        let value = it.next().ok_or(format!("{flag} needs a value"))?;
        match flag.as_str() {
            "--dist" => dist = Some(PathBuf::from(value)),
            "--home" => home = Some(PathBuf::from(value)),
            _ => return Err(format!("unknown flag {flag}")),
        }
    }
    Ok(Args {
        dist: dist.ok_or("usage: bridge --dist <dir> --home <empty dir>")?,
        home: home.ok_or("usage: bridge --dist <dir> --home <empty dir>")?,
    })
}

type Subscribers = Arc<Mutex<Vec<mpsc::Sender<String>>>>;

struct Bridge {
    token: String,
    dist: PathBuf,
    webview: WebviewWindow<MockRuntime>,
    app: tauri::AppHandle<MockRuntime>,
    subscribers: Subscribers,
    trace: Option<Trace>,
}

#[derive(Default)]
struct Trace {
    next: AtomicU64,
    pending: Mutex<HashMap<u64, (String, Instant)>>,
}

const SLOW_AFTER: Duration = Duration::from_secs(5);

impl Trace {
    fn start(&self, what: String) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        eprintln!("[bridge #{id}] -> {what}");
        lock(&self.pending).insert(id, (what, Instant::now()));
        id
    }

    fn end(&self, id: u64) {
        if let Some((what, at)) = lock(&self.pending).remove(&id) {
            eprintln!("[bridge #{id}] <- {what} {}ms", at.elapsed().as_millis());
        }
    }

    fn report_slow(&self) {
        for (id, (what, at)) in lock(&self.pending).iter() {
            if at.elapsed() >= SLOW_AFTER && !what.ends_with("/events") {
                eprintln!("[bridge #{id}] still waiting after {}s: {what}", at.elapsed().as_secs());
            }
        }
    }
}

fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };
    for dir in ["AppData/Roaming", "AppData/Local"] {
        if let Err(e) = std::fs::create_dir_all(args.home.join(dir)) {
            eprintln!("cannot create --home: {e}");
            std::process::exit(2);
        }
    }
    isolate_env(&args.home);

    let trace = std::env::var_os("KUMIKO_BRIDGE_TRACE").is_some().then(Trace::default);
    let mut ctx = kumiko_lib::context();
    ctx.config_mut().identifier = IDENTIFIER.into();
    let app = mock_builder()
        .invoke_handler(kumiko_lib::invoke_handler())
        .build(ctx)
        .expect("mock app");
    kumiko_lib::setup(app.handle()).expect("setup");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("mock webview");

    let subscribers: Subscribers = Arc::default();
    for &name in kumiko_lib::events::ALL {
        let subs = subscribers.clone();
        app.listen_any(name, move |e| {
            let line = format!("{{\"event\":{},\"payload\":{}}}", serde_json::Value::from(name), e.payload());
            lock(&subs).retain(|tx| tx.send(line.clone()).is_ok());
        });
    }

    let server = Server::http("127.0.0.1:0").expect("bind 127.0.0.1");
    let port = server.server_addr().to_ip().map(|a| a.port()).expect("tcp port");
    let bridge = Arc::new(Bridge {
        token: random_token(),
        dist: args.dist,
        webview,
        app: app.handle().clone(),
        subscribers,
        trace,
    });
    println!("{}", serde_json::json!({ "port": port, "token": bridge.token }));
    let _ = std::io::stdout().flush();

    std::thread::spawn(|| {
        let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
        std::process::exit(0);
    });

    if bridge.trace.is_some() {
        let bridge = bridge.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(SLOW_AFTER);
            if let Some(t) = &bridge.trace {
                t.report_slow();
            }
        });
    }

    for req in server.incoming_requests() {
        let bridge = bridge.clone();
        std::thread::spawn(move || bridge.traced(req));
    }
}

const DROPPED_ENV_PREFIXES: &[&str] = &["GH_", "GIT_CONFIG", "GCM_", "XDG_"];

const DROPPED_ENV: &[&str] = &[
    "GITHUB_TOKEN",
    "GIT_ASKPASS",
    "SSH_ASKPASS",
    "GIT_SSH",
    "GIT_SSH_COMMAND",
    "SSH_AUTH_SOCK",
];

fn dropped_env(name: &str) -> bool {
    DROPPED_ENV.contains(&name) || DROPPED_ENV_PREFIXES.iter().any(|p| name.starts_with(p))
}

fn isolate_env(home: &Path) {
    let dropped: Vec<_> = std::env::vars_os()
        .map(|(k, _)| k)
        .filter(|k| k.to_str().is_some_and(dropped_env))
        .collect();
    // SAFETY: 還沒有開任何執行緒，沒有人同時讀環境變數
    unsafe {
        for k in dropped {
            std::env::remove_var(k);
        }
        std::env::set_var("HOME", home);
        std::env::set_var("USERPROFILE", home);
        std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
        std::env::set_var("XDG_CONFIG_HOME", home.join(".config"));
        std::env::set_var("XDG_DATA_HOME", home.join(".local/share"));
        std::env::set_var("XDG_STATE_HOME", home.join(".local/state"));
        std::env::set_var("XDG_CACHE_HOME", home.join(".cache"));
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("os random");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("ascii header")
}

fn status(code: u16) -> Response<std::io::Empty> {
    Response::empty(code)
}

impl Bridge {
    fn traced(&self, req: Request) {
        let path = req.url().split('?').next().unwrap_or_default().to_string();
        let Some(t) = self.trace.as_ref().filter(|_| path.starts_with("/invoke/") || path.starts_with("/emit/") || path == "/events") else {
            return self.handle(req);
        };
        let id = t.start(format!("{} {path}", req.method()));
        self.handle(req);
        t.end(id);
    }

    fn handle(&self, req: Request) {
        let url = req.url().to_string();
        let (path, query) = url.split_once('?').unwrap_or((&url, ""));
        let path = path.to_string();
        let query = query.to_string();
        match (req.method(), path.as_str()) {
            (Method::Get, "/events") => {
                if query_token(&query) != Some(self.token.as_str()) {
                    let _ = req.respond(status(403));
                    return;
                }
                self.stream_events(req);
            }
            (Method::Post, p) if p.starts_with("/emit/") => {
                if !self.authorized(&req) {
                    let _ = req.respond(status(403));
                    return;
                }
                self.emit(req, &p["/emit/".len()..]);
            }
            (Method::Post, p) if p.starts_with("/invoke/") => {
                if !self.authorized(&req) {
                    let _ = req.respond(status(403));
                    return;
                }
                let cmd = decode(&p["/invoke/".len()..]);
                self.invoke(req, cmd);
            }
            (Method::Get, p) => self.serve_file(req, p),
            _ => {
                let _ = req.respond(status(405));
            }
        }
    }

    fn authorized(&self, req: &Request) -> bool {
        req.headers()
            .iter()
            .any(|h| h.field.equiv("x-bridge-token") && h.value.as_str() == self.token)
    }

    fn stream_events(&self, req: Request) {
        let (tx, rx) = mpsc::channel::<String>();
        lock(&self.subscribers).push(tx);
        let mut w = req.into_writer();
        let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n: ready\n\n";
        if w.write_all(head.as_bytes()).and_then(|_| w.flush()).is_err() {
            return;
        }
        for line in rx {
            if w.write_all(format!("data: {line}\n\n").as_bytes()).and_then(|_| w.flush()).is_err() {
                break;
            }
        }
    }

    fn emit(&self, mut req: Request, name: &str) {
        let Some(&event) = kumiko_lib::events::ALL.iter().find(|e| **e == name) else {
            let _ = req.respond(status(404));
            return;
        };
        let mut body = String::new();
        let _ = req.as_reader().read_to_string(&mut body);
        let payload: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
        let code = if self.app.emit(event, payload).is_ok() { 204 } else { 500 };
        let _ = req.respond(status(code));
    }

    fn invoke(&self, mut req: Request, cmd: String) {
        if NATIVE_ONLY.contains(&cmd.as_str()) {
            let msg = serde_json::Value::String(format!("not run in browser mode: {cmd}"));
            let _ = req.respond(json_response(500, msg.to_string().into_bytes()));
            return;
        }
        let mut body = String::new();
        let _ = req.as_reader().read_to_string(&mut body);
        let args: serde_json::Value = if body.trim().is_empty() {
            serde_json::json!({})
        } else {
            match serde_json::from_str(&body) {
                Ok(v) => v,
                Err(e) => {
                    let msg = serde_json::Value::String(format!("bad JSON body: {e}"));
                    let _ = req.respond(json_response(400, msg.to_string().into_bytes()));
                    return;
                }
            }
        };
        let res = get_ipc_response(
            &self.webview,
            InvokeRequest {
                cmd,
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: self.webview.url().expect("mock webview url"),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        );
        let response = match res {
            Ok(InvokeResponseBody::Json(s)) => json_response(200, s.into_bytes()),
            Ok(InvokeResponseBody::Raw(bytes)) => Response::from_data(bytes)
                .with_header(header("Content-Type", "application/octet-stream")),
            Err(v) => json_response(500, v.to_string().into_bytes()),
        };
        let _ = req.respond(response);
    }

    fn serve_file(&self, req: Request, path: &str) {
        let Some(file) = safe_join(&self.dist, &decode(path)) else {
            let _ = req.respond(status(404));
            return;
        };
        match std::fs::read(&file) {
            Ok(bytes) => {
                let _ = req.respond(Response::from_data(bytes).with_header(header("Content-Type", content_type(&file))));
            }
            Err(_) => {
                let _ = req.respond(status(404));
            }
        }
    }
}

fn json_response(code: u16, body: Vec<u8>) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_data(body)
        .with_status_code(code)
        .with_header(header("Content-Type", "application/json; charset=utf-8"))
}

fn decode(s: &str) -> String {
    percent_encoding::percent_decode_str(s).decode_utf8_lossy().into_owned()
}

fn query_token(query: &str) -> Option<&str> {
    query.split('&').find_map(|kv| kv.strip_prefix("token="))
}

fn safe_join(root: &Path, url_path: &str) -> Option<PathBuf> {
    let rel = url_path.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    let mut out = root.to_path_buf();
    for part in Path::new(rel).components() {
        match part {
            Component::Normal(p) => out.push(p),
            _ => return None,
        }
    }
    Some(out)
}

fn content_type(file: &Path) -> &'static str {
    match file.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

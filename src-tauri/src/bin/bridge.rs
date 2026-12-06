use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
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
    if let Err(e) = std::fs::write(args.home.join(".gitconfig"), "[user]\n\tuseConfigOnly = true\n") {
        eprintln!("cannot write --home/.gitconfig: {e}");
        std::process::exit(2);
    }
    isolate_env(&args.home);

    let trace = std::env::var_os("KUMIKO_BRIDGE_TRACE").is_some().then(Trace::default);
    let mut ctx = kumiko_lib::context();
    ctx.config_mut().identifier = IDENTIFIER.into();
    let app = mock_builder()
        .invoke_handler(kumiko_lib::invoke_handler())
        .build(ctx)
        .expect("mock app");
    kumiko_lib::use_app_accounts_for_git(app.handle()).expect("setup");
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

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind 127.0.0.1");
    let port = listener.local_addr().expect("tcp port").port();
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

    for conn in listener.incoming() {
        let Ok(stream) = conn else { continue };
        let bridge = bridge.clone();
        std::thread::spawn(move || match Request::read(stream) {
            Ok(req) => bridge.traced(req),
            Err(Some(stream)) => Request::bad(stream),
            Err(None) => {}
        });
    }
}

const DROPPED_ENV_PREFIXES: &[&str] = &["GH_", "GIT_CONFIG", "GCM_", "XDG_"];

const DROPPED_ENV: &[&str] = &[
    "EMAIL",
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

const MAX_HEAD: usize = 64 * 1024;
const MAX_BODY: usize = 256 * 1024 * 1024;

struct Request {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
    stream: TcpStream,
}

impl Request {
    fn read(stream: TcpStream) -> Result<Request, Option<TcpStream>> {
        let mut reader = BufReader::new(stream);
        let mut head = Vec::new();
        loop {
            let mut line = Vec::new();
            match reader.by_ref().take((MAX_HEAD - head.len()) as u64 + 1).read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => return Err(None),
                Ok(_) => {}
            }
            if head.len() + line.len() > MAX_HEAD || !line.ends_with(b"\n") {
                return Err(Some(reader.into_inner()));
            }
            if line == b"\r\n" || line == b"\n" {
                break;
            }
            head.extend_from_slice(&line);
        }
        let Ok(head) = String::from_utf8(head) else { return Err(Some(reader.into_inner())) };
        let mut lines = head.lines();
        let mut first = lines.next().unwrap_or_default().split(' ');
        let (Some(method), Some(url)) = (first.next(), first.next()) else { return Err(Some(reader.into_inner())) };
        let headers: Vec<(String, String)> = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
            .collect();
        let len = match headers.iter().find(|(k, _)| k == "content-length").map(|(_, v)| v.parse::<usize>()) {
            None => 0,
            Some(Ok(n)) if n <= MAX_BODY => n,
            Some(_) => return Err(Some(reader.into_inner())),
        };
        let mut body = vec![0; len];
        if reader.read_exact(&mut body).is_err() {
            return Err(None);
        }
        Ok(Request { method: method.to_string(), url: url.to_string(), headers, body, stream: reader.into_inner() })
    }

    fn bad(mut stream: TcpStream) {
        let _ = write_response(&mut stream, 400, None, &[]);
    }

    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    fn respond(mut self, code: u16, content_type: Option<&str>, body: &[u8]) {
        let _ = write_response(&mut self.stream, code, content_type, body);
    }

    fn status(self, code: u16) {
        self.respond(code, None, &[]);
    }

    fn json(self, code: u16, body: &[u8]) {
        self.respond(code, Some("application/json; charset=utf-8"), body);
    }
}

fn write_response(stream: &mut TcpStream, code: u16, content_type: Option<&str>, body: &[u8]) -> std::io::Result<()> {
    let mut head = format!("HTTP/1.1 {code} {}\r\nContent-Length: {}\r\nConnection: close\r\n", reason(code), body.len());
    if let Some(t) = content_type {
        head.push_str(&format!("Content-Type: {t}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()?;
    stream.shutdown(std::net::Shutdown::Write)
}

fn reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Internal Server Error",
    }
}

impl Bridge {
    fn traced(&self, req: Request) {
        let path = req.url.split('?').next().unwrap_or_default().to_string();
        let Some(t) = self.trace.as_ref().filter(|_| path.starts_with("/invoke/") || path.starts_with("/emit/") || path == "/events") else {
            return self.handle(req);
        };
        let id = t.start(format!("{} {path}", req.method));
        self.handle(req);
        t.end(id);
    }

    fn handle(&self, req: Request) {
        let url = req.url.clone();
        let (path, query) = url.split_once('?').unwrap_or((&url, ""));
        match (req.method.as_str(), path) {
            ("GET", "/events") => {
                if query_token(query) != Some(self.token.as_str()) {
                    return req.status(403);
                }
                self.stream_events(req);
            }
            ("POST", p) if p.starts_with("/emit/") => {
                if !self.authorized(&req) {
                    return req.status(403);
                }
                self.emit(req, &p["/emit/".len()..]);
            }
            ("POST", p) if p.starts_with("/invoke/") => {
                if !self.authorized(&req) {
                    return req.status(403);
                }
                let cmd = decode(&p["/invoke/".len()..]);
                self.invoke(req, cmd);
            }
            ("GET", p) => self.serve_file(req, p),
            _ => req.status(405),
        }
    }

    fn authorized(&self, req: &Request) -> bool {
        req.header("x-bridge-token") == Some(self.token.as_str())
    }

    fn stream_events(&self, req: Request) {
        let (tx, rx) = mpsc::channel::<String>();
        lock(&self.subscribers).push(tx);
        let mut w = req.stream;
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

    fn emit(&self, req: Request, name: &str) {
        let Some(&event) = kumiko_lib::events::ALL.iter().find(|e| **e == name) else {
            return req.status(404);
        };
        let payload: serde_json::Value = serde_json::from_slice(&req.body).unwrap_or(serde_json::Value::Null);
        let code = if self.app.emit(event, payload).is_ok() { 204 } else { 500 };
        req.status(code);
    }

    fn invoke(&self, req: Request, cmd: String) {
        if NATIVE_ONLY.contains(&cmd.as_str()) {
            let msg = serde_json::Value::String(format!("not run in browser mode: {cmd}"));
            return req.json(500, msg.to_string().as_bytes());
        }
        let args: serde_json::Value = if req.body.trim_ascii().is_empty() {
            serde_json::json!({})
        } else {
            match serde_json::from_slice(&req.body) {
                Ok(v) => v,
                Err(e) => {
                    let msg = serde_json::Value::String(format!("bad JSON body: {e}"));
                    return req.json(400, msg.to_string().as_bytes());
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
        match res {
            Ok(InvokeResponseBody::Json(s)) => req.json(200, s.as_bytes()),
            Ok(InvokeResponseBody::Raw(bytes)) => req.respond(200, Some("application/octet-stream"), &bytes),
            Err(v) => req.json(500, v.to_string().as_bytes()),
        }
    }

    fn serve_file(&self, req: Request, path: &str) {
        let Some(file) = safe_join(&self.dist, &decode(path)) else {
            return req.status(404);
        };
        match std::fs::read(&file) {
            Ok(bytes) => req.respond(200, Some(content_type(&file)), &bytes),
            Err(_) => req.status(404),
        }
    }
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

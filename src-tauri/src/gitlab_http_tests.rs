use super::*;
use crate::accounts_tests::serve_once;
use std::sync::Mutex;

pub(crate) struct FakeGl {
    replies: Vec<(String, GlRes)>,
    pub(crate) images: Vec<(String, String, Vec<u8>)>,
    pub(crate) calls: Mutex<Vec<(String, String, Option<Value>)>>,
}

impl FakeGl {
    pub(crate) fn new(replies: &[(&str, u16, &str)]) -> Self {
        Self::paged(&replies.iter().map(|(k, s, b)| (*k, *s, *b, None)).collect::<Vec<_>>())
    }
    pub(crate) fn paged(replies: &[(&str, u16, &str, Option<&str>)]) -> Self {
        Self {
            replies: replies
                .iter()
                .map(|(k, s, b, n)| (k.to_string(), GlRes { status: *s, body: b.to_string(), next: n.map(String::from) }))
                .collect(),
            calls: Mutex::new(vec![]),
            images: vec![],
        }
    }
    pub(crate) fn urls(&self) -> Vec<String> {
        self.calls.lock().unwrap().iter().map(|(_, u, _)| u.clone()).collect()
    }
}

impl GlHttp for FakeGl {
    fn image(&self, url: &str) -> Result<(String, Vec<u8>), String> {
        self.calls.lock().unwrap().push(("IMAGE".into(), url.into(), None));
        self.images.iter().find(|(u, _, _)| u == url).map(|(_, ct, d)| (ct.clone(), d.clone())).ok_or_else(|| GL_NOT_FOUND.to_string())
    }

    fn send(&self, method: &str, url: &str, body: Option<&Value>) -> Result<GlRes, String> {
        self.calls.lock().unwrap().push((method.into(), url.into(), body.cloned()));
        self.replies
            .iter()
            .find(|(k, _)| url.ends_with(k.as_str()) || url.contains(&format!("{k}?")))
            .map(|(_, r)| r.clone())
            .ok_or_else(|| GL_UNREACHABLE.to_string())
    }
}

#[test]
fn status_codes_become_fixed_codes() {
    for (status, body, want) in [
        (401, r#"{"message":"401 Unauthorized"}"#, GL_AUTH),
        (403, r#"{"message":"403 Forbidden"}"#, GL_FORBIDDEN),
        (404, r#"{"message":"404 Project Not Found"}"#, GL_NOT_FOUND),
    ] {
        let http = FakeGl::new(&[("/user", status, body)]);
        assert_eq!(call(&http, "GET", "https://h/api/v4/user", None), Err(want.to_string()), "{status}");
    }
}

#[test]
fn ok_that_is_not_json_means_the_host_is_not_gitlab() {
    let http = FakeGl::new(&[("/user", 200, "<html>sign in</html>")]);
    assert_eq!(get(&http, "https://h/api/v4/user"), Err(GL_NOT_GITLAB.into()));
}

#[test]
fn other_errors_use_the_server_message() {
    let http = FakeGl::new(&[("/x", 422, r#"{"message":{"title":["is too long"]}}"#), ("/y", 500, "boom")]);
    assert_eq!(get(&http, "https://h/x"), Err(r#"{"title":["is too long"]}"#.into()));
    assert_eq!(get(&http, "https://h/y"), Err("GitLab 回應 500".into()));
}

#[test]
fn empty_ok_is_null() {
    let http = FakeGl::new(&[("/x", 204, "")]);
    assert_eq!(get(&http, "https://h/x"), Ok(Value::Null));
}

#[test]
fn next_page_prefers_link_then_x_next_page() {
    let u = "https://h/api/v4/projects?membership=true&per_page=100&page=1";
    assert_eq!(next_page(u, Some(r#"<https://h/api/v4/projects?page=2>; rel="next""#), Some("9")).as_deref(), Some("https://h/api/v4/projects?page=2"));
    assert_eq!(next_page(u, None, Some("2")).as_deref(), Some("https://h/api/v4/projects?membership=true&per_page=100&page=2"));
    assert_eq!(next_page("https://h/p", None, Some("3")).as_deref(), Some("https://h/p?page=3"));
    assert_eq!(next_page(u, None, Some("")), None);
    assert_eq!(next_page(u, None, None), None);
}

#[test]
fn get_all_follows_next_on_the_same_host_only() {
    let http = FakeGl::paged(&[
        ("/p", 200, "[1,2]", Some("https://h/p2")),
        ("/p2", 200, "[3]", Some("https://evil.example/p3")),
        ("/p3", 200, "[4]", None),
    ]);
    assert_eq!(get_all(&http, "https://h/p").unwrap(), vec![Value::from(1), Value::from(2), Value::from(3)]);
    assert_eq!(http.urls(), vec!["https://h/p", "https://h/p2"]);
}

#[test]
fn connection_refused_is_unreachable_and_never_echoes_url_or_token() {
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let url = format!("http://{closed}/api/v4/user?secret=URL-SECRET");
    let r = Reqwest::new("TOKEN-SECRET".into()).send("GET", &url, None);
    assert_eq!(r, Err(GL_UNREACHABLE.into()));
}

#[test]
fn server_errors_never_echo_url_or_token() {
    let url = serve_once("HTTP/1.1 500 Internal Server Error\r\nContent-Type: text/html\r\nContent-Length: 4\r\nConnection: close\r\n\r\noops");
    let url = url.replace("/avatar", "/api/v4/user?secret=URL-SECRET");
    let e = get(&Reqwest::new("TOKEN-SECRET".into()), &url).unwrap_err();
    assert!(!e.contains("URL-SECRET") && !e.contains("TOKEN-SECRET") && !e.contains("127.0.0.1"), "{e}");
}

#[test]
fn sends_private_token_header_and_reads_x_next_page() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let seen = std::thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let mut buf = [0u8; 4096];
        let n = std::io::Read::read(&mut s, &mut buf).unwrap();
        let body = "[]";
        let res = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nx-next-page: 2\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        std::io::Write::write_all(&mut s, res.as_bytes()).unwrap();
        String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase()
    });
    let url = format!("http://{addr}/api/v4/projects?per_page=100");
    let res = Reqwest::new("glpat-abc".into()).send("GET", &url, None).unwrap();
    assert_eq!(res.next, Some(format!("http://{addr}/api/v4/projects?per_page=100&page=2")));
    assert!(seen.join().unwrap().contains("private-token: glpat-abc"));
}

fn first_request_text(listener: std::net::TcpListener, reply: String) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let mut buf = [0u8; 4096];
        let n = std::io::Read::read(&mut s, &mut buf).unwrap_or(0);
        let _ = std::io::Write::write_all(&mut s, reply.as_bytes());
        String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase()
    })
}

#[test]
fn token_is_not_sent_along_a_redirect_to_another_origin() {
    let other = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let other_addr = other.local_addr().unwrap();
    let other_saw = first_request_text(other, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}".into());
    let gitlab = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let gitlab_addr = gitlab.local_addr().unwrap();
    let redirect = format!("HTTP/1.1 302 Found\r\nLocation: http://{other_addr}/api/v4/user\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    let _gitlab = first_request_text(gitlab, redirect);

    let r = get(&Reqwest::new("glpat-secret".into()), &format!("http://{gitlab_addr}/api/v4/user"));

    if let Ok(mut s) = std::net::TcpStream::connect(other_addr) {
        let _ = std::io::Write::write_all(&mut s, b"NOBODY ELSE CAME\r\n\r\n");
    }
    let seen = other_saw.join().unwrap();
    assert!(!seen.contains("glpat-secret"), "the other origin got the token:\n{seen}");
    assert_eq!(r, Err(GL_NOT_GITLAB.into()));
}

#[test]
fn redirects_are_followed_only_within_the_same_origin() {
    let u = |s: &str| reqwest::Url::parse(s).unwrap();
    assert!(same_origin(&u("https://gl.example/api/v4/user"), &u("https://gl.example/api/v4/user/")));
    assert!(!same_origin(&u("https://gl.example/a"), &u("http://gl.example/a")));
    assert!(!same_origin(&u("https://gl.example/a"), &u("https://gl.example:8443/a")));
    assert!(!same_origin(&u("https://gl.example/a"), &u("https://sso.example/a")));
}

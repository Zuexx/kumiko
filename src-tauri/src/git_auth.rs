use crate::gitlab::{is_under, origin_of, parse_gitlab_remote, GlHost};
use std::sync::OnceLock;

pub struct Cred {
    pub user: String,
    pub token: String,
}

pub trait CredSource: Send + Sync {
    fn github(&self) -> Option<Result<Cred, String>>;
    fn ado(&self, org: &str) -> Option<Cred>;
    fn gitlab_hosts(&self) -> Vec<GlHost> {
        Vec::new()
    }
    fn gitlab(&self, _host: &str) -> Option<Cred> {
        None
    }
}

static SOURCE: OnceLock<Box<dyn CredSource>> = OnceLock::new();

pub fn set_source(src: Box<dyn CredSource>) {
    let _ = SOURCE.set(src);
}

pub fn source() -> Option<&'static dyn CredSource> {
    SOURCE.get().map(|b| b.as_ref())
}

enum Kind {
    Github,
    Ado(String),
    Gitlab(String),
}

fn https_host_and_path(url: &str) -> Option<(String, &str)> {
    let u = url.trim();
    let rest = u.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &u[8..])?;
    let (hostpart, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
    let host = host.strip_suffix(":443").unwrap_or(host).to_ascii_lowercase();
    Some((host, path))
}

pub(crate) fn is_https_github(url: &str) -> bool {
    https_host_and_path(url).is_some_and(|(h, _)| h == "github.com")
}

fn credential_target_kind_and_use_http_path(url: &str, gitlab: &[GlHost]) -> Option<(String, Kind, bool)> {
    let u = url.trim();
    if let Some(h) = gitlab.iter().filter(|h| is_under(u, &h.base)).max_by_key(|h| h.base.len()) {
        return Some((origin_of(u)?, Kind::Gitlab(h.base.clone()), false));
    }
    let (host, path) = https_host_and_path(u)?;
    if host == "github.com" {
        return Some(("https://github.com".into(), Kind::Github, false));
    }
    let id = crate::ado::parse_ado_remote(u)?;
    if host == "dev.azure.com" {
        let org = path.split('/').next().filter(|s| !s.is_empty())?;
        Some((format!("https://dev.azure.com/{org}"), Kind::Ado(id.org), true))
    } else if host.ends_with(".visualstudio.com") {
        Some((format!("https://{host}"), Kind::Ado(id.org), false))
    } else {
        None
    }
}

pub fn env_for(urls: &[String], src: &dyn CredSource) -> Vec<(String, String)> {
    let mut seen: Vec<String> = Vec::new();
    let mut cfg: Vec<(String, String)> = Vec::new();
    let mut creds: Vec<(String, String)> = Vec::new();
    let mut groups = 0usize;
    let gitlab = src.gitlab_hosts();
    let push = |cfg: &mut Vec<(String, String)>, k: String, v: String| {
        let i = cfg.len() / 2;
        cfg.push((format!("GIT_CONFIG_KEY_{i}"), k));
        cfg.push((format!("GIT_CONFIG_VALUE_{i}"), v));
    };
    for url in urls {
        let Some((target, kind, use_path)) = credential_target_kind_and_use_http_path(url, &gitlab) else { continue };
        if seen.contains(&target) {
            continue;
        }
        let cred = match &kind {
            Kind::Github => src.github(),
            Kind::Ado(org) => src.ado(org).map(Ok),
            Kind::Gitlab(host) => src.gitlab(host).map(Ok),
        };
        let Some(cred) = cred else { continue };
        seen.push(target.clone());
        let Ok(cred) = cred else {
            push(&mut cfg, format!("credential.{target}.helper"), String::new());
            continue;
        };
        let n = groups;
        groups += 1;
        let helper = format!(
            "!f() {{ test \"$1\" = get || exit 0; printf 'username=%s\\npassword=%s\\n' \"$KUMIKO_CRED_USER_{n}\" \"$KUMIKO_CRED_TOKEN_{n}\"; }}; f"
        );
        let mut entries = vec![
            (format!("credential.{target}.helper"), String::new()),
            (format!("credential.{target}.helper"), helper),
        ];
        if use_path {
            entries.push((format!("credential.{target}.useHttpPath"), "true".into()));
        }
        for (k, v) in entries {
            push(&mut cfg, k, v);
        }
        creds.push((format!("KUMIKO_CRED_USER_{n}"), cred.user));
        creds.push((format!("KUMIKO_CRED_TOKEN_{n}"), cred.token));
    }
    if cfg.is_empty() {
        return Vec::new();
    }
    let mut out = vec![
        ("GIT_CONFIG_COUNT".to_string(), (cfg.len() / 2).to_string()),
        ("GIT_TERMINAL_PROMPT".to_string(), "0".to_string()),
    ];
    #[cfg(windows)]
    out.push(("GCM_INTERACTIVE".to_string(), "never".to_string()));
    out.extend(cfg);
    out.extend(creds);
    out
}

pub fn looks_unreachable(stderr: &str) -> bool {
    ["Could not resolve host", "Connection refused", "timed out", "Failed to connect", "Network is unreachable", "No route to host"]
        .iter()
        .any(|k| stderr.contains(k))
}

pub fn vpn_hint(urls: &[String], hosts: &[GlHost], stderr: &str) -> Option<String> {
    if !looks_unreachable(stderr) {
        return None;
    }
    let host = urls
        .iter()
        .filter_map(|u| parse_gitlab_remote(u, hosts))
        .find(|id| hosts.iter().any(|h| h.base == id.host))?
        .host;
    Some(trf!("連不上 GitLab（{}），VPN 有開嗎？", "Can't reach GitLab ({}). Is your VPN on?", crate::gitlab::authority(&host)))
}

pub fn with_vpn_hint(repo: &str, args: &[&str], msg: String) -> String {
    let Some(src) = source() else { return msg };
    let Some(urls) = net_urls(repo, args) else { return msg };
    match vpn_hint(&urls, &src.gitlab_hosts(), &msg) {
        Some(h) => format!("{msg}\n{h}"),
        None => msg,
    }
}

pub fn net_urls(repo: &str, args: &[&str]) -> Option<Vec<String>> {
    if !matches!(args.first().copied(), Some("fetch" | "pull" | "push" | "ls-remote")) {
        return None;
    }
    let r = git2::Repository::open(repo).ok()?;
    let mut urls = Vec::new();
    for name in r.remotes().ok()?.iter().flatten().flatten() {
        if let Ok(rem) = r.find_remote(name) {
            urls.extend(rem.url().ok().map(String::from));
            urls.extend(rem.pushurl().ok().flatten().map(String::from));
        }
    }
    Some(urls)
}

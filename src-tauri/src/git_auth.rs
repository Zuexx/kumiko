//! 讓 Kumiko 自己跑的網路 git 指令帶上 Kumiko 的帳號：
//! 用 GIT_CONFIG_* 環境變數只對那一次指令加憑證協助程式，不動任何全域設定。
//! 權杖只放在 KUMIKO_CRED_* 環境變數，不進設定值、參數或錯誤訊息。

use std::sync::OnceLock;

pub struct Cred {
    pub user: String,
    pub token: String,
}

pub trait CredSource: Send + Sync {
    fn github(&self) -> Option<Cred>;
    fn ado(&self, org: &str) -> Option<Cred>;
}

static SOURCE: OnceLock<Box<dyn CredSource>> = OnceLock::new();

#[allow(dead_code)] // Task 2 起由 app 啟動時呼叫
pub fn set_source(src: Box<dyn CredSource>) {
    let _ = SOURCE.set(src);
}

pub fn source() -> Option<&'static dyn CredSource> {
    SOURCE.get().map(|b| b.as_ref())
}

enum Kind {
    Github,
    Ado(String),
}

/// (憑證目標, 種類, 是否要比對路徑)；不是支援的 https 遠端回 None
fn target_of(url: &str) -> Option<(String, Kind, bool)> {
    let u = url.trim();
    let rest = u.strip_prefix("https://")?;
    let (hostpart, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
    let host = host.split(':').next()?.to_ascii_lowercase();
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
    for url in urls {
        let Some((target, kind, use_path)) = target_of(url) else { continue };
        if seen.contains(&target) {
            continue;
        }
        let cred = match &kind {
            Kind::Github => src.github(),
            Kind::Ado(org) => src.ado(org),
        };
        let Some(cred) = cred else { continue };
        seen.push(target.clone());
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
            let i = cfg.len() / 2;
            cfg.push((format!("GIT_CONFIG_KEY_{i}"), k));
            cfg.push((format!("GIT_CONFIG_VALUE_{i}"), v));
        }
        creds.push((format!("KUMIKO_CRED_USER_{n}"), cred.user));
        creds.push((format!("KUMIKO_CRED_TOKEN_{n}"), cred.token));
    }
    if groups == 0 {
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

/// 會連網的指令：回傳所有遠端的 url 與 pushurl；其他指令回 None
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

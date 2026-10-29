//! 讓 Kumiko 自己跑的網路 git 指令帶上 Kumiko 的帳號：
//! 用 GIT_CONFIG_* 環境變數只對那一次指令加憑證協助程式，不動任何全域設定。
//! 權杖只放在 KUMIKO_CRED_* 環境變數，不進設定值、參數或錯誤訊息。

use std::sync::OnceLock;

pub struct Cred {
    pub user: String,
    pub token: String,
}

pub trait CredSource: Send + Sync {
    /// None＝沒有 GitHub 帳號；Err＝有帳號但拿不到權杖（錯誤碼）
    fn github(&self) -> Option<Result<Cred, String>>;
    fn ado(&self, org: &str) -> Option<Cred>;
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
}

/// https 網址的 (主機, 路徑)：scheme 不分大小寫，主機轉小寫、去掉帳密與 :443
fn https_host(url: &str) -> Option<(String, &str)> {
    let u = url.trim();
    let rest = u.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &u[8..])?;
    let (hostpart, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
    let host = host.strip_suffix(":443").unwrap_or(host).to_ascii_lowercase();
    Some((host, path))
}

/// https://github.com 的遠端（主機名稱完全相符）
pub(crate) fn is_https_github(url: &str) -> bool {
    https_host(url).is_some_and(|(h, _)| h == "github.com")
}

/// (憑證目標, 種類, 是否要比對路徑)；不是支援的 https 遠端回 None
fn target_of(url: &str) -> Option<(String, Kind, bool)> {
    let u = url.trim();
    let (host, path) = https_host(u)?;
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
    let push = |cfg: &mut Vec<(String, String)>, k: String, v: String| {
        let i = cfg.len() / 2;
        cfg.push((format!("GIT_CONFIG_KEY_{i}"), k));
        cfg.push((format!("GIT_CONFIG_VALUE_{i}"), v));
    };
    for url in urls {
        let Some((target, kind, use_path)) = target_of(url) else { continue };
        if seen.contains(&target) {
            continue;
        }
        let cred = match &kind {
            Kind::Github => src.github(),
            Kind::Ado(org) => src.ado(org).map(Ok),
        };
        let Some(cred) = cred else { continue };
        seen.push(target.clone());
        // 有帳號但拿不到權杖：只清掉原本的協助程式，git 直接失敗，不會改用別的身分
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

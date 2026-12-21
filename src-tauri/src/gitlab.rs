use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};

const ENCODE_ALL_BUT_UNRESERVED: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

pub const GITLAB_COM: &str = "https://gitlab.com";

#[derive(Debug, Clone, PartialEq)]
pub struct GlId {
    pub host: String,
    pub path: String,
}

impl GlId {
    pub fn api(&self, rest: &str) -> String {
        format!("{}/projects/{}{}", api_base(&self.host), enc(&self.path), rest)
    }

    pub fn web_url(&self) -> String {
        format!("{}/{}", self.host, self.path)
    }

    pub fn key(&self) -> String {
        format!("gitlab/{}/{}", authority(&self.host), self.path).to_lowercase()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct GlHost {
    pub base: String,
    pub names: Vec<String>,
}

pub fn api_base(host: &str) -> String {
    format!("{host}/api/v4")
}

pub fn enc(s: &str) -> String {
    utf8_percent_encode(s, ENCODE_ALL_BUT_UNRESERVED).to_string()
}

pub fn authority(base: &str) -> &str {
    let rest = base.split_once("://").map_or(base, |(_, rest)| rest);
    rest.split('/').next().unwrap_or(rest)
}

pub fn url_path(url: &str) -> &str {
    let u = url.trim();
    let rest = u.split_once("://").map_or(u, |(_, rest)| rest);
    let rest = rest.split(['?', '#']).next().unwrap_or(rest);
    rest.find('/').map_or("", |i| &rest[i..])
}

fn base_path(base: &str) -> &str {
    url_path(base).trim_end_matches('/')
}

pub fn is_under(url: &str, base: &str) -> bool {
    let (Some(u), Some(b)) = (origin_of(url), origin_of(base)) else { return false };
    if u != b {
        return false;
    }
    let bp = base_path(base);
    let up = url_path(url);
    bp.is_empty() || up == bp || up.strip_prefix(bp).is_some_and(|r| r.starts_with('/'))
}

pub fn host_name(base: &str) -> String {
    let a = authority(base);
    a.rsplit_once(':').filter(|(_, p)| p.chars().all(|c| c.is_ascii_digit())).map_or(a, |(h, _)| h).to_ascii_lowercase()
}

pub fn origin_of(url: &str) -> Option<String> {
    let u = url.trim();
    let scheme = ["https://", "http://"].into_iter().find(|p| u.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p)))?;
    let rest = &u[scheme.len()..];
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let auth = &rest[..end];
    let auth = auth.rsplit_once('@').map_or(auth, |(_, h)| h).to_ascii_lowercase();
    let auth = if scheme == "https://" { auth.strip_suffix(":443").map(String::from).unwrap_or(auth) } else { auth };
    (!auth.is_empty()).then(|| format!("{scheme}{auth}"))
}

fn host_and_path(url: &str) -> Option<(String, &str)> {
    let u = url.trim();
    let scheme = ["https://", "http://", "ssh://", "git://"]
        .into_iter()
        .find(|p| u.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p)));
    let (hostpart, path) = match scheme {
        Some(p) => u[p.len()..].split_once('/')?,
        None => {
            if u.contains("://") {
                return None;
            }
            u.split_once(':')?
        }
    };
    let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
    let host = if scheme.is_some() { host.split(':').next()? } else { host };
    Some((host.to_ascii_lowercase(), path))
}

fn project_path(path: &str) -> Option<String> {
    let p = path.trim_matches('/');
    let p = p.strip_suffix(".git").unwrap_or(p);
    let segs: Vec<&str> = p.split('/').collect();
    let ok = segs.len() >= 2 && segs.iter().all(|s| !s.is_empty() && *s != "-" && *s != "." && *s != "..");
    ok.then(|| p.to_string())
}

fn under_base<'a>(path: &'a str, base: &str) -> Option<&'a str> {
    let bp = base_path(base).trim_start_matches('/');
    if bp.is_empty() {
        return Some(path);
    }
    path.strip_prefix(bp)?.strip_prefix('/')
}

pub fn parse_gitlab_remote(url: &str, hosts: &[GlHost]) -> Option<GlId> {
    let (host, path) = host_and_path(url)?;
    let http = ["https://", "http://"].iter().any(|p| url.trim().get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p)));
    let mut named = hosts.iter().filter(|h| h.names.iter().any(|n| n.eq_ignore_ascii_case(&host)));
    let found = if http {
        named.filter_map(|h| Some((h, under_base(path, &h.base)?))).max_by_key(|(h, _)| base_path(&h.base).len())
    } else {
        named.next().map(|h| (h, path))
    };
    let (base, path) = match found {
        Some((h, p)) => (h.base.clone(), p),
        None if host == "gitlab.com" => (GITLAB_COM.to_string(), path),
        None => return None,
    };
    Some(GlId { host: base, path: project_path(path)? })
}

pub fn unmatched_ssh_host(url: &str, hosts: &[GlHost]) -> Option<String> {
    let u = url.trim();
    let ssh = u.get(..6).is_some_and(|p| p.eq_ignore_ascii_case("ssh://")) || !u.contains("://");
    if hosts.is_empty() || !ssh || parse_gitlab_remote(u, hosts).is_some() {
        return None;
    }
    let (host, path) = host_and_path(u)?;
    let not_a_windows_drive = host.len() > 1;
    (not_a_windows_drive && project_path(path).is_some()).then_some(host)
}

#[cfg(test)]
#[path = "gitlab_tests.rs"]
mod tests;

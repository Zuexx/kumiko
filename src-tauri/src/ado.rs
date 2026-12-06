use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};

const ENCODE_ALL_BUT_UNRESERVED: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

#[derive(Debug, Clone, PartialEq)]
pub struct AdoId {
    pub org: String,
    pub project: String,
    pub repo: String,
}

impl AdoId {
    pub fn project_seg(&self) -> String {
        enc(&self.project)
    }

    pub fn api(&self, path: &str) -> String {
        format!(
            "https://dev.azure.com/{}/{}/_apis/git/repositories/{}/{}",
            self.org,
            enc(&self.project),
            enc(&self.repo),
            path
        )
    }
}

pub fn org_url(org: &str, path: &str) -> String {
    format!("https://dev.azure.com/{org}/_apis/{path}")
}

pub fn web_pr_url(id: &AdoId, number: u64) -> String {
    format!(
        "https://dev.azure.com/{}/{}/_git/{}/pullrequest/{}",
        id.org,
        enc(&id.project),
        enc(&id.repo),
        number
    )
}

fn enc(s: &str) -> String {
    utf8_percent_encode(s, ENCODE_ALL_BUT_UNRESERVED).to_string()
}

fn decode_non_empty_segment(s: &str) -> Option<String> {
    let v = percent_decode_str(s).decode_utf8().ok()?.into_owned();
    (!v.is_empty()).then_some(v)
}

pub fn parse_ado_remote(url: &str) -> Option<AdoId> {
    let u = url.trim();
    let scheme = ["https://", "http://", "ssh://", "git://"].iter().find_map(|p| u.strip_prefix(p));
    let (host, path) = if let Some(rest) = scheme {
        let (hostpart, path) = rest.split_once('/')?;
        let host = hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h);
        (host.split(':').next()?.to_ascii_lowercase(), path)
    } else {
        let (hostpart, path) = u.split_once(':')?;
        (hostpart.rsplit_once('@').map_or(hostpart, |(_, h)| h).to_ascii_lowercase(), path)
    };
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let segs: Vec<&str> = path.split('/').collect();

    let (org, project, repo) = if host == "ssh.dev.azure.com" {
        match segs.as_slice() {
            ["v3", o, p, r] => (*o, *p, *r),
            _ => return None,
        }
    } else if host == "dev.azure.com" {
        match segs.as_slice() {
            [o, p, "_git", r] => (*o, *p, *r),
            _ => return None,
        }
    } else {
        let org = host.strip_suffix(".visualstudio.com")?;
        let rest = match segs.as_slice() {
            ["DefaultCollection", rest @ ..] => rest,
            all => all,
        };
        match rest {
            [p, "_git", r] => (org, *p, *r),
            _ => return None,
        }
    };
    Some(AdoId {
        org: decode_non_empty_segment(org)?.to_ascii_lowercase(),
        project: decode_non_empty_segment(project)?,
        repo: decode_non_empty_segment(repo)?,
    })
}

pub fn parse_connection(v: &serde_json::Value) -> Option<(String, String, String)> {
    let u = v.get("authenticatedUser")?;
    let id = u.get("id")?.as_str()?.to_string();
    let name = u.get("providerDisplayName").and_then(|x| x.as_str()).unwrap_or_default().to_string();
    let email = u
        .pointer("/properties/Account/$value")
        .and_then(|x| x.as_str())
        .unwrap_or_default()
        .to_string();
    Some((id, name, email))
}

pub fn web_repo_url(id: &AdoId) -> String {
    format!("https://dev.azure.com/{}/{}/_git/{}", id.org, enc(&id.project), enc(&id.repo))
}

pub fn avatar_url(url: &str) -> Option<reqwest::Url> {
    let raw = url.trim();
    let u = reqwest::Url::parse(raw.strip_prefix("ado:").unwrap_or(raw)).ok()?;
    let host = u.host_str()?;
    let ok = u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && (host == "dev.azure.com" || host.strip_suffix(".visualstudio.com").is_some_and(|o| !o.is_empty() && !o.contains('.')));
    ok.then_some(u)
}

pub fn avatar_org(url: &str) -> Option<String> {
    let u = avatar_url(url)?;
    let host = u.host_str()?;
    let org = if host == "dev.azure.com" {
        u.path_segments()?.next()?.to_string()
    } else {
        host.strip_suffix(".visualstudio.com")?.to_string()
    };
    (!org.is_empty()).then(|| org.to_ascii_lowercase())
}

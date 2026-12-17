use crate::accounts::{gitlab_http, Secrets};
use crate::ado_pr::{diff_files, has_commit, valid_sha};
use crate::git::git;
use crate::github::{s, CheckState, MergeWay, Person, PrCheck, PrCommit, PrDetail, PrFile, PrSummary};
use crate::gitlab::{api_base, origin_of, GlId};
use crate::gitlab_http::{get, get_all, GlHttp, AVATAR_MAX, GL_AUTH, GL_NO_ACCOUNT, GL_UNREACHABLE};
use crate::pr::ForgeResult;
use crate::pr_thread::{LineSide, PrThread, ThreadComment, ThreadStatus};
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

const LIST_LIMIT: usize = 50;
const PARALLEL_REQUESTS: usize = 8;
pub const GL_DIFF_PENDING: &str = "GL_DIFF_PENDING";
pub const GL_SOURCE_GONE: &str = "GL_SOURCE_GONE";

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GlRepo {
    pub host: String,
    pub path: String,
    #[specta(type = specta_typescript::Number)]
    pub project_id: u64,
    pub default_branch: String,
    pub viewer: String,
    pub viewer_name: String,
    pub web_url: String,
    pub expires: Option<String>,
    pub merge_ways: Vec<MergeWay>,
    pub remove_source_branch_after_merge: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GlDiffRefs {
    pub base_sha: String,
    pub start_sha: String,
    pub head_sha: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GlPrInfo {
    pub detailed_merge_status: String,
    pub approved_by: Vec<Person>,
    pub my_approved: bool,
    pub has_conflicts: bool,
    pub head_sha: String,
    pub diff_refs: Option<GlDiffRefs>,
    pub force_remove_source_branch: bool,
}

fn arr(v: &Value) -> &[Value] {
    v.as_array().map(|a| a.as_slice()).unwrap_or(&[])
}

pub fn merge_ways(project: &Value) -> Vec<MergeWay> {
    let main = match project["merge_method"].as_str() {
        Some("rebase_merge") => MergeWay::Semilinear,
        Some("ff") => MergeWay::Rebase,
        _ => MergeWay::Merge,
    };
    match project["squash_option"].as_str() {
        Some("never") => vec![main],
        Some("always") => vec![MergeWay::Squash],
        Some("default_on") => vec![MergeWay::Squash, main],
        _ => vec![main, MergeWay::Squash],
    }
}

pub fn parse_repo(project: &Value, id: &GlId, viewer: &str, viewer_name: &str, expires: Option<String>) -> GlRepo {
    GlRepo {
        host: id.host.clone(),
        path: id.path.clone(),
        project_id: project["id"].as_u64().unwrap_or(0),
        default_branch: Some(s(project, "default_branch")).filter(|b| !b.is_empty()).unwrap_or_else(|| "main".into()),
        viewer: viewer.into(),
        viewer_name: viewer_name.into(),
        web_url: Some(s(project, "web_url")).filter(|u| !u.is_empty()).unwrap_or_else(|| id.web_url()),
        expires,
        merge_ways: merge_ways(project),
        remove_source_branch_after_merge: project["remove_source_branch_after_merge"].as_bool().unwrap_or(false),
    }
}

pub type MakeGlHttpForToken<'a> = &'a dyn Fn(String) -> Box<dyn GlHttp>;

pub fn forge_with(dir: &Path, secrets: &dyn Secrets, mk: MakeGlHttpForToken, id: &GlId) -> Result<ForgeResult, String> {
    let host = id.host.clone();
    let Ok((account, http)) = gitlab_http(dir, secrets, &id.host, mk) else { return Ok(ForgeResult::GitlabNoAccount { host }) };
    match get(&*http, &id.api("")) {
        Ok(p) => Ok(ForgeResult::Gitlab { repo: parse_repo(&p, id, &account.username, &account.name, account.expires) }),
        Err(e) if e == GL_AUTH => Ok(ForgeResult::GitlabAuth { host }),
        Err(e) if e == GL_UNREACHABLE => Ok(ForgeResult::GitlabUnreachable { host }),
        Err(e) => Err(e),
    }
}

pub fn is_private_upload(url: &str) -> bool {
    url.contains("/uploads/") && !url.starts_with("https://gitlab.com/")
}

pub fn gl_person(v: &Value) -> Person {
    let name = Some(s(v, "name")).filter(|n| !n.is_empty()).unwrap_or_else(|| s(v, "username"));
    let url = s(v, "avatar_url");
    let avatar = if is_private_upload(&url) { format!("gl:{url}") } else { url };
    Person { login: name, avatar }
}

fn pipeline_state(status: &str) -> Option<CheckState> {
    Some(match status {
        "success" => CheckState::Ok,
        "failed" => CheckState::Bad,
        "running" | "pending" | "created" | "preparing" | "waiting_for_resource" | "waiting_for_callback" | "scheduled" => CheckState::Run,
        "canceled" | "canceling" | "skipped" | "manual" => CheckState::Skip,
        _ => return None,
    })
}

fn diff_refs(mr: &Value) -> Option<GlDiffRefs> {
    let r = &mr["diff_refs"];
    let (base, start, head) = (s(r, "base_sha"), s(r, "start_sha"), s(r, "head_sha"));
    (!base.is_empty() && !start.is_empty() && !head.is_empty()).then_some(GlDiffRefs { base_sha: base, start_sha: start, head_sha: head })
}

pub fn parse_summary(mr: &Value, approvals: &Value, viewer: &str) -> PrSummary {
    let approvers: Vec<&Value> = arr(&approvals["approved_by"]).iter().map(|a| &a["user"]).collect();
    let approved = |u: &str| approvers.iter().any(|a| s(a, "username") == u);
    let has_conflicts = mr["has_conflicts"].as_bool().unwrap_or(false);
    PrSummary {
        number: mr["iid"].as_u64().unwrap_or(0),
        title: s(mr, "title"),
        url: s(mr, "web_url"),
        is_draft: mr["draft"].as_bool().or(mr["work_in_progress"].as_bool()).unwrap_or(false),
        updated_at: s(mr, "updated_at"),
        author: gl_person(&mr["author"]),
        head: s(mr, "source_branch"),
        base: s(mr, "target_branch"),
        cross_repo: !mr["source_project_id"].is_null() && mr["source_project_id"] != mr["project_id"],
        review_decision: None,
        requested: arr(&mr["reviewers"]).iter().map(|r| s(r, "username")).filter(|u| !u.is_empty() && !approved(u)).collect(),
        mergeable: if has_conflicts { "CONFLICTING" } else { "MERGEABLE" }.into(),
        merge_state: s(mr, "detailed_merge_status"),
        auto_merge: mr["merge_when_pipeline_succeeds"].as_bool().unwrap_or(false),
        viewer_is_author: !viewer.is_empty() && s(&mr["author"], "username") == viewer,
        checks: mr["head_pipeline"]["status"].as_str().and_then(pipeline_state).into_iter().collect(),
        ado: None,
        gitlab: Some(GlPrInfo {
            detailed_merge_status: s(mr, "detailed_merge_status"),
            approved_by: approvers.iter().map(|a| gl_person(a)).collect(),
            my_approved: approved(viewer),
            has_conflicts,
            head_sha: s(mr, "sha"),
            diff_refs: diff_refs(mr),
            force_remove_source_branch: mr["force_remove_source_branch"].as_bool().unwrap_or(false),
        }),
    }
}

fn line_of(pos: &Value, key: &str) -> Option<u32> {
    pos[key].as_u64().map(|n| n as u32)
}

const SYSTEM_MARKS: [&str; 6] = ["**", "{-", "-}", "{+", "+}", "`"];

fn markdown_link(s: &str) -> Option<(&str, &str)> {
    let close = s.find(']')?;
    let after = s[close + 1..].strip_prefix('(')?;
    let end = after.find(')')?;
    Some((&s[1..close], &after[end + 1..]))
}

fn html_tag_len(s: &str) -> Option<usize> {
    let next = s[1..].chars().next()?;
    if !(next.is_ascii_alphabetic() || next == '/') {
        return None;
    }
    s.find('>').map(|i| i + 1)
}

pub fn system_text(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(c) = rest.chars().next() {
        if let Some(mark) = SYSTEM_MARKS.iter().find(|m| rest.starts_with(**m)) {
            rest = &rest[mark.len()..];
        } else if let Some((text, after)) = Some(rest).filter(|r| r.starts_with('[')).and_then(markdown_link) {
            out.push_str(&system_text(text));
            rest = after;
        } else if let Some(len) = Some(rest).filter(|r| r.starts_with('<')).and_then(html_tag_len) {
            out.push(' ');
            rest = &rest[len..];
        } else {
            out.push(c);
            rest = &rest[c.len_utf8()..];
        }
    }
    let decoded = out.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn parse_threads(discussions: &[Value]) -> Vec<PrThread> {
    discussions
        .iter()
        .filter_map(|d| {
            let notes = arr(&d["notes"]);
            let first = notes.first()?;
            let system = first["system"].as_bool().unwrap_or(false);
            let resolvable: Vec<&Value> = notes.iter().filter(|n| n["resolvable"].as_bool().unwrap_or(false)).collect();
            let resolved = !resolvable.is_empty() && resolvable.iter().all(|n| n["resolved"].as_bool().unwrap_or(false));
            let pos = notes.iter().map(|n| &n["position"]).find(|p| p.is_object()).filter(|_| !system);
            let (path, side, start, end) = match pos {
                Some(p) => {
                    let (side, key) = if line_of(p, "new_line").is_some() { (LineSide::New, "new_line") } else { (LineSide::Old, "old_line") };
                    let end = line_of(p, key);
                    let start = line_of(&p["line_range"]["start"], key).filter(|s| end.is_some_and(|e| *s <= e)).or(end);
                    let path = Some(s(p, "new_path")).filter(|x| !x.is_empty()).or_else(|| Some(s(p, "old_path")).filter(|x| !x.is_empty()));
                    (path, end.map(|_| side), start, end)
                }
                None => (None, None, None, None),
            };
            Some(PrThread {
                id: s(d, "id"),
                status: if resolved { ThreadStatus::Resolved } else { ThreadStatus::Active },
                resolvable: !resolvable.is_empty(),
                system,
                path,
                side,
                start,
                end,
                comments: notes
                    .iter()
                    .map(|n| ThreadComment { id: n["id"].as_u64().unwrap_or(0), author: gl_person(&n["author"]), body: if system { system_text(&s(n, "body")) } else { s(n, "body") }, at: s(n, "created_at") })
                    .collect(),
            })
        })
        .collect()
}

pub fn parse_commits(commits: &[Value]) -> Vec<PrCommit> {
    commits
        .iter()
        .map(|c| PrCommit {
            oid: s(c, "id"),
            headline: s(c, "title"),
            author: Person { login: s(c, "author_name"), avatar: String::new() },
        })
        .collect()
}

pub fn parse_jobs(jobs: &[Value]) -> Vec<PrCheck> {
    let mut out: Vec<PrCheck> = jobs
        .iter()
        .map(|j| {
            let failed_but_allowed = j["status"].as_str() == Some("failed") && j["allow_failure"].as_bool() == Some(true);
            PrCheck {
                name: s(j, "name"),
                state: if failed_but_allowed { CheckState::Skip } else { j["status"].as_str().and_then(pipeline_state).unwrap_or(CheckState::Skip) },
                started_at: j["started_at"].as_str().map(String::from),
                completed_at: j["finished_at"].as_str().map(String::from),
                url: j["web_url"].as_str().map(String::from),
                run_id: j["id"].as_u64(),
            }
        })
        .collect();
    out.sort_by_key(|c| c.run_id);
    out
}

fn mr_url(id: &GlId, iid: u64) -> String {
    id.api(&format!("/merge_requests/{iid}"))
}

fn approvals_or_empty_when_forbidden(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<Value, String> {
    match get(http, &format!("{}/approvals", mr_url(id, iid))) {
        Err(e) if e == crate::gitlab_http::GL_FORBIDDEN || e == crate::gitlab_http::GL_NOT_FOUND => Ok(Value::Null),
        r => r,
    }
}

fn summary_of(http: &dyn GlHttp, id: &GlId, iid: u64, viewer: &str) -> Result<PrSummary, String> {
    let mr = get(http, &mr_url(id, iid))?;
    let approvals = approvals_or_empty_when_forbidden(http, id, iid)?;
    Ok(parse_summary(&mr, &approvals, viewer))
}

pub fn list_with(http: &dyn GlHttp, id: &GlId, viewer: &str) -> Result<Vec<PrSummary>, String> {
    let list = get(http, &id.api(&format!("/merge_requests?state=opened&order_by=updated_at&per_page={LIST_LIMIT}")))?;
    let iids: Vec<u64> = arr(&list).iter().filter_map(|m| m["iid"].as_u64()).take(LIST_LIMIT).collect();
    let mut out = Vec::with_capacity(iids.len());
    let mut first_skipped = None;
    for chunk in iids.chunks(PARALLEL_REQUESTS) {
        let results: Vec<Result<PrSummary, String>> = std::thread::scope(|sc| {
            let handles: Vec<_> = chunk.iter().map(|&iid| sc.spawn(move || summary_of(http, id, iid, viewer))).collect();
            handles.into_iter().map(|h| h.join().unwrap_or_else(|_| Err(crate::gitlab_http::GL_NET.into()))).collect()
        });
        for r in results {
            match r {
                Ok(pr) => out.push(pr),
                Err(e) if fails_the_whole_list(&e) => return Err(e),
                Err(e) => {
                    first_skipped.get_or_insert(e);
                }
            }
        }
    }
    match first_skipped {
        Some(e) if out.is_empty() => Err(e),
        _ => Ok(out),
    }
}

fn fails_the_whole_list(e: &str) -> bool {
    [GL_AUTH, GL_UNREACHABLE, crate::gitlab_http::GL_NET].contains(&e)
}

pub fn detail_with(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<PrDetail, String> {
    let mr = get(http, &mr_url(id, iid))?;
    let discussions = get_all(http, &format!("{}/discussions?per_page=100", mr_url(id, iid)))?;
    let commits = get_all(http, &format!("{}/commits?per_page=100", mr_url(id, iid)))?;
    let pipeline = &mr["head_pipeline"];
    let checks = match (pipeline["project_id"].as_u64(), pipeline["id"].as_u64()) {
        (Some(project), Some(p)) => parse_jobs(&get_all(http, &format!("{}/projects/{project}/pipelines/{p}/jobs?per_page=100", api_base(&id.host)))?),
        _ => vec![],
    };
    Ok(PrDetail {
        body: s(&mr, "description"),
        created_at: s(&mr, "created_at"),
        comments: vec![],
        reviews: vec![],
        commits: parse_commits(&commits),
        checks,
        threads: parse_threads(&discussions),
    })
}

pub fn mr_head_ref(iid: u64) -> String {
    format!("refs/kumiko/mr/{iid}")
}

pub(crate) fn local_files(repo: &str, remote: &str, iid: u64, refs: &GlDiffRefs) -> Result<Vec<PrFile>, String> {
    if !valid_sha(&refs.base_sha) || !valid_sha(&refs.head_sha) {
        return Err(GL_DIFF_PENDING.into());
    }
    if !has_commit(repo, &refs.head_sha) || !has_commit(repo, &refs.base_sha) {
        let spec = format!("+refs/merge-requests/{iid}/head:{}", mr_head_ref(iid));
        git(repo, &["fetch", "--quiet", "--no-tags", remote, "--", &spec])?;
        if !has_commit(repo, &refs.head_sha) || !has_commit(repo, &refs.base_sha) {
            return Err(GL_SOURCE_GONE.into());
        }
    }
    diff_files(repo, &refs.base_sha, &refs.head_sha)
}

pub fn files_with(http: &dyn GlHttp, repo: &str, remote: &str, id: &GlId, iid: u64) -> Result<Vec<PrFile>, String> {
    let mr = get(http, &mr_url(id, iid))?;
    let refs = diff_refs(&mr).ok_or(GL_DIFF_PENDING)?;
    local_files(repo, remote, iid, &refs)
}

pub fn avatar_host<'a>(url: &str, hosts: &'a [String]) -> Option<&'a String> {
    let u = url.strip_prefix("gl:").unwrap_or(url);
    if !is_private_upload(u) {
        return None;
    }
    let origin = origin_of(u)?;
    hosts.iter().find(|h| **h == origin)
}

pub fn avatar_with(http: &dyn GlHttp, url: &str) -> Result<String, String> {
    let (ct, data) = http.image(url.strip_prefix("gl:").unwrap_or(url))?;
    let ct = ct.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if !ct.starts_with("image/") {
        return Err(GL_AUTH.into());
    }
    if data.len() > AVATAR_MAX {
        return Err(tr!("頭像檔案太大", "Avatar file is too large").into());
    }
    Ok(format!("data:{ct};base64,{}", base64::engine::general_purpose::STANDARD.encode(data)))
}

pub fn avatar_for(dir: &Path, secrets: &dyn Secrets, mk: MakeGlHttpForToken, url: &str) -> Result<String, String> {
    let hosts: Vec<String> = crate::accounts::gitlab_hosts(dir).into_iter().map(|h| h.base).collect();
    let host = avatar_host(url, &hosts).ok_or(tr!("不是 GitLab 的網址", "Not a GitLab URL"))?;
    let (_, http) = gitlab_http(dir, secrets, host, mk).map_err(|_| GL_NO_ACCOUNT.to_string())?;
    avatar_with(&*http, url)
}

pub fn find_template(root: &Path) -> Option<String> {
    if let Ok(rd) = std::fs::read_dir(root.join(".gitlab").join("merge_request_templates")) {
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().eq_ignore_ascii_case("default.md") && e.path().is_file()
                && let Ok(t) = std::fs::read_to_string(e.path()) {
                return Some(t);
            }
        }
    }
    crate::pr::find_template(root)
}

#[cfg(test)]
#[path = "gitlab_pr_tests.rs"]
mod tests;

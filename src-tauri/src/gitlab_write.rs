use crate::ado_pr::{fetch_and_switch, valid_ref, valid_sha, PersonHit};
use crate::git::git;
use crate::github::{s, ReviewKind};
use crate::gitlab::{enc, GlId};
use crate::gitlab_http::{call, check, get, GlHttp};
use crate::gitlab_pr::{local_files, GlDiffRefs};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::time::Duration;

pub const DIFF_REFS_TRIES: usize = 5;
pub const DIFF_REFS_PAUSE: Duration = Duration::from_secs(1);
const PEOPLE_LIMIT: usize = 20;

fn mr(id: &GlId, iid: u64, rest: &str) -> String {
    id.api(&format!("/merge_requests/{iid}{rest}"))
}

fn send(http: &dyn GlHttp, method: &str, url: &str, body: Option<&Value>) -> Result<Value, String> {
    call(http, method, url, body).map(|(v, _)| v)
}

fn note(body: &str) -> Value {
    json!({ "body": body })
}

pub fn comment_with(http: &dyn GlHttp, id: &GlId, iid: u64, body: &str) -> Result<(), String> {
    send(http, "POST", &mr(id, iid, "/notes"), Some(&note(body))).map(|_| ())
}

fn discussion(thread: &str) -> Result<&str, String> {
    if thread.is_empty() || !thread.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(tr!("留言串的編號不正確", "Invalid thread id").into());
    }
    Ok(thread)
}

pub fn thread_reply_with(http: &dyn GlHttp, id: &GlId, iid: u64, thread: &str, body: &str) -> Result<(), String> {
    let t = discussion(thread)?;
    send(http, "POST", &mr(id, iid, &format!("/discussions/{t}/notes")), Some(&note(body))).map(|_| ())
}

pub fn thread_status_with(http: &dyn GlHttp, id: &GlId, iid: u64, thread: &str, resolved: bool) -> Result<(), String> {
    let t = discussion(thread)?;
    send(http, "PUT", &mr(id, iid, &format!("/discussions/{t}?resolved={resolved}")), None).map(|_| ())
}

pub(crate) fn head_moved() -> String {
    tr!("MR 剛有新的提交，重新整理看過再試一次", "The MR just got new commits; refresh, review them, and try again").into()
}

fn send_expecting_head(http: &dyn GlHttp, method: &str, url: &str, body: &Value) -> Result<Value, String> {
    let res = http.send(method, url, Some(body))?;
    if res.status == 409 {
        return Err(head_moved());
    }
    check(res).map(|(v, _)| v)
}

struct MyApproval {
    approved: bool,
    can_approve: bool,
}

fn my_approval(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<MyApproval, String> {
    let a = get(http, &mr(id, iid, "/approvals"))?;
    Ok(MyApproval { approved: a["user_has_approved"].as_bool().unwrap_or(false), can_approve: a["user_can_approve"].as_bool().unwrap_or(false) })
}

pub fn review_with(http: &dyn GlHttp, id: &GlId, iid: u64, kind: ReviewKind, body: &str, seen_head: Option<&str>) -> Result<(), String> {
    let text = body.trim();
    match kind {
        ReviewKind::RequestChanges => Err(tr!("GitLab 沒有「要求修改」，請用留言說明", "GitLab has no \"request changes\"; leave a comment instead").into()),
        ReviewKind::Comment => comment_with(http, id, iid, text),
        ReviewKind::Approve => {
            let sha = seen_head.filter(|h| valid_sha(h)).ok_or_else(head_moved)?;
            let me = my_approval(http, id, iid)?;
            if !me.approved {
                if !me.can_approve {
                    return Err(tr!("GitLab 不讓你核准這個 MR（可能已經不是審查者，或專案不允許）", "GitLab won't let you approve this MR (you may not be an eligible approver)").into());
                }
                send_expecting_head(http, "POST", &mr(id, iid, "/approve"), &json!({ "sha": sha }))?;
            }
            if text.is_empty() { Ok(()) } else { comment_with(http, id, iid, text) }
        }
    }
}

pub fn unapprove_with(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<(), String> {
    if !my_approval(http, id, iid)?.approved {
        return Ok(());
    }
    send(http, "POST", &mr(id, iid, "/unapprove"), None).map(|_| ())
}

pub fn merge_with(http: &dyn GlHttp, id: &GlId, iid: u64, way: &str, auto: bool, expect_head: Option<&str>) -> Result<(), String> {
    if expect_head.is_some_and(|h| !valid_sha(h)) {
        return Err(head_moved());
    }
    let current = get(http, &mr(id, iid, ""))?;
    let mut body = json!({
        "squash": way == "squash",
        "should_remove_source_branch": current["force_remove_source_branch"].as_bool().unwrap_or(false),
    });
    if let Some(h) = expect_head {
        body["sha"] = json!(h);
    }
    if auto {
        body["auto_merge"] = json!(true);
    }
    send_expecting_head(http, "PUT", &mr(id, iid, "/merge"), &body).map(|_| ())
}

pub fn disable_auto_with(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<(), String> {
    send(http, "POST", &mr(id, iid, "/cancel_merge_when_pipeline_succeeds"), None).map(|_| ())
}

pub fn strip_draft(title: &str) -> String {
    let mut t = title.trim_start();
    loop {
        let lower = t.to_ascii_lowercase();
        let Some(p) = ["[draft]", "(draft)", "draft:"].into_iter().find(|p| lower.starts_with(p)) else { break };
        t = t[p.len()..].trim_start();
    }
    t.to_string()
}

pub fn ready_with(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<(), String> {
    let title = s(&get(http, &mr(id, iid, ""))?, "title");
    send(http, "PUT", &mr(id, iid, ""), Some(&json!({ "title": strip_draft(&title) }))).map(|_| ())
}

pub fn rebase_with(http: &dyn GlHttp, id: &GlId, iid: u64) -> Result<(), String> {
    send(http, "PUT", &mr(id, iid, "/rebase"), None).map(|_| ())
}

pub fn rerun_with(http: &dyn GlHttp, id: &GlId, jobs: &[u64]) -> Result<(), String> {
    for job in crate::gh_pr::each_run_once(jobs) {
        send(http, "POST", &id.api(&format!("/jobs/{job}/retry")), None)?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn create_with(http: &dyn GlHttp, id: &GlId, head: &str, base: &str, title: &str, body: &str, draft: bool, reviewers: &[String]) -> Result<u64, String> {
    let reviewer_ids = reviewers
        .iter()
        .map(|r| r.parse::<u64>().map_err(|_| tr!("審查者不正確", "Invalid reviewer").to_string()))
        .collect::<Result<Vec<u64>, String>>()?;
    let project = get(http, &id.api(""))?;
    let title = if draft { format!("Draft: {}", strip_draft(title)) } else { title.to_string() };
    let data = json!({
        "source_branch": head,
        "target_branch": base,
        "title": title,
        "description": body,
        "reviewer_ids": reviewer_ids,
        "remove_source_branch": project["remove_source_branch_after_merge"].as_bool().unwrap_or(false),
    });
    let res = send(http, "POST", &id.api("/merge_requests"), Some(&data))?;
    res["iid"].as_u64().ok_or_else(|| tr!("建立了 MR，但看不懂伺服器的回應", "The MR was created, but the server response couldn't be read").to_string())
}

pub fn search_people_with(http: &dyn GlHttp, id: &GlId, query: &str) -> Result<Vec<PersonHit>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let found = send(http, "GET", &id.api(&format!("/members/all?query={}&per_page={PEOPLE_LIMIT}", enc(q))), None)?;
    Ok(found
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or(&[])
        .iter()
        .filter(|u| u["state"].as_str().is_none_or(|st| st == "active"))
        .filter_map(|u| {
            let username = s(u, "username");
            let name = Some(s(u, "name")).filter(|n| !n.is_empty()).unwrap_or_else(|| username.clone());
            Some(PersonHit { id: u["id"].as_u64()?.to_string(), name, email: format!("@{username}") })
        })
        .collect())
}

pub fn sha1_hex(text: &str) -> String {
    Sha1::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Ctx,
    Add,
    Del,
}

#[derive(Clone, Copy, Debug)]
struct Line {
    kind: Kind,
    old: u32,
    new: u32,
    hunk: usize,
}

fn hunk_start(header: &str) -> Option<(u32, u32)> {
    let rest = header.strip_prefix("@@ -")?;
    let (old, rest) = rest.split_once(" +")?;
    let new = rest.split_once(" @@")?.0;
    let first = |r: &str| r.split(',').next()?.parse::<u32>().ok();
    Some((first(old)?, first(new)?))
}

fn diff_lines(patch: &str) -> Vec<Line> {
    let mut out = vec![];
    let (mut old, mut new, mut hunk) = (0, 0, 0);
    for l in patch.lines() {
        if let Some((o, n)) = hunk_start(l) {
            (old, new) = (o, n);
            hunk += 1;
            continue;
        }
        let kind = match l.as_bytes().first() {
            Some(b' ') => Kind::Ctx,
            None if hunk > 0 => Kind::Ctx,
            Some(b'+') => Kind::Add,
            Some(b'-') => Kind::Del,
            _ => continue,
        };
        out.push(Line { kind, old, new, hunk });
        match kind {
            Kind::Ctx => (old, new) = (old + 1, new + 1),
            Kind::Add => new += 1,
            Kind::Del => old += 1,
        }
    }
    out
}

fn bad_line() -> String {
    tr!("留言的行號不在這次的差異裡，重新整理後再試一次", "That line isn't in this diff; refresh and try again").into()
}

fn find(lines: &[Line], side: &str, n: u32) -> Option<Line> {
    lines.iter().copied().find(|l| match side {
        "new" => l.kind != Kind::Del && l.new == n,
        _ => l.kind == Kind::Del && l.old == n,
    })
}

fn line_ref(path: &str, l: Line) -> Value {
    let kind = match l.kind {
        Kind::Ctx => Value::Null,
        Kind::Add => json!("new"),
        Kind::Del => json!("old"),
    };
    let old = if l.kind == Kind::Add { Value::Null } else { json!(l.old) };
    let new = if l.kind == Kind::Del { Value::Null } else { json!(l.new) };
    json!({ "line_code": format!("{}_{}_{}", sha1_hex(path), l.old, l.new), "type": kind, "old_line": old, "new_line": new })
}

pub fn line_position(patch: &str, old_path: &str, new_path: &str, refs: &GlDiffRefs, side: &str, start: u32, end: u32) -> Result<Value, String> {
    if side != "new" && side != "old" {
        return Err(tr!("留言的位置不正確", "Invalid comment position").into());
    }
    if start == 0 || end < start {
        return Err(tr!("留言的行號不正確", "Invalid comment line number").into());
    }
    let lines = diff_lines(patch);
    let last = find(&lines, side, end).ok_or_else(bad_line)?;
    let first = find(&lines, side, start).ok_or_else(bad_line)?;
    if first.hunk != last.hunk {
        return Err(tr!("選取的行跨過了沒有改動的區段，請分開留言", "The selection spans an unchanged gap; comment on each part separately").into());
    }
    let mut p = json!({
        "position_type": "text",
        "base_sha": refs.base_sha,
        "start_sha": refs.start_sha,
        "head_sha": refs.head_sha,
        "old_path": old_path,
        "new_path": new_path,
    });
    if last.kind != Kind::Add {
        p["old_line"] = json!(last.old);
    }
    if last.kind != Kind::Del {
        p["new_line"] = json!(last.new);
    }
    if start != end {
        p["line_range"] = json!({ "start": line_ref(new_path, first), "end": line_ref(new_path, last) });
    }
    Ok(p)
}

fn diff_refs_when_ready(http: &dyn GlHttp, id: &GlId, iid: u64, pause: Duration) -> Result<GlDiffRefs, String> {
    for i in 0..DIFF_REFS_TRIES {
        if i > 0 {
            std::thread::sleep(pause);
        }
        let m = get(http, &mr(id, iid, ""))?;
        let r = &m["diff_refs"];
        let refs = GlDiffRefs { base_sha: s(r, "base_sha"), start_sha: s(r, "start_sha"), head_sha: s(r, "head_sha") };
        if [&refs.base_sha, &refs.start_sha, &refs.head_sha].iter().all(|x| valid_sha(x)) {
            return Ok(refs);
        }
    }
    Err(tr!("GitLab 還在計算這個 MR 的差異，等一下再留言", "GitLab is still computing this MR's diff; try commenting again in a moment").into())
}

fn renamed_from(repo: &str, refs: &GlDiffRefs, path: &str) -> Result<String, String> {
    let raw = git(repo, &["diff", "--no-color", "--no-ext-diff", "-M", "--name-status", "-z", &refs.base_sha, &refs.head_sha])?;
    let mut it = raw.split('\0').filter(|t| !t.is_empty());
    while let Some(code) = it.next() {
        let first = it.next().unwrap_or("");
        if code.starts_with('R') || code.starts_with('C') {
            if it.next() == Some(path) {
                return Ok(first.to_string());
            }
        } else if first == path {
            break;
        }
    }
    Ok(path.to_string())
}

#[allow(clippy::too_many_arguments)]
pub fn line_comment_with(
    http: &dyn GlHttp,
    repo: &str,
    remote: &str,
    id: &GlId,
    iid: u64,
    path: &str,
    side: &str,
    start: u32,
    end: u32,
    body: &str,
    pause: Duration,
) -> Result<(), String> {
    let refs = diff_refs_when_ready(http, id, iid, pause)?;
    let files = local_files(repo, remote, iid, &refs)?;
    let patch = files.iter().find(|f| f.path == path).and_then(|f| f.patch.clone()).ok_or_else(bad_line)?;
    let old_path = renamed_from(repo, &refs, path)?;
    let position = line_position(&patch, &old_path, path, &refs, side, start, end)?;
    send(http, "POST", &mr(id, iid, "/discussions"), Some(&json!({ "body": body, "position": position }))).map(|_| ())
}

pub fn checkout_with(http: &dyn GlHttp, repo: &str, remote: &str, id: &GlId, iid: u64) -> Result<(), String> {
    let m = get(http, &mr(id, iid, ""))?;
    if !m["source_project_id"].is_null() && m["source_project_id"] != m["project_id"] {
        return Err(tr!("這個 MR 來自分叉的專案，還不能在本機取出，請在瀏覽器查看", "This MR comes from a fork and can't be checked out locally yet; view it in the browser").into());
    }
    let branch = s(&m, "source_branch");
    if branch.is_empty() || branch.starts_with('-') || !valid_ref(&format!("refs/heads/{branch}")) {
        return Err(tr!("GitLab 回傳的分支名稱不正確", "GitLab returned an invalid branch name").into());
    }
    fetch_and_switch(repo, remote, &branch)
}

#[cfg(test)]
#[path = "gitlab_write_tests.rs"]
mod tests;

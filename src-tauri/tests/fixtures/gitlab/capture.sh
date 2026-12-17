#!/usr/bin/env bash
set -euo pipefail
OUT="$(cd "$(dirname "$0")" && pwd)"
STATE="${KUMIKO_GITLAB_STATE:-$HOME/.kumiko-gitlab}"
B=http://localhost:8929/api/v4
tok() { jq -r ".$1" "$STATE/tokens.json"; }
ALICE="$(tok alice)"
BOB="$(tok bob)"
ROOT="$(tok root)"

api() {
  local who="$1" method="$2" url="$3" data="${4-}" tmp code
  tmp="$(mktemp)"
  if [ -n "$data" ]; then
    code=$(curl -s -o "$tmp" -w '%{http_code}' -H "PRIVATE-TOKEN: $who" -H 'Content-Type: application/json' -X "$method" --data "$data" "$B$url")
  else
    code=$(curl -s -o "$tmp" -w '%{http_code}' -H "PRIVATE-TOKEN: $who" -X "$method" "$B$url")
  fi
  if [[ "$code" != 2* ]]; then echo "HTTP $code $method $url" >&2; head -c 600 "$tmp" >&2; echo >&2; rm -f "$tmp"; return 1; fi
  cat "$tmp"; rm -f "$tmp"
}
save() { jq 'walk(if type == "object" and has("runners_token") then .runners_token = "REDACTED" else . end)' > "$OUT/$1"; }

uid() { api "$ROOT" GET "/users?username=$1" | jq -r '.[0].id'; }
group_id() { api "$ROOT" GET "/groups/$(jq -rn --arg p "$1" '$p|@uri')" 2>/dev/null | jq -r .id || true; }

G="$(group_id acme)"
if [ -z "$G" ] || [ "$G" = null ]; then
  G="$(api "$ROOT" POST /groups '{"name":"acme","path":"acme"}' | jq -r .id)"
  api "$ROOT" POST "/groups/$G/members" "{\"user_id\":$(uid alice),\"access_level\":50}" >/dev/null
  api "$ROOT" POST "/groups/$G/members" "{\"user_id\":$(uid bob),\"access_level\":30}" >/dev/null
fi
SG="$(group_id acme/platform)"
if [ -z "$SG" ] || [ "$SG" = null ]; then
  SG="$(api "$ROOT" POST /groups "{\"name\":\"platform\",\"path\":\"platform\",\"parent_id\":$G}" | jq -r .id)"
fi

P=acme%2Fplatform%2Fweb
if api "$ALICE" GET "/projects/$P" >/dev/null 2>&1; then
  api "$ALICE" DELETE "/projects/$P" >/dev/null
  for _ in $(seq 1 30); do api "$ALICE" GET "/projects/$P" >/dev/null 2>&1 || break; sleep 2; done
  api "$ROOT" DELETE "/projects/$P?permanently_remove=true&full_path=acme/platform/web" >/dev/null 2>&1 || true
  sleep 3
fi
api "$ALICE" POST /projects "{\"name\":\"web\",\"path\":\"web\",\"namespace_id\":$SG,\"initialize_with_readme\":true,\"default_branch\":\"main\"}" >/dev/null
api "$ALICE" PUT "/projects/$P" '{"only_allow_merge_if_all_discussions_are_resolved":true,"remove_source_branch_after_merge":true}' >/dev/null

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git -c credential.helper= clone -q "http://alice:$ALICE@localhost:8929/acme/platform/web.git" "$WORK/web"
cd "$WORK/web"
git config user.name "Alice Chen"
git config user.email alice@example.test
printf 'line one\nline two\nline three\nline four\nline five\nline six\nline seven\nline eight\nline nine\nline ten\n' > app.txt
cat > .gitlab-ci.yml <<'YML'
test:
  script:
    - echo ok
lint:
  script:
    - echo "lint 失敗"
    - exit 1
YML
git add app.txt .gitlab-ci.yml && git commit -qm "加 app.txt" && git push -q -o ci.skip origin main
git checkout -qb feature/greet
sed -i.bak 's/line six/line SIX changed/; s/line eight/line 8/' app.txt && rm app.txt.bak
printf 'hello\n' > hello.txt
git add -A && git commit -qm "改問候"
printf 'more\n' >> hello.txt && git commit -qam "再改一點"
git push -q -u origin feature/greet
git checkout -q main && git checkout -qb feature/draft
printf 'wip\n' > wip.txt && git add -A && git commit -qm "還在做" && git push -q -u origin feature/draft
git checkout -q main && git checkout -qb feature/conflict
sed -i.bak 's/line one/line ONE from branch/' app.txt && rm app.txt.bak
git commit -qam "分支改第一行" && git push -q -u origin feature/conflict
git checkout -q main
sed -i.bak 's/line one/line ONE from main/' app.txt && rm app.txt.bak
git commit -qam "main 改第一行" && git push -q origin main
cd "$OUT"

BOB_ID="$(uid bob)"
MR1="$(api "$ALICE" POST "/projects/$P/merge_requests" "{\"source_branch\":\"feature/greet\",\"target_branch\":\"main\",\"title\":\"改問候\",\"description\":\"## 內容\\n- 改第二行\\n- 加 hello.txt\",\"reviewer_ids\":[$BOB_ID],\"remove_source_branch\":true}" | jq -r .iid)"
MR2="$(api "$ALICE" POST "/projects/$P/merge_requests" '{"source_branch":"feature/draft","target_branch":"main","title":"Draft: 還在做"}' | jq -r .iid)"
MR3="$(api "$ALICE" POST "/projects/$P/merge_requests" '{"source_branch":"feature/conflict","target_branch":"main","title":"會衝突"}' | jq -r .iid)"

for _ in $(seq 1 30); do
  REFS="$(api "$ALICE" GET "/projects/$P/merge_requests/$MR1" | jq -c .diff_refs)"
  [ "$(jq -r '.head_sha // empty' <<<"$REFS")" != "" ] && [ "$(jq -r '.start_sha // empty' <<<"$REFS")" != "" ] && break; sleep 2
done
BASE="$(jq -r .base_sha <<<"$REFS")"; START="$(jq -r .start_sha <<<"$REFS")"; HEAD="$(jq -r .head_sha <<<"$REFS")"
pos() { jq -nc --arg b "$BASE" --arg s "$START" --arg h "$HEAD" --argjson extra "$1" '{position_type:"text",base_sha:$b,start_sha:$s,head_sha:$h} + $extra'; }

api "$ALICE" POST "/projects/$P/merge_requests/$MR1/notes" '{"body":"一般留言：請幫忙看"}' >/dev/null
D_NEW="$(api "$BOB" POST "/projects/$P/merge_requests/$MR1/discussions" "$(jq -nc --argjson p "$(pos '{"old_path":"app.txt","new_path":"app.txt","new_line":6}')" '{body:"新增的這行要大寫嗎？",position:$p}')" | jq -r .id)"
api "$BOB" POST "/projects/$P/merge_requests/$MR1/discussions" "$(jq -nc --argjson p "$(pos '{"old_path":"app.txt","new_path":"app.txt","old_line":8}')" '{body:"刪掉的這行是故意的？",position:$p}')" >/dev/null
api "$BOB" POST "/projects/$P/merge_requests/$MR1/discussions" "$(jq -nc --argjson p "$(pos '{"old_path":"app.txt","new_path":"app.txt","old_line":7,"new_line":7}')" '{body:"前後文的行也能留言",position:$p}')" >/dev/null
api "$BOB" POST "/projects/$P/merge_requests/$MR1/discussions" "$(jq -nc --argjson p "$(pos '{"old_path":"hello.txt","new_path":"hello.txt","new_line":2,"line_range":{"start":{"line_code":"","type":"new","new_line":1},"end":{"line_code":"","type":"new","new_line":2}}}')" '{body:"多行留言",position:$p}')" >/dev/null 2>&1 || echo "多行留言格式不對，略過" >&2
api "$ALICE" POST "/projects/$P/merge_requests/$MR1/discussions/$D_NEW/notes" '{"body":"不用，維持原樣"}' >/dev/null
D_RES="$(api "$BOB" POST "/projects/$P/merge_requests/$MR1/discussions" '{"body":"這串會被標成已解決"}' | jq -r .id)"
api "$ALICE" PUT "/projects/$P/merge_requests/$MR1/discussions/$D_RES?resolved=true" >/dev/null
api "$BOB" POST "/projects/$P/merge_requests/$MR1/approve" >/dev/null

for _ in $(seq 1 90); do
  PST="$(api "$ALICE" GET "/projects/$P/merge_requests/$MR1" | jq -r '.head_pipeline.status // "none"')"
  case "$PST" in success|failed|canceled) break ;; esac; sleep 2
done
[ "$PST" = failed ] || { echo "!${MR1} 的 pipeline 沒有失敗（$PST），runner 有起來嗎？" >&2; exit 1; }
PIPE="$(api "$ALICE" GET "/projects/$P/merge_requests/$MR1" | jq -r .head_pipeline.id)"

for _ in $(seq 1 30); do
  st="$(api "$ALICE" GET "/projects/$P/merge_requests/$MR3" | jq -r .detailed_merge_status)"
  [ "$st" != checking ] && [ "$st" != unchecked ] && [ "$st" != preparing ] && break; sleep 2
done

api "$ALICE" GET /user | save user.json
api "$ALICE" GET /personal_access_tokens/self | save token-self.json
api "$ALICE" GET "/projects/$P" | save project.json
api "$ALICE" GET "/projects?membership=true&simple=true&per_page=100&order_by=last_activity_at" | save projects.json
api "$ALICE" GET "/projects/$P/merge_requests?state=opened&per_page=100" | save mr-list.json
api "$ALICE" GET "/projects/$P/merge_requests/$MR1" | save mr.json
api "$ALICE" GET "/projects/$P/merge_requests/$MR2" | save mr-draft.json
api "$ALICE" GET "/projects/$P/merge_requests/$MR3" | save mr-conflict.json
api "$ALICE" GET "/projects/$P/merge_requests/$MR1/approvals" | save approvals.json
api "$ALICE" GET "/projects/$P/merge_requests/$MR1/discussions?per_page=100" | save discussions.json
api "$ALICE" GET "/projects/$P/merge_requests/$MR1/commits?per_page=100" | save commits.json
api "$ALICE" GET "/projects/$P/members/all?query=bo&per_page=20" | save members-search.json
api "$ALICE" GET "/projects/$P/pipelines/$PIPE/jobs?per_page=100" | save jobs.json
curl -s -H "PRIVATE-TOKEN: glpat-invalid" "$B/user" | save error-401.json
echo "MR：!${MR1}（一般）!${MR2}（草稿）!${MR3}（衝突）；fixture 存在 $OUT"

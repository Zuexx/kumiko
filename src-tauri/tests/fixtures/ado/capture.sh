#!/usr/bin/env bash
# 用法：capture.sh <組織>
# 在測試組織建立專案 kumiko-test / 儲存庫 web / 示範 PR，並把真實回應存成去識別的 fixture。
# 權杖只放在變數裡，經 curl 的 -u 傳出，不輸出、不寫檔。
set -euo pipefail
ORG="${1:?用法：capture.sh <組織>}"
OUT="$(cd "$(dirname "$0")" && pwd)"
PAT="$(security find-generic-password -s dev.zuexx.kumiko -a "ado:$ORG" -w)"
B="https://dev.azure.com/$ORG"
PROJ=kumiko
REPO=kumiko
ZERO=0000000000000000000000000000000000000000

# api METHOD URL [JSON 內容]；回應印到 stdout，非 2xx 就失敗
api() {
  local method="$1" url="$2" data="${3-}" tmp code
  tmp="$(mktemp)"
  if [ -n "$data" ]; then
    code=$(curl -s -o "$tmp" -w '%{http_code}' -u ":$PAT" -X "$method" -H 'Content-Type: application/json' --data "$data" "$url")
  else
    code=$(curl -s -o "$tmp" -w '%{http_code}' -u ":$PAT" -X "$method" "$url")
  fi
  if [[ "$code" != 2* ]]; then echo "HTTP $code $method $url" >&2; head -c 600 "$tmp" >&2; rm -f "$tmp"; return 1; fi
  cat "$tmp"; rm -f "$tmp"
}

CONN="$(api GET "$B/_apis/connectionData")"
ME_ID="$(jq -r .authenticatedUser.id <<<"$CONN")"
ME_NAME="$(jq -r .authenticatedUser.providerDisplayName <<<"$CONN")"
ME_PUID="$(grep -oiE '[0-9a-f]{16}@Live\.com' <<<"$CONN" | head -1 | sed 's/@.*//' || true)"
ME_MAIL="$(jq -r '.authenticatedUser.properties.Account["$value"] // empty' <<<"$CONN")"

# 專案
PID="$(api GET "$B/_apis/projects?api-version=7.1" | jq -r --arg n "$PROJ" '.value[]|select(.name==$n)|.id')"
if [ -z "$PID" ]; then
  echo "建立專案 $PROJ ..."
  OPURL="$(api POST "$B/_apis/projects?api-version=7.1" "{\"name\":\"$PROJ\",\"description\":\"Kumiko 測試\",\"capabilities\":{\"versioncontrol\":{\"sourceControlType\":\"Git\"},\"processTemplate\":{\"templateTypeId\":\"adcc42ab-9882-485e-a3ed-7678f01f66bc\"}}}" | jq -r .url)"
  for _ in $(seq 1 40); do
    st="$(api GET "$OPURL" | jq -r .status)"; [ "$st" = succeeded ] && break
    [ "$st" = failed ] && { echo "專案建立失敗" >&2; exit 1; }; sleep 3
  done
  PID="$(api GET "$B/_apis/projects?api-version=7.1" | jq -r --arg n "$PROJ" '.value[]|select(.name==$n)|.id')"
fi
P="$B/$PROJ/_apis"

# 儲存庫
RID="$(api GET "$P/git/repositories?api-version=7.1" | jq -r --arg n "$REPO" '.value[]|select(.name==$n)|.id')"
if [ -z "$RID" ]; then
  RID="$(api POST "$P/git/repositories?api-version=7.1" "{\"name\":\"$REPO\",\"project\":{\"id\":\"$PID\"}}" | jq -r .id)"
fi
G="$P/git/repositories/$RID"

ref_id() { api GET "$G/refs?filter=heads/$1&api-version=7.1" | jq -r --arg r "refs/heads/$1" '.value[]|select(.name==$r)|.objectId'; }

# push BRANCH OLDID PARENTID(可空) 訊息 changes-json
push() {
  local branch="$1" old="$2" parent="$3" msg="$4" changes="$5" parents="[]"
  [ -n "$parent" ] && parents="[\"$parent\"]"
  api POST "$G/pushes?api-version=7.1" "$(jq -nc --arg b "refs/heads/$branch" --arg o "$old" --arg m "$msg" --argjson p "$parents" --argjson c "$changes" \
    '{refUpdates:[{name:$b,oldObjectId:$o}],commits:[{comment:$m,parents:$p,changes:$c}]}')" >/dev/null
}
add() { jq -nc --arg p "$1" --arg c "$2" '{changeType:"add",item:{path:$p},newContent:{content:$c,contentType:"rawtext"}}'; }

MAIN="$(ref_id main)"
if [ -z "$MAIN" ]; then
  C="[$(add /README.md $'# web\n示範儲存庫\n'),$(add /src/app.js $'function main() {\n  console.log("hello");\n  return 1;\n}\n'),$(add /src/old.txt $'to be deleted\n'),$(add /docs/guide.md $'# Guide\nsome text\n')]"
  push main "$ZERO" "" "初始提交" "$C"
  MAIN="$(ref_id main)"
fi

if [ -z "$(ref_id feature/demo)" ]; then
  C="[$(jq -nc '{changeType:"edit",item:{path:"/src/app.js"},newContent:{content:"function main() {\n  console.log(\"hello world\");\n  const x = 2;\n  return x;\n}\n",contentType:"rawtext"}}'),$(add /src/new.js $'export const n = 1;\n'),{\"changeType\":\"delete\",\"item\":{\"path\":\"/src/old.txt\"}},{\"changeType\":\"rename\",\"sourceServerItem\":\"/docs/guide.md\",\"item\":{\"path\":\"/docs/manual.md\"}}]"
  push feature/demo "$ZERO" "$MAIN" "示範變更" "$C"
fi
if [ -z "$(ref_id feature/draft)" ]; then
  push feature/draft "$ZERO" "$MAIN" "草稿變更" "[$(add /draft.txt $'draft\n')]"
fi

# PR（已存在就重用）
prid() { api GET "$G/pullrequests?searchCriteria.status=all&api-version=7.1" | jq -r --arg t "$1" '[.value[]|select(.title==$t)][0].pullRequestId // empty'; }
PR="$(prid 示範\ PR)"
NEW=0
if [ -z "$PR" ]; then
  NEW=1
  PR="$(api POST "$G/pullrequests?api-version=7.1" '{"title":"示範 PR","description":"這是測試用的 PR。","sourceRefName":"refs/heads/feature/demo","targetRefName":"refs/heads/main"}' | jq -r .pullRequestId)"
fi
DRAFT="$(prid 草稿\ PR)"
if [ -z "$DRAFT" ]; then
  DRAFT="$(api POST "$G/pullrequests?api-version=7.1" '{"title":"草稿 PR","description":"草稿","isDraft":true,"sourceRefName":"refs/heads/feature/draft","targetRefName":"refs/heads/main"}' | jq -r .pullRequestId)"
fi
PRU="$G/pullrequests/$PR"
api GET "$PRU/threads?api-version=7.1" | grep -q '這個已經處理了。' || NEW=1

ITERS="$(api GET "$PRU/iterations?api-version=7.1")"
IT="$(jq '[.value[].id]|max' <<<"$ITERS")"
CHG="$(api GET "$PRU/iterations/$IT/changes?api-version=7.1")"
TID="$(jq -r '[.changeEntries[]|select(.item.path=="/src/app.js")][0].changeTrackingId' <<<"$CHG")"

if [ "$NEW" = 1 ]; then
  ctx() { # side(right|left) line
    jq -nc --arg s "$1" --argjson l "$2" --argjson t "$TID" --argjson i "$IT" \
      '({filePath:"/src/app.js"} + {($s+"FileStart"):{line:$l,offset:1},($s+"FileEnd"):{line:$l,offset:20}}) as $tc
       | {tc:$tc, pc:{iterationContext:{firstComparingIteration:$i,secondComparingIteration:$i},changeTrackingId:$t}}'
  }
  thread() { # 內容 status [ctx-json]
    local body
    if [ -n "${3-}" ]; then
      body="$(jq -nc --arg c "$1" --arg s "$2" --argjson x "$3" '{comments:[{parentCommentId:0,content:$c,commentType:"text"}],status:$s,threadContext:$x.tc,pullRequestThreadContext:$x.pc}')"
    else
      body="$(jq -nc --arg c "$1" --arg s "$2" '{comments:[{parentCommentId:0,content:$c,commentType:"text"}],status:$s}')"
    fi
    api POST "$PRU/threads?api-version=7.1" "$body"
  }
  EXIST="$(api GET "$PRU/threads?api-version=7.1" | jq -r '[.value[].comments[0].content]|join("|")')"
  has() { [[ "$EXIST" == *"$1"* ]]; }
  has "整體看起來不錯。" || thread "整體看起來不錯。" active >/dev/null
  has "這行改成" || thread "這行改成 const x = 2 是對的。" active "$(ctx right 3)" >/dev/null
  has "原本這行" || thread "原本這行為什麼要刪？" active "$(ctx left 2)" >/dev/null
  RES="$(thread "這個已經處理了。" active "$(ctx right 4)" | jq -r .id)"
  api POST "$PRU/threads/$RES/comments?api-version=7.1" '{"parentCommentId":1,"content":"好，我確認過了。","commentType":"text"}' >/dev/null
  api PATCH "$PRU/threads/$RES?api-version=7.1" '{"status":"fixed"}' >/dev/null
  api PUT "$PRU/reviewers/$ME_ID?api-version=7.1" '{"vote":-5}' >/dev/null
  api PUT "$PRU/reviewers/$ME_ID?api-version=7.1" '{"vote":10}' >/dev/null
fi

# ---- 擷取 ----
echo "$CONN" > "$OUT/connection.json"
api GET "$G/pullrequests?searchCriteria.status=active&api-version=7.1" > "$OUT/pr-list.json"
api GET "$PRU?api-version=7.1" > "$OUT/pr.json"
api GET "$PRU/threads?\$iteration=$IT&\$baseIteration=0&api-version=7.1" > "$OUT/threads.json"
echo "$ITERS" > "$OUT/iterations.json"
echo "$CHG" > "$OUT/changes.json"
api GET "$P/policy/evaluations?artifactId=vstfs:///CodeReview/CodeReviewId/$PID/$PR&api-version=7.1-preview.1" > "$OUT/policies.json"
NAME_Q="$(jq -rn --arg n "$ME_NAME" '$n|@uri')"
api GET "https://vssps.dev.azure.com/$ORG/_apis/identities?searchFilter=General&filterValue=$NAME_Q&api-version=7.1-preview.1" > "$OUT/identities.json"

# ---- 去識別 ----
export ME_NAME ME_MAIL ORG ME_PUID
[ -n "$ME_NAME" ] && [ -n "$ORG" ] || { echo "缺少姓名或組織，不能去識別" >&2; exit 1; }
for f in connection pr-list pr threads iterations changes policies identities; do
  perl -pi -e 'BEGIN{($n,$m,$o,$u)=@ENV{qw(ME_NAME ME_MAIL ORG ME_PUID)}} s/\Q$m\E/hua.chen\@contoso.com/gi if $m ne ""; s/\Q$n\E/\xe9\x99\xb3\xe5\xb0\x8f\xe8\x8f\xaf/gi; s/\Q$o\E/contoso/gi; s/\Q$u\E/0000000000000000/gi if $u ne ""' "$OUT/$f.json"
done

# ---- 檢查（不印出權杖） ----
for f in connection pr-list pr threads iterations changes policies identities; do
  python3 -I -m json.tool "$OUT/$f.json" >/dev/null || { echo "非合法 JSON：$f" >&2; exit 1; }
  if grep -qF -- "$PAT" "$OUT/$f.json"; then echo "fixture 含權杖：$f" >&2; exit 1; fi
  if grep -qiE -- "$(printf '%s' "$ORG" | sed 's/[^a-zA-Z0-9]/./g')" "$OUT/$f.json"; then echo "fixture 仍含組織名：$f" >&2; exit 1; fi
  if [ -n "$ME_MAIL" ] && grep -qiF -- "$ME_MAIL" "$OUT/$f.json"; then echo "fixture 仍含 email：$f" >&2; exit 1; fi
  if [ -n "$ME_PUID" ] && grep -qiF -- "$ME_PUID" "$OUT/$f.json"; then echo "fixture 仍含 PUID：$f" >&2; exit 1; fi
  if grep -qiF -- "$ME_NAME" "$OUT/$f.json"; then echo "fixture 仍含真實姓名：$f" >&2; exit 1; fi
done
echo "完成：PR=$PR 草稿=$DRAFT 最新 iteration=$IT"

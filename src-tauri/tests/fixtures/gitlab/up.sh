#!/usr/bin/env bash
set -euo pipefail
IMAGE=gitlab/gitlab-ce:19.6.4-ce.0
NAME=kumiko-gitlab
PORT=8929
SSH_PORT=2224
STATE="${KUMIKO_GITLAB_STATE:-$HOME/.kumiko-gitlab}"
PASS='Qv7#Lm2pX9wT4rZs'
mkdir -p "$STATE"
chmod 700 "$STATE"

if ! docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
  docker run -d --name "$NAME" --hostname localhost \
    -p "$PORT:$PORT" -p "$SSH_PORT:22" --shm-size 256m \
    -e GITLAB_ROOT_PASSWORD="$PASS" \
    -e GITLAB_OMNIBUS_CONFIG="external_url 'http://localhost:$PORT'; gitlab_rails['gitlab_shell_ssh_port']=$SSH_PORT; puma['worker_processes']=0; sidekiq['concurrency']=10; prometheus_monitoring['enable']=false; gitlab_rails['usage_ping_enabled']=false" \
    "$IMAGE" >/dev/null
fi
docker start "$NAME" >/dev/null

echo "等 GitLab 起來…"
for _ in $(seq 1 80); do
  [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "http://localhost:$PORT/users/sign_in")" = 200 ] && break
  sleep 10
done

if [ ! -s "$STATE/tokens.json" ]; then
  cat > "$STATE/seed.rb" <<RUBY
require "json"
out = {}
[["alice", "Alice Chen"], ["bob", "Bob Lin"]].each do |u, n|
  x = User.find_by_username(u)
  unless x
    x = User.new(username: u, name: n, email: "#{u}@example.test", password: "$PASS", password_confirmation: "$PASS", skip_confirmation: true)
    x.assign_personal_namespace(Organizations::Organization.default_organization)
    x.save!
  end
  out[u] = x.personal_access_tokens.create!(name: "kumiko", scopes: [:api], expires_at: 300.days.from_now).token
end
out["root"] = User.find_by_username("root").personal_access_tokens.create!(name: "kumiko", scopes: [:api, :sudo], expires_at: 300.days.from_now).token
puts "TOKENS " + out.to_json
RUBY
  docker cp "$STATE/seed.rb" "$NAME:/tmp/seed.rb"
  docker exec "$NAME" gitlab-rails runner /tmp/seed.rb 2>/dev/null | sed -n 's/^TOKENS //p' > "$STATE/tokens.json"
  chmod 600 "$STATE/tokens.json"
fi
echo "GitLab: http://localhost:$PORT  權杖：$STATE/tokens.json（alice、bob、root）"

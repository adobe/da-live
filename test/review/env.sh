#!/usr/bin/env bash
# A signed-in DA on localhost, for the AI review (.github/workflows/ai-review.yml) and for
# trying a change by hand. Run it in a da-live tree; it serves that tree with `aem up`.
#
# Once per machine it starts the backend, which both trees of a review share:
#   - da-admin and da-collab, cloned from main and run with `wrangler dev` on their local
#     ports (8787 and 4711, which `?da-admin=local&da-collab=local` points da-live at),
#   - s3rver as da-admin's bucket, and mock-ims.mjs as IMS,
#   - seed.mjs's test content in the org `review`, site `site`.
# Then, for this tree:
#   - `aem up` on REVIEW_PORT,
#   - with REVIEW_CDP, ims-route.mjs, which signs that browser in as the mock IMS user.
#
#   REVIEW_PORT     port for this tree (3000)
#   REVIEW_CDP      DevTools endpoint of the browser to sign in (none: sign in by hand)
#   REVIEW_ENV_DIR  where the url, notes and logs of this tree go (a new temp dir)
#   DA_STACK_DIR    where the backend lives ($RUNNER_TEMP/da-stack, or a new temp dir)
#   DA_ADMIN_REF, DA_COLLAB_REF  branch or tag of da-admin and da-collab (main)
#
# Locally, with a browser started with --remote-debugging-port=9222:
#   REVIEW_CDP=http://127.0.0.1:9222 bash test/review/env.sh
set -eo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
port=${REVIEW_PORT:-3000}
envdir=${REVIEW_ENV_DIR:-$(mktemp -d)}
stack=${DA_STACK_DIR:-${RUNNER_TEMP:+$RUNNER_TEMP/da-stack}}
stack=${stack:-$(mktemp -d)}
mkdir -p "$envdir" "$stack/logs"

export WRANGLER_SEND_METRICS=false
export REVIEW_USER=reviewer@example.com TOKEN_FILE=$stack/token

# da-admin and da-collab run from main, as they deploy; DA_ADMIN_REF and DA_COLLAB_REF
# pick another branch or tag.
ref() { if [ "$1" = da-admin ]; then echo "${DA_ADMIN_REF:-main}"; else echo "${DA_COLLAB_REF:-main}"; fi; }
up() { curl -s -o /dev/null --max-time 2 "$1"; }
wait_for() {
  for _ in $(seq 120); do up "$1" && return 0; sleep 1; done
  echo "$1 didn't answer; logs in $stack/logs" >&2
  return 1
}

if ! { [ -s "$stack/token" ] && up http://127.0.0.1:9999/ims/keys; }; then
  pids=
  for repo in da-admin da-collab; do
    [ -d "$stack/$repo" ] || git clone -q --depth 1 --branch "$(ref "$repo")" \
      "https://github.com/adobe/$repo.git" "$stack/$repo"
    (cd "$stack/$repo" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error \
      > "$stack/logs/$repo-install.log" 2>&1) &
    pids="$pids $!"
  done
  for pid in $pids; do
    wait "$pid" || { echo "npm ci failed; logs in $stack/logs" >&2; exit 1; }
  done

  cat > "$stack/da-admin/.dev.vars" <<'EOF'
S3_DEF_URL=http://localhost:4569
S3_ACCESS_KEY_ID=S3RVER
S3_SECRET_ACCESS_KEY=S3RVER
S3_FORCE_PATH_STYLE=true
IMS_ORIGIN=http://localhost:9999
EOF
  mkdir -p "$stack/s3/aem-content-stage"

  nohup node "$here/mock-ims.mjs" > "$stack/logs/ims.log" 2>&1 &
  (cd "$stack/da-admin" \
    && nohup ./node_modules/.bin/s3rver -d "$stack/s3" -a 127.0.0.1 -p 4569 > "$stack/logs/s3.log" 2>&1 &)
  (cd "$stack/da-admin" \
    && nohup ./node_modules/.bin/wrangler dev -e dev --ip 127.0.0.1 --port 8787 --inspector-port 9230 \
      > "$stack/logs/da-admin.log" 2>&1 &)
  (cd "$stack/da-collab" \
    && nohup ./node_modules/.bin/wrangler dev -e dev src/edge.js --ip 127.0.0.1 --port 4711 \
      --inspector-port 9231 > "$stack/logs/da-collab.log" 2>&1 &)

  wait_for http://127.0.0.1:9999/ims/keys
  wait_for http://127.0.0.1:8787/
  wait_for http://127.0.0.1:4711/
  DA_ADMIN=http://127.0.0.1:8787 node "$here/seed.mjs" > "$stack/logs/seed.log" 2>&1
fi

nohup npx -y @adobe/aem-cli@16 up --no-open --port "$port" \
  --url https://main--da-live--adobe.aem.page > "$envdir/server.log" 2>&1 &
if [ -n "$REVIEW_CDP" ]; then
  REVIEW_CDP=$REVIEW_CDP nohup node "$here/ims-route.mjs" > "$envdir/ims-route.log" 2>&1 &
  for _ in $(seq 20); do grep -q answering "$envdir/ims-route.log" && break; sleep 0.5; done
fi

commit() { git -C "$stack/$1" log -1 --format='%h (%cs, %s)'; }
echo "http://localhost:$port/?da-admin=local&da-collab=local#/review/site" > "$envdir/url"
cat > "$envdir/notes.md" <<EOF
DA runs signed in, against a local backend: \`aem up\` serves this tree on port $port, and
da-admin (http://localhost:8787) and da-collab (ws://localhost:4711) run with
\`wrangler dev\`, with s3rver as storage. da-admin is at $(commit da-admin),
da-collab at $(commit da-collab). The browser is signed in as
$REVIEW_USER through a mock IMS (test/review/mock-ims.mjs, ims-route.mjs), so the
browse view, the editor, sheets and the config editor work on real requests. The
\`?da-admin=local&da-collab=local\` of the first URL is kept in this origin's
localStorage. Shared code still comes from da-nx main (\`?nx=<branch>\` for a branch).

Content (test/review/seed.mjs) is in the org \`review\`, site \`site\`: \`index\`, \`about\`,
\`blog/first-post\`, \`blog/second-post\`, the sheet \`placeholders\`, and the org and site
configuration, which give $REVIEW_USER write access to everything. The head and the base
share this backend, so what one changes, the other sees. The access token is in
$stack/token for curl (\`Authorization: Bearer ...\`). Logs: server.log and
ims-route.log next to these notes, the backend's in $stack/logs.
EOF

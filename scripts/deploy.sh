#!/usr/bin/env bash
# Deploy a release tag on the VPS. Run by .github/workflows/deploy.yml over SSH,
# or by hand from the app directory as a fallback:
#
#   bash scripts/deploy.sh v1.1.0
#
# Steps: check out the tag, install, check, build the front-end beside the live
# one, swap it in, restart the API, and wait for /api/health to report the new
# version. If any step fails, the previous release is put back (code, API
# dependencies, front-end build) and the API is restarted on it.
# No `set -E`: the ERR trap must fire once, in this shell, when a ( cd … )
# step fails, not inside the subshell from the wrong directory.
set -euo pipefail

TAG="${1:?usage: deploy.sh <vX.Y.Z> [app_dir] [pm2_name] [health_url]}"
APP_DIR="${2:-/var/www/embr3-iis-monitoring}"
PM2_NAME="${3:-embr3-iis-api}"
HEALTH_URL="${4:-http://127.0.0.1:5100/api/health}"
VERSION="${TAG#v}"
STATE_DIR="$HOME/.embr3-iis-deploy" # lock + history, kept outside the repo

log() { printf '\n==> %s\n' "$*"; }

cd "$APP_DIR"
mkdir -p "$STATE_DIR"

# One deploy at a time (CI and a manual run must not interleave).
exec 9>"$STATE_DIR/deploy.lock"
flock -n 9 || { echo "Another deploy is running on this server." >&2; exit 1; }

PREV_SHA=$(git rev-parse HEAD)
PREV_DESC=$(git describe --tags --always 2>/dev/null || echo "$PREV_SHA")
log "Deploying $TAG (currently on $PREV_DESC)"

# Lockfiles can be left modified by older `npm install` runs; they are
# regenerated from the repo, so reset them. Any other local edit to a tracked
# file stops the deploy rather than being thrown away.
git checkout --quiet -- server/package-lock.json front-end/package-lock.json 2>/dev/null || true
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Tracked files were edited on the server; commit or revert them first:" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

git fetch --quiet --force --prune --tags origin
TARGET_SHA=$(git rev-parse --verify --quiet "refs/tags/$TAG^{commit}") \
  || { echo "Tag $TAG not found on origin." >&2; exit 1; }

SWAPPED=0
RESTARTED=0
DONE=0
rollback() {
  [ "$DONE" = 1 ] && return
  trap - ERR
  log "Deploy of $TAG failed; restoring $PREV_DESC"
  git checkout --quiet --force "$PREV_SHA" || true
  (cd server && npm ci --omit=dev --no-audit --no-fund) || true
  if [ "$SWAPPED" = 1 ] && [ -d front-end/dist.prev ]; then
    rm -rf front-end/dist && mv front-end/dist.prev front-end/dist
  fi
  rm -rf front-end/dist.next
  if [ "$RESTARTED" = 1 ]; then pm2 restart "$PM2_NAME" --update-env || true; fi
  echo "$(date -Is) FAILED $TAG, restored $PREV_DESC" >> "$STATE_DIR/history.log"
  exit 1
}
trap rollback ERR

log "Checking out $TAG ($TARGET_SHA)"
git checkout --quiet --force "$TARGET_SHA"

log "API: install and check"
(cd server && npm ci --omit=dev --no-audit --no-fund && npm run check)

log "Front-end: install and build (live site keeps serving the old build)"
# Uses front-end/.env.production on this server (not in git).
(cd front-end && npm ci --no-audit --no-fund && npm run build -- --outDir dist.next --emptyOutDir)

log "Front-end: swap in the new build"
rm -rf front-end/dist.prev
[ -d front-end/dist ] && mv front-end/dist front-end/dist.prev
mv front-end/dist.next front-end/dist
SWAPPED=1

log "API: restart $PM2_NAME"
pm2 restart "$PM2_NAME" --update-env
RESTARTED=1

log "Waiting for $HEALTH_URL to report $VERSION"
healthy=0
for _ in $(seq 1 60); do
  body=$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
  # Releases before v1.1.0 do not report a version; "status: ok" is enough
  # for those (a rollback to v1.0.0 must still pass).
  if printf '%s' "$body" | grep -q '"status":"ok"' \
    && { printf '%s' "$body" | grep -q "\"version\":\"$VERSION\"" \
         || ! printf '%s' "$body" | grep -q '"version"'; }; then
    healthy=1
    break
  fi
  sleep 2
done
if [ "$healthy" != 1 ]; then
  echo "API did not become healthy on $VERSION. Last response: ${body:-<none>}" >&2
  pm2 logs "$PM2_NAME" --lines 40 --nostream >&2 || true
  false # triggers rollback
fi

DONE=1
pm2 save >/dev/null
echo "$(date -Is) OK $TAG ($TARGET_SHA), previous $PREV_DESC" >> "$STATE_DIR/history.log"
log "Deployed $TAG: $body"

#!/bin/bash
# Deploy one commit of master that has passed CI:  redeploy.sh <full commit sha>
# Runs on the server, called by the webhook (see README.md). It never touches the database.
set -euo pipefail

REPO="${REPO:-/var/www/html/brainspell2}"
APP="${APP:-brainspell-parse}"
STATE="${STATE:-$HOME/.brainspell-deployed}"   # last commit deployed completely

main() {
  local sha="${1:-}"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "not a commit sha: '$sha'" >&2; exit 2; }

  exec 9>"$STATE.lock"
  flock 9   # one deploy at a time

  cd "$REPO"
  # explicit refspec: git 1.8.3 does not update origin/master otherwise
  git fetch --quiet origin +refs/heads/master:refs/remotes/origin/master
  git merge-base --is-ancestor "$sha" origin/master || { echo "$sha is not on origin/master" >&2; exit 3; }
  if git merge-base --is-ancestor "$sha" HEAD && [[ "$sha" != "$(git rev-parse HEAD)" ]]; then
    echo "$sha is older than the checkout, nothing to do"
    return
  fi

  # compare with the last complete deploy, so that a failed one is finished by the next
  local old
  old="$(cat "$STATE" 2>/dev/null || git rev-parse HEAD)"
  git merge --ff-only --quiet "$sha"
  [[ -e "$STATE" ]] || echo "$old" > "$STATE"

  local dir
  for dir in client server; do
    if ! git diff --quiet "$old" "$sha" -- "$dir/package.json" "$dir/package-lock.json"; then
      echo "installing $dir dependencies"
      (cd "$dir" && npm ci --only=production)
    fi
  done

  # client files are served from the checkout; only server changes need a restart
  # (no ':!' pathspec: the server's git 1.8.3 does not have it)
  if [[ -n "$(git diff --name-only "$old" "$sha" -- server | grep -v '^server/test/' || true)" ]]; then
    echo "restarting $APP"
    pm2 restart "$APP"
  fi

  if ! git diff --quiet "$old" "$sha" -- server/schema.js server/scripts; then
    echo "NOTE: server/schema.js or server/scripts changed; database steps are manual"
  fi

  echo "$sha" > "$STATE"
  echo "deployed $sha"
}

main "$@"

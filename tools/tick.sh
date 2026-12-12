#!/usr/bin/env bash
# The runner: one long job that does the site's timed work itself, because GitHub starts scheduled jobs of this
# repository only a few times a day. See .github/workflows/tick.yml (it starts the next runner when this one ends).
#   every minute      the Telegram bot of the watched streams (tools/watch.mjs)
#   every 10 minutes  IMS rain gauges and stations, radar sums corrected by them, "rain that fell" per flood point
#   every hour        the forecast files (tools/wx_cache.mjs), a little of the radar archive, and the newest IMS
#                     COSMO-IL run (tools/cosmo_fetch.py, only when the IMS_USER / IMS_PASS secrets are set)
set -u
END=$((SECONDS + ${TICK_SECONDS:-19200}))
REPO="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
git config user.name "runner-bot"; git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

branch_get() {   # branch_get BRANCH DIR
  rm -rf "$2"; mkdir -p "$2"
  if git ls-remote --exit-code origin "refs/heads/$1" >/dev/null 2>&1; then
    git fetch -q --depth=1 origin "$1" && git --work-tree="$2" checkout FETCH_HEAD -- . && git reset -q
  fi
}
branch_put() {   # branch_put BRANCH DIR MESSAGE   (one commit, replaced each time)
  ( cd "$2" && rm -rf .git && git init -q -b "$1" && git config user.name "runner-bot" && git config user.email "41898282+github-actions[bot]@users.noreply.github.com" \
    && git add -A && git commit -q -m "$3" && git push -q -f "$REPO" "$1"; rm -rf .git )
}

branch_get radar-data rd
n=0
while [ $SECONDS -lt $END ]; do
  t0=$SECONDS
  git pull -q --rebase origin main || true                      # new code and the bot's own state
  if [ $((n % 10)) -eq 0 ]; then
    python3 tools/gauges.py rd || true
    timeout 420 python3 tools/radar.py rd update || true
    [ $((n % 60)) -eq 30 ] && { timeout 200 python3 tools/radar.py rd backfill 2 150 || true; }
    branch_put radar-data rd "Radar rain maps and rain gauges" || true
    WATCH_RADAR=1
  else
    WATCH_RADAR=0
  fi
  if [ -n "${TG_TOKEN:-}" ]; then
    WATCH_RADAR=$WATCH_RADAR timeout 120 node tools/watch.mjs || true
    git add data/watch.json 2>/dev/null; [ -f data/watch_state.enc ] && git add data/watch_state.enc
    git diff --cached --quiet || { git commit -q -m "Stream watch update" && git pull -q --rebase origin main && git push -q origin HEAD:main; } || true
  fi
  if [ $((n % 60)) -eq 5 ]; then
    branch_get wx-data wx
    timeout 900 node tools/wx_cache.mjs wx; ok=$?
    if [ -n "${IMS_USER:-}" ] && [ -n "${IMS_PASS:-}" ]; then
      timeout 600 python3 tools/cosmo_fetch.py wx/cosmo.json && ok=0
    fi
    [ $ok -eq 0 ] && { branch_put wx-data wx "Forecast files" || true; }
    rm -rf wx
  fi
  n=$((n + 1))
  left=$((60 - (SECONDS - t0))); [ $left -gt 0 ] && sleep $left
done

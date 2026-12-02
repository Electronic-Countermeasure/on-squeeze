#!/bin/bash
# Started by "On Squeeze.app". Builds if needed, serves the dashboard, opens it
# in its own Chrome window, and stops the server when that window closes.
set -um
cd "$(dirname "$0")/.."

PORT="${PORT:-3000}"
URL="http://127.0.0.1:$PORT"
STATE="$HOME/Library/Application Support/OnSqueeze"
PROFILE="$STATE/chrome-$PORT/"   # trailing slash: keeps port 3000 from matching a 30000 profile
PIDFILE="$STATE/server-$PORT.pid"
LOG="$HOME/Library/Logs/OnSqueeze.log"

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -x "$CHROME" ] || CHROME="$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

mkdir -p "$STATE" "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
echo "--- $(date) launch (port $PORT)"

die() {
  echo "FATAL: $1"
  osascript -e 'on run {m}' -e 'display alert "On Squeeze" message m giving up after 120' -e 'end run' -- "$1" >/dev/null 2>&1
  exit 1
}

# Is the dashboard itself answering on this port, or something unrelated?
dashboard_up() { curl -sf --max-time 5 "$URL/" | grep -q "On Squeeze — crypto"; }

# Chrome processes belonging to our own profile, so a normal Chrome is never counted.
window_open() { pgrep -f -- "user-data-dir=$PROFILE" >/dev/null; }

# `next start` serves whatever build it started with and never re-reads the source,
# so this has to gate REUSE as well as start. It used to gate start alone, which let
# one long-lived server pin the app to its build: a server started on 26 Aug was
# still answering on 31 Aug, every launch in between said "reusing", and five days
# of changes never reached the dashboard.
# .DS_Store is pruned because Finder rewrites it whenever the owner opens src/ or
# public/, which would read as changed code on every launch. The config files are
# listed because a build reads them too: adding a dependency changes package-lock.json
# and nothing else, and that used to cost one skipped rebuild — now it would reuse a
# server built without the dependency.
build_stale() {
  # -type f because `src` and `public` are start points themselves: pruning the file
  # is not enough, since CREATING or deleting .DS_Store bumps the parent directory's
  # mtime and find then prints the bare directory. The cost is that changes visible
  # only in a directory's own mtime stop counting — deleting, renaming or moving a
  # source file, none of which touch the file's own timestamp. All three force an
  # edit to whatever imports the file, and that edit is caught.
  [ ! -f .next/BUILD_ID ] || [ -n "$(find src public package.json package-lock.json next.config.ts tsconfig.json postcss.config.mjs eslint.config.mjs -name .DS_Store -prune -o -type f -newer .next/BUILD_ID -print 2>/dev/null | head -1)" ]
}

# The process LISTENING on the port. Bare `lsof -ti tcp:PORT` also returns clients —
# a Chrome helper with a closed connection shows up there — and this answer decides
# what gets killed.
listener_pid() { lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null; }

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -x "$CHROME" ] || die "Google Chrome is not installed."
command -v npm >/dev/null || die "Node.js was not found. Install it and try again."

server=""
if dashboard_up; then
  # Take ownership only of a server this launcher started and that still holds the port,
  # so a hand-run dev server is never shut down and a recycled pid is never killed.
  pid="$(cat "$PIDFILE" 2>/dev/null || true)"
  [ -n "$pid" ] && listener_pid | grep -qx "$pid" && server="$pid"

  if ! build_stale; then
    echo "reusing dashboard on $PORT (owned: ${server:-no})"
  elif [ -n "$server" ]; then
    echo "build is older than the code; replacing our server ($server)"
    kill -TERM -"$server" 2>/dev/null || kill -TERM "$server" 2>/dev/null
    # Waits on the listener rather than on dashboard_up, whose curl can burn 5s a turn.
    for _ in $(seq 1 40); do [ -z "$(listener_pid)" ] && break; sleep 0.5; done
    [ -n "$(listener_pid)" ] && die "The out-of-date server on port $PORT would not stop. Details in $LOG"
    # Only once it is actually gone: clearing it earlier would make the next launch
    # read its own server as someone else's.
    rm -f "$PIDFILE"
    server=""
  else
    # Not ours to replace, and refusing to launch would be worse than a stale page.
    # `npm run dev` defaults to this port and serves current code regardless, so it
    # reads as stale here within seconds of an edit while being the freshest thing
    # on the machine.
    echo "build is older than the code, but the server on $PORT is not ours — reusing it"
  fi
fi

if ! dashboard_up; then
  if curl -sf -o /dev/null --max-time 5 "$URL/"; then
    die "Port $PORT is already in use by something that isn't the dashboard. Close it and try again."
  fi
  if build_stale; then
    echo "building..."
    npm run build || die "Build failed. Details in $LOG"
  fi
  node_modules/.bin/next start -p "$PORT" -H 127.0.0.1 &
  server=$!
  echo "$server" >"$PIDFILE"
  for _ in $(seq 1 60); do
    dashboard_up && break
    kill -0 "$server" 2>/dev/null || die "The dashboard server stopped while starting. Details in $LOG"
    sleep 0.5
  done
  dashboard_up || die "The dashboard did not answer on $URL. Details in $LOG"
fi

stop_server() {
  if [ -n "$server" ]; then
    # `set -m` gives the server its own process group, so this stops its children too.
    kill -TERM -"$server" 2>/dev/null || kill -TERM "$server" 2>/dev/null
    # Only if it is still ours: a launcher that started after us may own it now.
    [ "$(cat "$PIDFILE" 2>/dev/null)" = "$server" ] && rm -f "$PIDFILE"
  fi
}

# Chrome either stays in the foreground until its window closes or hands the window to a
# background process and returns at once — both happen. So watch for our profile's processes
# appearing (proof a window really opened) and then disappearing, rather than trusting either.
flag="$STATE/.window-$PORT"; rm -f "$flag"
( while :; do window_open && { : >"$flag"; break; }; sleep 0.5; done ) &
watcher=$!

"$CHROME" --app="$URL" --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check >/dev/null 2>&1
chrome_rc=$?
for _ in $(seq 1 60); do [ -e "$flag" ] && break; sleep 0.5; done
kill "$watcher" 2>/dev/null
[ -e "$flag" ] || { stop_server; die "Chrome did not open the dashboard window (Chrome exited $chrome_rc). Details in $LOG"; }
rm -f "$flag"

while window_open; do sleep 2; done

stop_server
echo "--- $(date) exit"
exit 0

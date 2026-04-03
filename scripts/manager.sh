#!/usr/bin/env bash
# openmemory-manager.sh — lifecycle management for the OpenMemory MCP server
# Usage: manager.sh {start|stop|restart|status}

set -euo pipefail

OPENMEMORY_PORT="${OPENMEMORY_PORT:-8080}"
OPENMEMORY_DIR="${OPENMEMORY_DIR:-$HOME/.openmemory}"
PID_FILE="$OPENMEMORY_DIR/server.pid"
LOG_FILE="$OPENMEMORY_DIR/server.log"
REF_FILE="$OPENMEMORY_DIR/refcount"

# Resolve the server script relative to this file's location
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_SCRIPT="$SCRIPT_DIR/../server/index.js"

_ensure_dir() {
  mkdir -p "$OPENMEMORY_DIR"
}

_is_running() {
  if [[ ! -f "$PID_FILE" ]]; then return 1; fi
  local pid
  pid=$(cat "$PID_FILE")
  kill -0 "$pid" 2>/dev/null
}

_start() {
  _ensure_dir
  if _is_running; then
    echo "[openmemory] Already running (pid $(cat "$PID_FILE"))"
    return 0
  fi
  echo "[openmemory] Starting server..."
  OPENMEMORY_PORT="$OPENMEMORY_PORT" nohup node "$SERVER_SCRIPT" \
    >> "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  # Wait up to 3s for the server to be ready
  local i=0
  while (( i < 15 )); do
    if curl -sf "http://127.0.0.1:${OPENMEMORY_PORT}/health" > /dev/null 2>&1; then
      echo "[openmemory] Server ready on port $OPENMEMORY_PORT (pid $(cat "$PID_FILE"))"
      return 0
    fi
    sleep 0.2
    (( i++ )) || true
  done
  echo "[openmemory] Warning: server may not be ready yet; check $LOG_FILE"
}

_stop() {
  if ! _is_running; then
    echo "[openmemory] Not running."
    rm -f "$PID_FILE"
    return 0
  fi
  local pid
  pid=$(cat "$PID_FILE")
  echo "[openmemory] Stopping server (pid $pid)..."
  kill "$pid"
  rm -f "$PID_FILE"
  echo "[openmemory] Stopped."
}

_status() {
  if _is_running; then
    local pid
    pid=$(cat "$PID_FILE")
    echo "[openmemory] Running (pid $pid) on port $OPENMEMORY_PORT"
    curl -sf "http://127.0.0.1:${OPENMEMORY_PORT}/health" | \
      node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('[openmemory] Memories stored:',j.memories)})" 2>/dev/null || true
  else
    echo "[openmemory] Not running."
  fi
}

# ── Reference counting (for auto-start / auto-stop) ──────────────────────────

_ref_incr() {
  _ensure_dir
  local count=0
  [[ -f "$REF_FILE" ]] && count=$(cat "$REF_FILE")
  (( count++ )) || true
  echo "$count" > "$REF_FILE"
  _start
}

_ref_decr() {
  local count=0
  [[ -f "$REF_FILE" ]] && count=$(cat "$REF_FILE")
  (( count-- )) || true
  [[ $count -lt 0 ]] && count=0
  echo "$count" > "$REF_FILE"
  if (( count == 0 )); then
    _stop
  fi
}

# ── Main ─────────────────────────────────────────────────────────────────────

CMD="${1:-status}"
case "$CMD" in
  start)   _start ;;
  stop)    _stop ;;
  restart) _stop; _start ;;
  status)  _status ;;
  ref-incr) _ref_incr ;;
  ref-decr) _ref_decr ;;
  *)
    echo "Usage: $0 {start|stop|restart|status|ref-incr|ref-decr}"
    exit 1
    ;;
esac

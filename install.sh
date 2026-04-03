#!/usr/bin/env bash
# OpenMemory installer
# Usage: bash install.sh
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANAGER="$REPO_DIR/scripts/manager.sh"
OPENMEMORY_PORT="${OPENMEMORY_PORT:-8080}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
info()    { echo -e "${GREEN}[install]${NC} $*"; }
warn()    { echo -e "${YELLOW}[install]${NC} $*"; }
die()     { echo -e "${RED}[install] ERROR:${NC} $*" >&2; exit 1; }

# ── 1. Prerequisites ──────────────────────────────────────────────────────────

info "Checking prerequisites..."
command -v node >/dev/null 2>&1 || die "Node.js not found. Install from https://nodejs.org (v18+)"
command -v npm  >/dev/null 2>&1 || die "npm not found."
NODE_VERSION=$(node -e 'console.log(process.versions.node.split(".")[0])')
(( NODE_VERSION >= 18 )) || die "Node.js 18+ required (found v$(node --version))"
info "Node.js $(node --version) ✓"

# ── 2. Install Node dependencies ──────────────────────────────────────────────

info "Installing Node.js dependencies..."
cd "$REPO_DIR"
npm install --omit=dev
info "Dependencies installed ✓"

# ── 3. Make scripts executable ────────────────────────────────────────────────

chmod +x "$MANAGER"
info "Scripts ready ✓"

# ── 4. Configure Claude Code MCP ─────────────────────────────────────────────

CLAUDE_CONFIG="$HOME/.claude.json"

_add_mcp_to_claude() {
  local url="http://127.0.0.1:${OPENMEMORY_PORT}/mcp"

  if [[ ! -f "$CLAUDE_CONFIG" ]]; then
    # Create a minimal config
    cat > "$CLAUDE_CONFIG" <<EOF
{
  "mcpServers": {
    "openmemory": {
      "type": "http",
      "url": "${url}"
    }
  }
}
EOF
    info "Created $CLAUDE_CONFIG with openmemory MCP server ✓"
    return
  fi

  # Check if openmemory already configured
  if node -e "const c=require('${CLAUDE_CONFIG}');process.exit(c.mcpServers&&c.mcpServers.openmemory?0:1)" 2>/dev/null; then
    warn "openmemory already in $CLAUDE_CONFIG — skipping"
    return
  fi

  # Merge into existing config using Node
  node - "$CLAUDE_CONFIG" "$url" <<'JSEOF'
const fs = require('fs');
const [,, cfgPath, url] = process.argv;
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
cfg.mcpServers = cfg.mcpServers || {};
cfg.mcpServers.openmemory = { type: 'http', url };
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
JSEOF
  info "Added openmemory MCP server to $CLAUDE_CONFIG ✓"
}

_add_mcp_to_claude

# ── 5. Shell integration (auto-start / auto-stop + CLI wrappers) ──────────────

SHELL_SNIPPET_MARKER="# >>> openmemory shell integration <<<"
SHELL_SNIPPET=$(cat <<SNIPPET

${SHELL_SNIPPET_MARKER}
export OPENMEMORY_DIR="\$HOME/.openmemory"
export OPENMEMORY_PORT="${OPENMEMORY_PORT}"
_OPENMEMORY_MANAGER="${MANAGER}"

_om_ensure_running() {
  bash "\$_OPENMEMORY_MANAGER" ref-incr >/dev/null 2>&1
}

_om_release() {
  bash "\$_OPENMEMORY_MANAGER" ref-decr >/dev/null 2>&1
}

# Wrap AI CLI tools so the memory server starts/stops automatically
for _om_cmd in claude gemini codex opencode; do
  if command -v "\$_om_cmd" >/dev/null 2>&1; then
    eval "
_om_orig_\${_om_cmd}() { command \${_om_cmd} \"\\\$@\"; }
\${_om_cmd}() {
  _om_ensure_running
  _om_orig_\${_om_cmd} \"\\\$@\"
  local _om_exit=\\\$?
  _om_release
  return \\\$_om_exit
}
"
  fi
done
unset _om_cmd

# Auto-stop when the last terminal closes
if [[ -n \"\${ZSH_VERSION-}\" ]]; then
  zshexit() { _om_release; }
else
  trap '_om_release' EXIT
fi
# >>> end openmemory <<<
SNIPPET
)

_add_shell_integration() {
  local rcfile="$1"
  if grep -qF "$SHELL_SNIPPET_MARKER" "$rcfile" 2>/dev/null; then
    warn "Shell integration already present in $rcfile — skipping"
    return
  fi
  printf '%s\n' "$SHELL_SNIPPET" >> "$rcfile"
  info "Shell integration added to $rcfile ✓"
}

# Detect shell rc files
if [[ -n "${ZSH_VERSION-}" || "$SHELL" == */zsh ]]; then
  _add_shell_integration "$HOME/.zshrc"
elif [[ -n "${BASH_VERSION-}" || "$SHELL" == */bash ]]; then
  _add_shell_integration "$HOME/.bashrc"
else
  # Try both
  [[ -f "$HOME/.zshrc"  ]] && _add_shell_integration "$HOME/.zshrc"
  [[ -f "$HOME/.bashrc" ]] && _add_shell_integration "$HOME/.bashrc"
fi

# ── 6. Start the server now ───────────────────────────────────────────────────

info "Starting OpenMemory server..."
bash "$MANAGER" start

# ── Done ──────────────────────────────────────────────────────────────────────

echo ""
echo -e "${GREEN}╔══════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║        OpenMemory installed successfully!        ║${NC}"
echo -e "${GREEN}╚══════════════════════════════════════════════════╝${NC}"
echo ""
echo "  MCP endpoint : http://127.0.0.1:${OPENMEMORY_PORT}/mcp"
echo "  Health check : http://127.0.0.1:${OPENMEMORY_PORT}/health"
echo "  Memory DB    : \$HOME/.openmemory/memories.db"
echo "  Logs         : \$HOME/.openmemory/server.log"
echo ""
echo "  Manage the server:"
echo "    bash $MANAGER start|stop|restart|status"
echo ""
warn "Reload your shell to activate the CLI wrappers:"
echo "    source ~/.zshrc   # or ~/.bashrc"
echo ""
info "Claude Code will now automatically use your shared memory via MCP."

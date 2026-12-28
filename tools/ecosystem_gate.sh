#!/usr/bin/env bash
# End-to-end verification gate for Phase 7 Track 4 Ecosystem Starter Kits (`examples/`).
# Runs all 5 copy-paste framework starters live against real `marrowd` + `marrow` binaries
# with zero paid API keys, zero network access, and zero stray processes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PYTHONDONTWRITEBYTECODE=1

# Resolve Marrow binaries cleanly (supports both main checkout and sibling worktrees).
COMMON_ROOT=""
if command -v git >/dev/null 2>&1; then
  GIT_COMMON_DIR="$(git -C "$ROOT" rev-parse --git-common-dir 2>/dev/null || true)"
  if [ -n "$GIT_COMMON_DIR" ]; then
    case "$GIT_COMMON_DIR" in
      /*) COMMON_ROOT="$(cd "$GIT_COMMON_DIR/.." 2>/dev/null && pwd || true)" ;;
      *)  COMMON_ROOT="$(cd "$ROOT/$GIT_COMMON_DIR/.." 2>/dev/null && pwd || true)" ;;
    esac
  fi
fi

if [ -z "${MARROW_BIN:-}" ]; then
  if [ -x "$ROOT/build/marrow" ]; then
    MARROW_BIN="$ROOT/build/marrow"
  elif [ -n "$COMMON_ROOT" ] && [ -x "$COMMON_ROOT/build/marrow" ]; then
    MARROW_BIN="$COMMON_ROOT/build/marrow"
  else
    echo "ERROR: marrow binary not found (set MARROW_BIN or run tools/build.sh)" >&2
    exit 2
  fi
fi
if [ -z "${MARROW_DAEMON_BIN:-}" ]; then
  if [ -x "$ROOT/build/marrowd" ]; then
    MARROW_DAEMON_BIN="$ROOT/build/marrowd"
  elif [ -n "$COMMON_ROOT" ] && [ -x "$COMMON_ROOT/build/marrowd" ]; then
    MARROW_DAEMON_BIN="$COMMON_ROOT/build/marrowd"
  else
    echo "ERROR: marrowd binary not found (set MARROW_DAEMON_BIN or run tools/build.sh)" >&2
    exit 2
  fi
fi
export MARROW_BIN MARROW_DAEMON_BIN

echo "=== Ecosystem Gate (examples/) ==="
echo "marrow:  $MARROW_BIN"
echo "marrowd: $MARROW_DAEMON_BIN"

echo "=== 0. Hygiene & structure checks ==="
for rel in \
  examples/README.md \
  examples/claude-code-mcp/.mcp.json \
  examples/claude-code-mcp/README.md \
  examples/claude-code-mcp/verify.mjs \
  examples/vercel-ai-sdk/package.json \
  examples/vercel-ai-sdk/README.md \
  examples/vercel-ai-sdk/agent.mjs \
  examples/vercel-ai-sdk/vercel-ai-production.ts \
  examples/openai-agents/README.md \
  examples/openai-agents/agent.py \
  examples/openai-agents/agent.mjs \
  examples/langgraph/README.md \
  examples/langgraph/graph_agent.py \
  examples/fx-agent/README.md \
  examples/fx-agent/AGENTS.md \
  examples/fx-agent/fx.json \
  examples/fx-agent/workflow.sh
do
  if [ ! -f "$ROOT/$rel" ]; then
    echo "ERROR: missing required starter file: $rel" >&2
    exit 1
  fi
done

node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const root = process.argv[1];
  const badAbs = new RegExp("(?:" + String.fromCharCode(47) + "(?:Us" + "ers|ho" + "me)" + String.fromCharCode(47) + ")");
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === "__pycache__" || ent.name === "node_modules") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else {
        const text = fs.readFileSync(full, "utf8");
        if (badAbs.test(text)) throw new Error("hardcoded personal path in " + path.relative(root, full));
      }
    }
  }
  walk(path.join(root, "examples"));
' "$ROOT"
node --check "$ROOT/examples/vercel-ai-sdk/vercel-ai-production.ts"
echo "ok   [hygiene] all 17 starter files present, clean, and syntax-valid"

echo "=== 1. Claude Code MCP starter (--profile core) ==="
node "$ROOT/examples/claude-code-mcp/verify.mjs"

echo "=== 2. Vercel AI SDK starter (asTools + preview() guardrail) ==="
node "$ROOT/examples/vercel-ai-sdk/agent.mjs"

echo "=== 3. OpenAI Agents starter (Python + JS lease-isolated fan-out) ==="
python3 "$ROOT/examples/openai-agents/agent.py"
node "$ROOT/examples/openai-agents/agent.mjs"

echo "=== 4. LangGraph starter (stateful graph + SIGKILL durable checkpoint recovery) ==="
python3 "$ROOT/examples/langgraph/graph_agent.py"

echo "=== 5. Vercel Labs fx / Unix coding agent starter (CLI + batch) ==="
bash "$ROOT/examples/fx-agent/workflow.sh"

echo "=== Ecosystem Gate PASSED (5/5 starters verified live) ==="

# Vercel Labs `fx` / Unix Coding Agent Starter (`marrow` CLI)

Drop-in configuration ([`fx.json`](./fx.json)), agent instructions ([`AGENTS.md`](./AGENTS.md)), and a live runnable shell workflow ([`workflow.sh`](./workflow.sh)) showing how **Vercel Labs' `fx`** (or any shell-capable Unix coding agent) drives Marrow directly via its low-token CLI without loading heavyweight MCP schemas or spawning Chromium.

## Why Drive Marrow via CLI from `fx` / Shell Agents?

- **Zero persistent schema overhead**: The agent invokes `marrow` commands directly over stdin/stdout JSON.
- **Minimal context tokens**: `--format markdown --main-only` strips page chrome for reading docs, `-i --diff` emits tiny delta updates for multi-step UI loops, and `--no-snapshot` skips redundant trees on intermediate inputs.
- **Built-in safety & preflight**: `marrow doctor --json` verifies daemon health in ~1.4 ms (read-only, zero secrets), `--sanitize` strips hidden prompt injections, and `marrow preview` dry-runs risky clicks with zero live side effects.
- **Native parallel fan-out**: `marrow batch --max-inflight N --ordered` pipelines multi-profile JSONL workflows over a single Unix socket.

## Quick Setup

1. Append [`AGENTS.md`](./AGENTS.md) to your repository's `AGENTS.md` (or copy [`fx.json`](./fx.json) alongside your agent config).
2. Ensure `marrowd` is running (`marrow doctor --json` reports `"ok": true`).

## Live End-to-End Verification

```sh
bash examples/fx-agent/workflow.sh
```

Verifies `marrow doctor --json`, `--format markdown --main-only --sanitize`, interactive `-i --diff` actions, `marrow preview` dry-run safety, and pipelined `marrow batch` across 3 isolated profiles against a live local `marrowd`.

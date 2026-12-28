# Claude Code MCP Starter (`--profile core`)

Drop-in [Model Context Protocol (2025-06-18)](https://modelcontextprotocol.io/) configuration for Claude Code using Marrow's progressive **`--profile core`** tool profile.

## Why `--profile core`?

Marrow exposes 27 canonical browser tools in `--profile full` (`25,382 B` of JSON schemas loaded into every model turn). Passing `--profile core` trims `tools/list` to the **5 essential tools** (`open`, `act`, `snapshot`, `wait`, `fetch` — `2,625 B`), saving **89.7% of tool-schema context tokens** on every turn while still letting Claude:

1. Discover all 27 tools anytime via the read-only resource `marrow://tools/catalog`.
2. Call any canonical tool on demand (including `profile_create`, `preview`, `checkpoint_create`, `lease_acquire`, `profile_export`, `profile_import`, and `auth_mint`) via `tools/call`.

## Quick Setup

1. Copy [`.mcp.json`](./.mcp.json) into your project root.
2. Start the Marrow daemon and verify readiness:
   ```sh
   export MARROW_MASTER_KEY="$(openssl rand -hex 24)"
   marrowd --socket /tmp/marrowd.sock --vault ~/.marrow/vault.db &
   marrow doctor --json
   ```
3. Launch Claude Code in the project directory — it connects to `marrow mcp --profile core` automatically over stdio.

## Live End-to-End Verification

Run the zero-dependency MCP handshake and tool-call verifier against a real local `marrowd`:

```sh
node examples/claude-code-mcp/verify.mjs
```

It validates `.mcp.json`, completes the MCP `2025-06-18` `initialize` handshake, verifies live `--profile core` vs. `--profile full` byte savings, reads `marrow://tools/catalog`, invokes on-demand `profile_create` and `preview`, verifies `--sanitize` strips hidden prompt injections, and completes a verified `--diff` action.

# Marrow Recodeing Connector

`marrow connect recodeing` exposes Marrow to Recodeing over stdio using the shared native connector interface (`cli/connector.blood`).

## Quick Setup in Recodeing

Add Marrow to `~/.config/recode/settings.json` (personal) or `.recode/settings.json` (project):

```json
{
  "mcp": {
    "servers": {
      "marrow": {
        "command": "/absolute/path/to/marrow",
        "args": ["connect", "recodeing"],
        "env": {
          "MARROW_SOCKET": "${MARROW_SOCKET}"
        }
      }
    }
  }
}
```

Inspect the live capability manifest (including tool safety annotations `read_only`, `idempotent`, `network_access`, `tier`, `profile_isolated` and socket/CDP discovery status without exposing CDP secrets):

```sh
marrow connect recodeing --manifest
```

## Supported Protocols on Stdio

- **MCP JSON-RPC 2.0** (`2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`): `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/templates/list`, `resources/read`, `notifications/cancelled`, plus Recodeing extensions (`recodeing/manifest`, `recodeing/discover`, `recodeing/summarize`, `recodeing/shutdown`). Unknown probe methods such as `server/discover` return `-32601` immediately.
- **Recodeing NDJSON bridge**: `{"id": 1, "op": "manifest" | "discover" | "summarize" | "call" | "resource" | "cancel" | "ping" | "shutdown", ...}` with structured approval summaries, safety annotations, secret redaction, and clean shutdown.

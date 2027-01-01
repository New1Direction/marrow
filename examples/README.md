# Marrow Framework Starter Templates

Production-ready, copy-paste starter kits wiring [Marrow](../README.md) into the most popular AI agent frameworks and Unix coding-agent workflows.

Every starter runs end-to-end against a real `marrowd` daemon with **zero paid LLM API keys required** for local CI verification (using deterministic mock model drivers where an LLM would sit) while including clean drop-in production configuration.

| Starter | Framework / Pattern | Key Marrow Primitives Demonstrated | Verify Command |
|---|---|---|---|
| [`claude-code-mcp/`](./claude-code-mcp/) | **Claude Code (MCP 2025-06-18)** | Drop-in `.mcp.json`, `--profile core` (**-89.7%** tool-schema bytes vs. 27-tool `full`), `marrow://tools/catalog`, on-demand `tools/call`, `--sanitize`, `preview`, `--diff` | `node examples/claude-code-mcp/verify.mjs` |
| [`vercel-ai-sdk/`](./vercel-ai-sdk/) | **Vercel AI SDK (TypeScript / ESM)** | `@marrow/sdk` `asTools({ profile: 'core' })`, `preview()` dry-run safety guardrail blocking unapproved `DELETE` mutations, live `act` with `--diff` + `--effects` | `node examples/vercel-ai-sdk/agent.mjs` |
| [`openai-agents/`](./openai-agents/) | **OpenAI Tool Calling / Agents (Python + JS)** | `as_openai_tools()` / `asTools().openai`, `execute_tool()` / `execute()`, atomic pool leases (`acquire_lease`), `-32018` fencing, 4-way concurrent multiplexed fan-out over 1 socket | `python3 examples/openai-agents/agent.py` &amp; `node examples/openai-agents/agent.mjs` |
| [`langgraph/`](./langgraph/) | **LangGraph Stateful Agent (Python)** | `observe -> reason -> preview -> act -> verify_effects` graph, AES-256-GCM **durable checkpoints** (`durable=True`) surviving a real `SIGKILL` daemon crash &amp; restart | `python3 examples/langgraph/graph_agent.py` |
| [`fx-agent/`](./fx-agent/) | **Vercel Labs `fx` / Unix Coding Agents (CLI)** | Drop-in `AGENTS.md` + `fx.json`, `marrow doctor --json`, `--format markdown --main-only`, `--sanitize`, `-i --diff`, `preview`, streaming `marrow batch` | `bash examples/fx-agent/workflow.sh` |

## Run All Starters End-to-End

From the repository root (inside Linux with `build/marrow` and `build/marrowd` built, or with `MARROW_BIN` / `MARROW_DAEMON_BIN` set):

```sh
bash tools/ecosystem_gate.sh
```

## Notes for Production Adoption

- **JavaScript / TypeScript**: Install `@marrow/sdk` from GitHub Releases (`npm install https://github.com/New1Direction/marrow/releases/download/v0.8.1/marrow-sdk-0.8.1.tgz`) and replace relative `../../sdk/js/index.mjs` imports with `import { createMarrow } from '@marrow/sdk';`.
- **Python**: Install `marrow-browser` from GitHub Releases (`python3 -m pip install https://github.com/New1Direction/marrow/releases/download/v0.8.1/marrow-browser-0.8.1.tar.gz`) and import `Marrow` / `AsyncMarrow` from `marrow_browser`.
- **Daemon**: Run `marrowd` with `MARROW_MASTER_KEY` (>= 16 chars) and point clients to `MARROW_SOCKET` (default `/tmp/marrowd.sock`), or let the SDK lazily spawn an isolated managed daemon per job.

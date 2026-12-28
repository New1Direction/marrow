# OpenAI Agents / Tool-Calling Starter (Python + JavaScript)

Production-ready Python (`marrow-browser`) and JavaScript (`@marrow/sdk`) starters wiring Marrow's OpenAI function-calling tool adapters (`as_openai_tools()` / `asTools().openai` + `execute_tool()` / `execute()`) with **atomic lease-isolated multi-agent fan-out**.

## What This Pattern Demonstrates

1. **Compact Tool Schemas (`profile="core"`)**: Passes only the 5 essential tools (`open`, `act`, `snapshot`, `wait`, `fetch`) in `tools=[...]` to OpenAI Chat Completions / Responses / Agents SDK, keeping prompt tokens low.
2. **Atomic Profile Leases (`acquire_lease` / `acquireLease`)**: Each concurrent agent checks out an exclusive profile from a shared pool (`auto_create=True`), receives a 128-bit fencing token, and releases + evicts the profile cleanly on completion.
3. **Fail-Closed Fencing (`-32018`)**: Any rival worker attempting to touch a leased profile without its fencing token is rejected immediately with `PROFILE_LEASED (-32018)`.
4. **1-Socket Multiplexing**: All 4 concurrent OpenAI tool-calling loops run in parallel over **one** persistent Unix socket connection with zero cross-profile cookie or DOM leakage.

## Production OpenAI Wiring (Python)

```python
from openai import OpenAI
from marrow_browser import Marrow

client = OpenAI()
with Marrow() as m:
    with m.acquire_lease(pool="workers", owner="agent-1", ttl_ms=60000, auto_create=True) as leased:
        tools = m.as_openai_tools(profile="core", default_profile=leased.profile)
        resp = client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[{"role": "user", "content": "Open https://example.com and summarize it."}],
            tools=tools,
        )
        for call in resp.choices[0].message.tool_calls or []:
            out = m.execute_tool(
                call.function.name,
                call.function.arguments,
                default_profile=leased.profile,
                lease_token=leased.lease_token,
            )
            print(out)
```

## Run Live End-to-End Verification (Zero API Keys)

```sh
# Python async 4-agent lease-isolated fan-out
python3 examples/openai-agents/agent.py

# JavaScript ESM 4-agent lease-isolated fan-out
node examples/openai-agents/agent.mjs
```

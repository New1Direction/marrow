# LangGraph Stateful Browser Agent Starter (`marrow-browser` + Durable Checkpoints)

Clean Python stateful graph starter implementing the classic reliable browser-agent state machine:

```
observe -> reason -> preview --(blocked)--> reason
                       |
                    (safe)
                       v
                      act -> verify_effects --(more steps)--> observe
                                   |
                                (done)
                                   v
                                  END
```

Paired with Marrow's **AES-256-GCM durable checkpoints** (`session.checkpoint(label=..., durable=True)`), so an agent workflow can survive a hard worker or daemon crash (`SIGKILL`) and resume exact browser state (DOM, JS heap, cookies, `localStorage`, and session data) without re-authenticating or repeating committed actions.

## How It Wires into LangGraph

[`graph_agent.py`](./graph_agent.py) defines pure LangGraph-compatible nodes (`observe`, `reason`, `preview`, `act`, `verify_effects`) operating over a `TypedDict` `AgentState`:

- When `langgraph` is installed (`pip install langgraph`), `build_graph()` compiles directly with `langgraph.graph.StateGraph`.
- When running in a zero-dependency CI environment without `langgraph`, it runs the exact same graph topology through a built-in minimal `StateGraph` shim so every browser tool call, preview guardrail, effect verification, and crash-recovery checkpoint is verified live against real `marrowd`.

## Run Live End-to-End Verification (Including Real `SIGKILL` Crash Recovery)

```sh
python3 examples/langgraph/graph_agent.py
```

The live test executes:
1. **Phase 1 (Before Crash)**: Authenticates a session (`HttpOnly` cookie + `localStorage` draft), runs `observe -> reason -> preview -> act -> verify_effects` for step 1, writes an **AES-256-GCM durable checkpoint** (`durable=True`) into `vault.db`, and kills `marrowd` with `SIGKILL`.
2. **Phase 2 (Crash Recovery)**: Boots a fresh `marrowd` over the same encrypted `vault.db`, restores the durable checkpoint, verifies the pre-crash DOM + cookie + storage state survived intact, rejects a dangerous `DELETE` click via the `preview` node (0 server deletes), completes the safe publish step, and confirms `effects.dom.changed == True` and final server state.

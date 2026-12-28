# Vercel AI SDK Starter (`@marrow/sdk` + `preview()` Safety Guardrail)

Drop-in TypeScript/ESM agent tool wiring for the [Vercel AI SDK](https://sdk.vercel.ai/) using `@marrow/sdk`'s `asTools({ profile: 'core' })` wrapped with a speculative **`preview()` safety guardrail**.

## What This Pattern Solves

Before executing any `click` or `submit` tool call requested by an LLM, `createGuardedVercelTools()` runs `session.preview(action, ref)` on an isolated ephemeral clone of the tab under Marrow's readonly egress firewall:

- If `preview.intercepted_requests` contains a forbidden HTTP method (e.g. `DELETE`), the live `act` is **blocked automatically**, zero mutations hit your backend, and the model receives structured feedback explaining what would have happened so it can pivot safely.
- If the preview is clean, the live action proceeds with `diff: true` and `effects: true`.

## Production Wiring (`vercel-ai-production.ts`)

```ts
import { generateText, stepCountIs } from 'ai';
import { openai } from '@ai-sdk/openai';
import { createMarrow } from '@marrow/sdk';
import { createGuardedVercelTools } from './agent.mjs';

const marrow = createMarrow();
try {
  await marrow.createProfiles(1);
  const tools = createGuardedVercelTools(marrow, {
    profile: 'core',
    defaultProfile: 'p1',
    blockMethods: ['DELETE'],
  });

  const { text } = await generateText({
    model: openai('gpt-4o-mini'),
    tools,
    stopWhen: stepCountIs(8),
    prompt: 'Open https://admin.example.com, archive stale logs, and never delete production databases.',
  });
  console.log(text);
} finally {
  await marrow.close();
}
```

## Run Local End-to-End Verification (Zero API Keys)

```sh
node examples/vercel-ai-sdk/agent.mjs
```

Spins up a local admin server + real `marrowd`, runs a deterministic mock LLM driver through `tools.open` -> blocked dangerous `tools.act` (intercepted `DELETE /api/clusters/prod` by `preview()`, 0 server deletes) -> approved safe `tools.act` (`Archive Stale Logs`), and verifies final server + DOM state.

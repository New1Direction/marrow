# `@marrow/sdk`

Zero-dependency native TypeScript / JavaScript SDK (Node.js 20+ ESM) for [Marrow](../../README.md) — a headless browser for AI agents.

- **Zero runtime dependencies** — pure `node:net`, `node:child_process`, `node:crypto`.
- **Zero-side-effect import & lazy startup** — `import { createMarrow }` and `createMarrow()` touch zero files, sockets, or processes until the first operation runs. Connects to an existing `socket` / `MARROW_SOCKET` or lazily spawns a managed `marrowd` with a private `0700` temp vault and random key, tearing down cleanly on `await marrow.close()`.
- **Persistent multiplexed Unix socket** — single connection shared across concurrent `Promise.all` calls and streaming `batch()` / `batchStream()`, with real `AbortSignal` -> daemon `cancel` RPC propagation.
- **3-line AI framework tool adapters** — emit OpenAI, Anthropic, and Vercel AI SDK tool schemas (`core`, `standard`, `full` profiles) plus a ready-to-use `execute(name, args)`.

## Install

Install directly from GitHub Releases (no npm registry required; verify checksums against [`SHA256SUMS`](https://github.com/New1Direction/marrow/releases/download/v0.9.0/SHA256SUMS)):

```sh
npm install https://github.com/New1Direction/marrow/releases/download/v0.9.0/marrow-sdk-0.9.0.tgz
```

Requires `marrow` and `marrowd` installed on `PATH` (see [root Install](../../README.md#install)).

## Quickstart

```js
import { createMarrow } from '@marrow/sdk';

const marrow = createMarrow(); // lazy — zero processes spawned yet

try {
  await marrow.createProfiles(1);
  const s = marrow.session('p1');

  const page = await s.open('https://example.com', {
    format: 'markdown',
    mainOnly: true,
    sanitize: true,
  });
  console.log(page.markdown);

  // Speculative dry-run preview (zero live mutations or server POSTs)
  const preview = await s.preview('click', 'role=link[name="Learn more"]');
  console.log(preview.intercepted_requests);
} finally {
  await marrow.close(); // shuts down managed daemon and cleans temp vault
}
```

## Connecting to an Existing Daemon

```js
const marrow = createMarrow({ socket: '/tmp/marrowd.sock' });
// Or set MARROW_SOCKET=/path/to/marrowd.sock in the environment.
```

## Checkpoints, Speculative Fan-Out & Fencing Leases

```js
// Live or durable encrypted checkpoint
const cp = await s.checkpoint({ label: 'logged-in', durable: true });

// Speculative branch with readonly egress firewall
const fork = await cp.fork({ policy: 'readonly' });
await fork.session.click('role=button[name="Try Plan B"]');
await marrow.promoteBranch(fork.profile); // or marrow.discardBranch(fork.profile)

// 1-to-N atomic fan-out
const fanout = await cp.fork({ count: 6, policy: 'readonly' });
await Promise.all(fanout.sessions.map(b => b.snapshot({ format: 'markdown' })));
await marrow.discardAllBranches('p1');

// Exclusive swarm lease with automatic release via `await using`
await using leased = await marrow.acquireLease({ pool: 'workers', owner: 'agent-1', ttlMs: 30000 });
await leased.open('https://example.com', { interactive: true });
```

## Concurrent Multiplexed Batching

```js
const results = await marrow.batch(
  [
    { id: 'a', method: 'open', params: { profile: 'p1', url: 'https://example.com', snapshot: false } },
    { id: 'b', method: 'open', params: { profile: 'p2', url: 'https://example.org', snapshot: false } },
  ],
  { maxInflight: 32, ordered: true },
);
```

## AI Framework Tool Adapters (OpenAI / Anthropic / Vercel AI SDK)

```js
const tools = marrow.asTools({ profile: 'core', defaultProfile: 'p1' });

// OpenAI:    tools.openai     + await tools.execute(call.function.name, call.function.arguments)
// Anthropic: tools.anthropic  + await tools.execute(block.name, block.input)
// Vercel AI: generateText({ model, tools: tools.vercel, prompt: '...' })
```

## Error Handling & Cancellation

```js
import { MarrowError, ERROR_CODES } from '@marrow/sdk';

const ac = new AbortController();
setTimeout(() => ac.abort(), 500);

try {
  await s.open('https://slow.example.com', { signal: ac.signal });
} catch (err) {
  if (err instanceof MarrowError && err.code === ERROR_CODES.CANCELLED) {
    console.log('Cancelled on daemon cleanly');
  }
}
```

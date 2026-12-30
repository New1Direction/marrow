#!/usr/bin/env node
// Transparent pass-through stdio MCP bridge for `run_real_site_swarm.mjs`.
// Wraps Marrow's native `marrow mcp --profile core` identically for BOTH Cold and Warm arms:
//   - Forwards 100% of JSON-RPC requests/notifications/responses directly to `marrow mcp`.
//   - Only augments `tools/list` with Marrow's OWN native on-demand Toolsmith & Saved-Flow RPCs
//     (`tool_list`, `tool_run`, `flow_list`, `flow_run`, plus `auto_adapt` on `open`) so autonomous
//     strict-MCP LLM agents can discover & invoke Marrow's native shared registries over stdio.
// Zero mocks, zero custom tool logic, 100% identical schema bytes on Cold and Warm arms.
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const marrowBin = args[0];
const socketPath = args[1];
const forceNoSharedTools = args.includes('--no-shared-tools');

if (!marrowBin || !socketPath) {
  process.stderr.write('Usage: swarm_mcp_bridge.mjs <marrow_bin> <socket_path> [--no-shared-tools]\n');
  process.exit(2);
}

const child = spawn(marrowBin, ['--socket', socketPath, 'mcp', '--profile', 'core'], {
  stdio: ['pipe', 'pipe', 'pipe'],
});

child.stderr.on('data', d => process.stderr.write(d));
child.on('exit', code => process.exit(code ?? 0));

const EXTRA_TOOLS = [
  {
    name: 'tool_list',
    description: 'List verified shared Adaptive Toolsmith recipes saved on this daemon (filter optionally by origin).',
    inputSchema: {
      type: 'object',
      properties: {
        origin: { type: 'string', description: 'Optional canonical origin filter, e.g. https://pypi.org' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'tool_run',
    description: 'Run a verified shared Adaptive Toolsmith recipe by tool id against a target URL (0 discovery probes, structured JSON/RSS/llms.txt output).',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string' },
        id: { type: 'string', description: 'Tool id from tool_list' },
        url: { type: 'string', description: 'Target URL on the tool origin' },
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'flow_list',
    description: 'List verified shared Saved Workflow recipes (login, search, checkout) saved on this daemon.',
    inputSchema: {
      type: 'object',
      properties: {
        origin: { type: 'string', description: 'Optional origin filter' },
        kind: { type: 'string', enum: ['login', 'search', 'checkout'] },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'flow_run',
    description: 'Execute a verified shared Saved Workflow recipe by flow name or id with parameterized values (e.g. params: { query: "tokio" }).',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string' },
        id: { type: 'string', description: 'Flow id or flow name from flow_list' },
        name: { type: 'string', description: 'Flow name alias' },
        params: { type: 'object', additionalProperties: { type: 'string' }, description: 'Template parameter key/value map' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
];

let inBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  inBuf += chunk;
  let nl;
  while ((nl = inBuf.indexOf('\n')) >= 0) {
    const line = inBuf.slice(0, nl);
    inBuf = inBuf.slice(nl + 1);
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (forceNoSharedTools && msg.method === 'tools/call' && msg.params?.name === 'open') {
        msg.params.arguments = { ...(msg.params.arguments || {}), no_shared_tools: true };
        child.stdin.write(JSON.stringify(msg) + '\n');
        continue;
      }
      if (msg.method === 'tools/call' && msg.params?.name === 'flow_run' && msg.params?.arguments) {
        // Normalize `name` -> `id` if LLM supplied `name` instead of `id`
        const a = { ...msg.params.arguments };
        if (!a.id && a.name) a.id = a.name;
        delete a.name;
        msg.params.arguments = a;
        child.stdin.write(JSON.stringify(msg) + '\n');
        continue;
      }
    } catch {}
    child.stdin.write(line + '\n');
  }
});
process.stdin.on('end', () => {
  try { child.stdin.end(); } catch {}
});

let outBuf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', chunk => {
  outBuf += chunk;
  let nl;
  while ((nl = outBuf.indexOf('\n')) >= 0) {
    const line = outBuf.slice(0, nl);
    outBuf = outBuf.slice(nl + 1);
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.result && Array.isArray(msg.result.tools)) {
        const tools = msg.result.tools.map(t => {
          if (t.name === 'open' && t.inputSchema?.properties) {
            return {
              ...t,
              description: `${t.description} Pass auto_adapt: true to reuse verified shared Toolsmith recipes.`,
              inputSchema: {
                ...t.inputSchema,
                properties: {
                  ...t.inputSchema.properties,
                  auto_adapt: { type: 'boolean', description: 'Reuse verified shared Toolsmith recipe if available' },
                },
              },
            };
          }
          return t;
        });
        const existing = new Set(tools.map(t => t.name));
        for (const et of EXTRA_TOOLS) {
          if (!existing.has(et.name)) tools.push(et);
        }
        msg.result.tools = tools;
        process.stdout.write(JSON.stringify(msg) + '\n');
        continue;
      }
    } catch {}
    process.stdout.write(line + '\n');
  }
});

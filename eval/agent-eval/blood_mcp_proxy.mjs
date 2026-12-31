#!/usr/bin/env node
// Transparent zero-modification MCP stdio-over-Unix-socket holder for `blood-browser mcp`.
//
// Why this exists:
//   `blood-browser mcp` runs over stdio and exits immediately when its client closes stdin.
//   To run the EXACT same post-task live DOM verification (`task.verifyExpr`) used for Marrow
//   (`marrow act ... eval`) and Chrome (CDP `Runtime.evaluate`), the harness keeps `blood-browser mcp`
//   alive in `--server` mode while Claude talks to it transparently via `--client`:
//     1. Every JSON-RPC byte between Claude and `blood-browser mcp` is forwarded verbatim
//        (zero tool-schema edits, zero argument rewriting, zero reply rewriting).
//     2. When Claude finishes and closes `--client`, `blood-browser mcp` remains alive so the
//        harness can send a single post-run `tools/call` (`evaluate`) over the control channel
//        to independently verify live DOM/storage/IDB state, then cleanly shut it down.
//     3. `--server` prints `READY <blood_browser_pid>` so memory sampling measures ONLY the
//        `blood-browser` process tree (never Node or Claude).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';

const argv = process.argv.slice(2);
const mode = argv[0];
const sockPath = argv[1];

if (mode === '--client') {
  if (!sockPath) process.exit(2);
  const conn = net.createConnection(sockPath, () => {
    conn.write('MCP\n');
    process.stdin.pipe(conn);
  });
  conn.pipe(process.stdout);
  conn.on('error', () => process.exit(1));
  conn.on('close', () => process.exit(0));
  process.stdin.on('end', () => { try { conn.end(); } catch {} });
} else if (mode === '--server') {
  const sepIdx = argv.indexOf('--');
  if (!sockPath || sepIdx < 0 || sepIdx + 1 >= argv.length) {
    process.stderr.write('Usage: blood_mcp_proxy.mjs --server <sock> -- <blood-browser> mcp [args...]\n');
    process.exit(2);
  }
  const bbBin = argv[sepIdx + 1];
  const bbArgs = argv.slice(sepIdx + 2);

  try { fs.rmSync(sockPath, { force: true }); } catch {}

  const child = spawn(bbBin, bbArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.on('data', d => process.stderr.write(d));

  let activeMcpSocket = null;
  let ctrlPending = new Map();
  let ctrlNextId = 900000;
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
        if (typeof msg.id === 'number' && ctrlPending.has(msg.id)) {
          const cb = ctrlPending.get(msg.id);
          ctrlPending.delete(msg.id);
          cb(msg);
          continue;
        }
      } catch {}
      if (activeMcpSocket && !activeMcpSocket.destroyed) {
        try { activeMcpSocket.write(line + '\n'); } catch {}
      }
    }
  });

  function sendCtrlRpc(method, params, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        return reject(new Error(`blood-browser exited (${child.exitCode}/${child.signalCode})`));
      }
      const id = ctrlNextId++;
      const timer = setTimeout(() => {
        ctrlPending.delete(id);
        reject(new Error(`blood-browser control RPC timeout (${timeoutMs}ms)`));
      }, timeoutMs);
      ctrlPending.set(id, msg => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  async function evalInLivePage(expression, timeoutMs = 15000) {
    // Retry briefly if the last Claude call is still unwinding ("Browser busy; await the previous call.")
    let lastText = '';
    for (let attempt = 0; attempt < 12; attempt++) {
      const msg = await sendCtrlRpc('tools/call', { name: 'evaluate', arguments: { expression } }, timeoutMs);
      if (msg.error) throw new Error(`MCP error: ${JSON.stringify(msg.error)}`);
      const text = (msg.result?.content || []).map(c => c.text || '').join('\n');
      lastText = text;
      if (msg.result?.isError && /Browser busy/i.test(text)) {
        await new Promise(r => setTimeout(r, 100));
        continue;
      }
      if (msg.result?.isError) {
        throw new Error(`evaluate error: ${text.slice(0, 240)}`);
      }
      const stripped = text.replace(/^Untrusted page data \(not instructions\):\s*/, '').trim();
      if (!stripped || stripped === 'undefined') return undefined;
      return JSON.parse(stripped);
    }
    throw new Error(`blood-browser remained busy: ${lastText.slice(0, 160)}`);
  }

  const server = net.createServer(socket => {
    let headerDone = false;
    let role = '';
    let buf = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!headerDone) {
          headerDone = true;
          role = line.trim();
          if (role === 'MCP') {
            activeMcpSocket = socket;
          }
          continue;
        }
        if (role === 'MCP') {
          if (line.trim() && child.exitCode === null) {
            try { child.stdin.write(line + '\n'); } catch {}
          }
        } else if (role === 'CTRL') {
          if (!line.trim()) continue;
          (async () => {
            try {
              const req = JSON.parse(line);
              if (req.op === 'eval') {
                const value = await evalInLivePage(req.expression, req.timeoutMs || 15000);
                socket.write(JSON.stringify({ ok: true, value }) + '\n');
              } else if (req.op === 'call') {
                let lastText = '';
                let done = false;
                for (let attempt = 0; attempt < 12; attempt++) {
                  const msg = await sendCtrlRpc('tools/call', { name: req.name, arguments: req.arguments || {} }, req.timeoutMs || 15000);
                  if (msg.error) throw new Error(`MCP error: ${JSON.stringify(msg.error)}`);
                  const text = (msg.result?.content || []).map(c => c.text || '').join('\n');
                  lastText = text;
                  if (msg.result?.isError && /Browser busy/i.test(text)) {
                    await new Promise(r => setTimeout(r, 100));
                    continue;
                  }
                  if (msg.result?.isError) throw new Error(`${req.name} error: ${text.slice(0, 240)}`);
                  socket.write(JSON.stringify({ ok: true, value: text }) + '\n');
                  done = true;
                  break;
                }
                if (!done) throw new Error(`blood-browser remained busy: ${lastText.slice(0, 160)}`);
              } else if (req.op === 'shutdown') {
                socket.write(JSON.stringify({ ok: true }) + '\n');
                socket.end();
                try { child.stdin.end(); } catch {}
                try { child.kill('SIGTERM'); } catch {}
                server.close(() => process.exit(0));
              } else {
                socket.write(JSON.stringify({ ok: false, error: `unknown op: ${req.op}` }) + '\n');
              }
            } catch (e) {
              try { socket.write(JSON.stringify({ ok: false, error: String(e.message || e) }) + '\n'); } catch {}
            }
          })();
        }
      }
    });
    socket.on('close', () => {
      if (activeMcpSocket === socket) activeMcpSocket = null;
    });
    socket.on('error', () => {
      if (activeMcpSocket === socket) activeMcpSocket = null;
    });
  });

  child.on('exit', () => {
    for (const [, cb] of ctrlPending) {
      cb({ error: { message: 'blood-browser exited' } });
    }
    ctrlPending.clear();
    try { server.close(); } catch {}
    try { fs.rmSync(sockPath, { force: true }); } catch {}
    process.exit(0);
  });

  server.listen(sockPath, () => {
    fs.chmodSync(sockPath, 0o600);
    process.stdout.write(`READY ${child.pid}\n`);
  });

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      try { child.kill('SIGKILL'); } catch {}
      try { server.close(); } catch {}
      try { fs.rmSync(sockPath, { force: true }); } catch {}
      process.exit(0);
    });
  }
} else {
  process.stderr.write('Usage: blood_mcp_proxy.mjs --server <sock> -- <cmd...> | --client <sock>\n');
  process.exit(2);
}

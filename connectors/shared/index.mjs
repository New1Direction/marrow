// Shared Marrow connector interface: socket/CDP discovery, marrowd lifecycle management,
// and persistent Unix-socket JSON-RPC client. Zero runtime dependencies.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

export const DEFAULT_SOCKET = '/tmp/marrowd.sock';

/**
 * Resolves the Marrow daemon Unix socket path from explicit options or `MARROW_SOCKET`.
 */
export function resolveSocketPath(options = {}) {
  const env = options.env || process.env;
  return options.socket || env.MARROW_SOCKET || DEFAULT_SOCKET;
}

/**
 * Resolves the mode-0600 `.cdp` discovery file path from explicit options, `MARROW_CDP_FILE`,
 * or `<socket>.cdp`.
 */
export function resolveCdpFilePath(options = {}) {
  const env = options.env || process.env;
  if (options.cdpFile) return options.cdpFile;
  if (env.MARROW_CDP_FILE) return env.MARROW_CDP_FILE;
  return `${resolveSocketPath(options)}.cdp`;
}

/**
 * Parses a Marrow `.cdp` file (`http://127.0.0.1:<port>/<token>/json`) into structured URLs.
 * Never logs or exposes the secret token in error messages.
 */
export function parseCdpFileContents(raw) {
  const text = String(raw || '').trim();
  if (!text) {
    throw new Error('Marrow CDP discovery file is empty; start marrowd with --cdp-port N');
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('Marrow CDP discovery file does not contain a valid loopback URL');
  }
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('Marrow CDP endpoint must be on loopback (127.0.0.1 or localhost)');
  }
  const cleanPath = parsed.pathname.replace(/\/json(?:\/(?:list|version))?\/?$/, '').replace(/\/+$/, '');
  if (!cleanPath || cleanPath === '/') {
    throw new Error('Marrow CDP discovery URL is missing its authentication path segment');
  }
  const hostPort = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  const httpBaseUrl = `http://${hostPort}${cleanPath}`;
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 80,
    httpBaseUrl,
    listUrl: `${httpBaseUrl}/json`,
    versionUrl: `${httpBaseUrl}/json/version`,
    browserWSEndpoint: `ws://${hostPort}${cleanPath}/devtools/browser/marrow`,
  };
}

/**
 * Performs a loopback GET against `/json/version` (without sending an Origin header).
 */
export function fetchCdpVersion(versionUrl, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const u = new URL(versionUrl);
    const req = http.request(
      {
        host: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { Host: `${u.hostname}:${u.port || 80}` },
        timeout: timeoutMs,
      },
      res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            return reject(new Error(`Marrow CDP /json/version returned HTTP ${res.statusCode}`));
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('Marrow CDP /json/version returned invalid JSON'));
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Timed out querying Marrow CDP after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Discovers a running Marrow daemon's CDP endpoints from `browserWSEndpoint`, `cdpFile`,
 * `socket`, `MARROW_CDP_FILE`, or `MARROW_SOCKET`. Optionally verifies `/json/version`.
 */
export async function discoverMarrow(options = {}) {
  const socket = resolveSocketPath(options);
  const cdpFile = resolveCdpFilePath(options);
  if (options.browserWSEndpoint) {
    return {
      socket,
      cdpFile,
      httpBaseUrl: options.httpBaseUrl || null,
      versionUrl: null,
      listUrl: null,
      browserWSEndpoint: options.browserWSEndpoint,
      version: null,
    };
  }
  let raw;
  try {
    raw = fs.readFileSync(cdpFile, 'utf8');
  } catch (err) {
    throw new Error(
      `Cannot read Marrow CDP file at ${cdpFile} (${err.code || err.message}); ensure marrowd is running with --cdp-port N`,
    );
  }
  const endpoints = parseCdpFileContents(raw);
  let version = null;
  if (options.verify !== false) {
    version = await fetchCdpVersion(endpoints.versionUrl, options.timeoutMs || 5000);
    if (version && typeof version.webSocketDebuggerUrl === 'string' && version.webSocketDebuggerUrl.startsWith('ws://')) {
      endpoints.browserWSEndpoint = version.webSocketDebuggerUrl;
    }
  }
  return {
    socket,
    cdpFile,
    ...endpoints,
    version,
  };
}

/**
 * Reserves an available ephemeral TCP port on 127.0.0.1.
 */
export function pickFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

/**
 * Locates the `marrowd` executable from explicit options, `MARROW_DAEMON_BIN`, `build/marrowd`,
 * or `PATH`.
 */
export function resolveDaemonBinary(options = {}) {
  const env = options.env || process.env;
  if (options.marrowdBin) return options.marrowdBin;
  if (env.MARROW_DAEMON_BIN) return env.MARROW_DAEMON_BIN;
  const repoBuild = path.join(REPO_ROOT, 'build', 'marrowd');
  if (fs.existsSync(repoBuild)) return repoBuild;
  return 'marrowd';
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Launches a managed `marrowd --cdp-port N` instance, waits for its `.cdp` discovery file
 * and `/json/version` endpoint to come online, and returns a handle with `stop()`.
 */
export async function launchMarrowDaemon(options = {}) {
  const env = options.env || process.env;
  const bin = resolveDaemonBinary(options);
  const ownedDir = !options.socket && !options.vault
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-conn-'))
    : null;
  if (ownedDir) {
    try { fs.chmodSync(ownedDir, 0o700); } catch {}
  }

  const socket = options.socket || path.join(ownedDir, 'marrowd.sock');
  const vault = options.vault || path.join(ownedDir, 'vault.db');
  const cdpFile = `${socket}.cdp`;
  const cdpPort = options.cdpPort && options.cdpPort > 0 ? Number(options.cdpPort) : await pickFreePort();
  const masterKey = options.masterKey || env.MARROW_MASTER_KEY || crypto.randomBytes(24).toString('hex');
  const logPath = options.logPath || (ownedDir ? path.join(ownedDir, 'marrowd.log') : null);
  const startupTimeoutMs = options.startupTimeoutMs || 10000;

  const args = [
    '--socket', socket,
    '--vault', vault,
    '--cdp-port', String(cdpPort),
  ];
  if (options.maxWorkers) args.push('--max-workers', String(options.maxWorkers));
  if (options.threads) args.push('--threads', String(options.threads));
  if (options.settleMs !== undefined) args.push('--settle-ms', String(options.settleMs));
  if (options.maxRssMb) args.push('--max-rss-mb', String(options.maxRssMb));
  if (options.jsHeapMb) args.push('--js-heap-mb', String(options.jsHeapMb));
  if (options.tier3Bin) args.push('--tier3-bin', options.tier3Bin);
  if (options.tier3Cdp) args.push('--tier3-cdp', options.tier3Cdp);
  if (Array.isArray(options.extraArgs)) args.push(...options.extraArgs);

  let logFd = null;
  let stdio = ['ignore', 'ignore', 'ignore'];
  if (logPath) {
    logFd = fs.openSync(logPath, 'a', 0o600);
    stdio = ['ignore', logFd, logFd];
  }

  const child = spawn(bin, args, {
    stdio,
    env: { ...env, MARROW_MASTER_KEY: masterKey },
  });
  if (logFd !== null) {
    try { fs.closeSync(logFd); } catch {}
  }

  let exited = false;
  let exitInfo = null;
  const exitPromise = new Promise(resolve => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitInfo = { code, signal };
      resolve(exitInfo);
    });
  });

  const cleanupDir = () => {
    if (ownedDir && options.keepTempDir !== true) {
      try { fs.rmSync(ownedDir, { recursive: true, force: true }); } catch {}
    }
  };

  let stopped = false;
  const stop = async (graceMs = 3000) => {
    if (stopped) return exitInfo;
    stopped = true;
    if (!exited) {
      try { child.kill('SIGTERM'); } catch {}
      const timer = setTimeout(() => {
        if (!exited) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, graceMs);
      timer.unref();
      await exitPromise;
      clearTimeout(timer);
    }
    cleanupDir();
    return exitInfo;
  };

  const deadline = Date.now() + startupTimeoutMs;
  let discovered = null;
  let lastErr = null;
  while (Date.now() < deadline) {
    if (exited) {
      cleanupDir();
      throw new Error(`marrowd exited early during startup (code=${exitInfo.code}, signal=${exitInfo.signal})`);
    }
    if (fs.existsSync(cdpFile)) {
      try {
        discovered = await discoverMarrow({ socket, cdpFile, verify: true, timeoutMs: 1000 });
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    await sleep(25);
  }

  if (!discovered) {
    await stop();
    throw new Error(
      `Timed out waiting for marrowd CDP endpoint at ${cdpFile}${lastErr ? `: ${lastErr.message}` : ''}`,
    );
  }

  return {
    pid: child.pid,
    process: child,
    socket,
    vault,
    cdpFile,
    cdpPort,
    httpBaseUrl: discovered.httpBaseUrl,
    versionUrl: discovered.versionUrl,
    listUrl: discovered.listUrl,
    browserWSEndpoint: discovered.browserWSEndpoint,
    version: discovered.version,
    stop,
    [Symbol.asyncDispose]: () => stop(),
  };
}

/**
 * Lightweight persistent Unix-socket JSON-RPC client for Marrow's native control plane.
 */
export class MarrowRpcClient {
  constructor(socketPath = resolveSocketPath()) {
    this.socketPath = socketPath;
    this._sock = null;
    this._buf = '';
    this._nextId = 1;
    this._pending = new Map();
  }

  connect() {
    if (this._sock && !this._sock.destroyed) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(this.socketPath);
      sock.setEncoding('utf8');
      sock.once('connect', () => {
        this._sock = sock;
        resolve();
      });
      sock.on('data', chunk => {
        this._buf += chunk;
        let nl;
        while ((nl = this._buf.indexOf('\n')) >= 0) {
          const line = this._buf.slice(0, nl).trim();
          this._buf = this._buf.slice(nl + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          const entry = this._pending.get(msg.id);
          if (!entry) continue;
          this._pending.delete(msg.id);
          if (msg.error) {
            const err = new Error(msg.error.message || 'Marrow RPC error');
            err.code = msg.error.code;
            err.data = msg.error.data;
            entry.reject(err);
          } else {
            entry.resolve(msg.result);
          }
        }
      });
      sock.on('error', err => {
        for (const entry of this._pending.values()) entry.reject(err);
        this._pending.clear();
        reject(err);
      });
      sock.on('close', () => {
        const err = new Error('Marrow daemon socket closed');
        for (const entry of this._pending.values()) entry.reject(err);
        this._pending.clear();
        this._sock = null;
      });
    });
  }

  async call(method, params = {}) {
    await this.connect();
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this._sock.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  close() {
    if (this._sock) {
      this._sock.end();
      this._sock = null;
    }
  }
}

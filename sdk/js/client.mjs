// Native zero-dependency TypeScript/JavaScript SDK client for Marrow.
// Lazy zero-side-effect startup, persistent multiplexed Unix socket transport,
// structured MarrowError, AbortSignal cancellation, sessions, checkpoints, leases, and batching.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { createTools } from './tools.mjs';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIR, '../..');
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

export const DEFAULT_SOCKET = '/tmp/marrowd.sock';

export const ERROR_CODES = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  VAULT_ERROR: -32001,
  REPLAY_LOCKED: -32005,
  IDEMPOTENCY_CONFLICT: -32009,
  NETWORK_ERROR: -32010,
  ELEMENT_NOT_FOUND: -32011,
  ELEMENT_NOT_INTERACTABLE: -32012,
  SCRIPT_ERROR: -32013,
  SPECULATIVE_LIMIT: -32014,
  SPECULATIVE_BLOCKED: -32015,
  POLICY_BLOCKED: -32016,
  APPROVAL_REQUIRED: -32017,
  PROFILE_LEASED: -32018,
  UNAUTHORIZED: -32019,
  TIER3_ERROR: -32020,
  AUTH_MINT_TIMEOUT: -32022,
  CANCELLED: -32800,
});

/**
 * Structured error preserving Marrow JSON-RPC `code`, `message`, and `data`.
 */
export class MarrowError extends Error {
  constructor(code, message, data = undefined, method = undefined) {
    super(message || 'Marrow RPC error');
    this.name = 'MarrowError';
    this.code = typeof code === 'number' ? code : -1;
    this.data = data;
    this.method = method;
  }

  get reason() {
    return this.data && typeof this.data === 'object' ? this.data.reason : undefined;
  }

  get approvalToken() {
    return this.data && typeof this.data === 'object' ? this.data.approval_token : undefined;
  }

  get isCancelled() {
    return this.code === ERROR_CODES.CANCELLED;
  }

  get isIdempotencyConflict() {
    return this.code === ERROR_CODES.IDEMPOTENCY_CONFLICT;
  }

  get isSpeculativeBlocked() {
    return this.code === ERROR_CODES.SPECULATIVE_BLOCKED;
  }

  get isPolicyBlocked() {
    return this.code === ERROR_CODES.POLICY_BLOCKED;
  }

  get isApprovalRequired() {
    return this.code === ERROR_CODES.APPROVAL_REQUIRED;
  }

  get isProfileLeased() {
    return this.code === ERROR_CODES.PROFILE_LEASED;
  }

  get isUnauthorized() {
    return this.code === ERROR_CODES.UNAUTHORIZED;
  }
}

export function resolveSocketPath(options = {}) {
  const env = options.env || process.env;
  return options.socket || env.MARROW_SOCKET || DEFAULT_SOCKET;
}

export function resolveDaemonBinary(options = {}) {
  const env = options.env || process.env;
  if (options.marrowdBin) return options.marrowdBin;
  if (env.MARROW_DAEMON_BIN) return env.MARROW_DAEMON_BIN;
  const repoBuild = path.join(REPO_ROOT, 'build', 'marrowd');
  if (fs.existsSync(repoBuild)) return repoBuild;
  const localBin = env.HOME ? path.join(env.HOME, '.local', 'bin', 'marrowd') : null;
  if (localBin && fs.existsSync(localBin)) return localBin;
  return 'marrowd';
}

export function resolveCliBinary(options = {}) {
  const env = options.env || process.env;
  if (options.marrowBin) return options.marrowBin;
  if (env.MARROW_BIN) return env.MARROW_BIN;
  const repoBuild = path.join(REPO_ROOT, 'build', 'marrow');
  if (fs.existsSync(repoBuild)) return repoBuild;
  const localBin = env.HOME ? path.join(env.HOME, '.local', 'bin', 'marrow') : null;
  if (localBin && fs.existsSync(localBin)) return localBin;
  return 'marrow';
}

function sleep(ms) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    t.unref();
  });
}

function pickDefined(target, pairs) {
  for (const [key, val] of pairs) {
    if (val !== undefined) target[key] = val;
  }
  return target;
}

function firstDefined(...values) {
  for (const v of values) {
    if (v !== undefined) return v;
  }
  return undefined;
}

function callTransportOpts(opts, extraTimeoutGraceMs = 0) {
  if (!opts || typeof opts !== 'object') return {};
  const out = {};
  if (opts.signal) out.signal = opts.signal;
  const rpcTimeout = firstDefined(opts.rpcTimeoutMs, opts.rpc_timeout_ms);
  if (rpcTimeout !== undefined) {
    out.timeoutMs = rpcTimeout;
  } else if (extraTimeoutGraceMs > 0) {
    const waitMs = firstDefined(opts.timeoutMs, opts.timeout_ms);
    if (typeof waitMs === 'number' && waitMs > 0) {
      out.timeoutMs = waitMs + extraTimeoutGraceMs;
    }
  } else {
    const t = firstDefined(opts.timeoutMs, opts.timeout_ms);
    if (typeof t === 'number' && t > 0) out.timeoutMs = t;
  }
  return out;
}

function normalizeNetPolicy(opts = {}) {
  return firstDefined(opts.netPolicy, opts.net_policy, opts.policy);
}

function parseRemoteAddress(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new RangeError('remote address must be non-empty HOST:PORT');
  if (s.startsWith('tls://')) s = s.slice(6);
  else if (s.startsWith('https://')) s = s.slice(8);
  while (s.endsWith('/')) s = s.slice(0, -1);
  let host;
  let portStr;
  if (s.startsWith('[')) {
    const rb = s.indexOf(']');
    if (rb <= 1 || s[rb + 1] !== ':') {
      throw new RangeError(`invalid remote address: ${raw}`);
    }
    host = s.slice(1, rb);
    portStr = s.slice(rb + 2);
  } else {
    const idx = s.lastIndexOf(':');
    if (idx <= 0 || s.indexOf(':') !== idx) {
      throw new RangeError(`invalid remote address: ${raw}`);
    }
    host = s.slice(0, idx);
    portStr = s.slice(idx + 1);
  }
  const port = Number(portStr);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`invalid remote address: ${raw}`);
  }
  return { host, port };
}

function loadPemInput(val) {
  if (val === undefined || val === null || val === '') return undefined;
  if (Buffer.isBuffer(val)) return val;
  const s = String(val);
  if (s.includes('-----BEGIN ')) return s;
  return fs.readFileSync(s);
}

function writeFilePrivateNoFollow(filePath, data) {
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_TRUNC |
    (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, flags, 0o600);
  try {
    try { fs.fchmodSync(fd, 0o600); } catch {}
    fs.writeFileSync(fd, data);
  } finally {
    fs.closeSync(fd);
  }
}

function readFileNoFollow(filePath) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, flags);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`not a regular file: ${filePath}`);
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Handle returned by `session.checkpoint(...)` with `.restore()`, `.fork()`, and `.delete()`.
 */
export class CheckpointHandle {
  constructor(session, meta) {
    this._session = session;
    this.checkpointId = meta.checkpoint_id;
    this.checkpoint_id = meta.checkpoint_id;
    this.profile = meta.profile || session.profile;
    this.label = meta.label || '';
    this.url = meta.url || '';
    this.bytes = meta.bytes || 0;
    this.createdMs = meta.created_ms || 0;
    this.created_ms = meta.created_ms || 0;
    this.durable = Boolean(meta.durable);
    this.raw = meta;
  }

  restore(opts = {}) {
    const params = {
      profile: this.profile,
      checkpoint_id: this.checkpointId,
    };
    this._session._attachLease(params, opts);
    return this._session.client.call('checkpoint.restore', params, callTransportOpts(opts));
  }

  async fork(opts = {}) {
    const count = firstDefined(opts.count);
    const into = firstDefined(opts.into);
    const policy = normalizeNetPolicy(opts);
    const speculative = firstDefined(
      opts.speculative,
      count !== undefined ? true : (!into ? true : undefined),
    );
    const params = {
      profile: this.profile,
      checkpoint_id: this.checkpointId,
    };
    pickDefined(params, [
      ['into', into],
      ['count', count],
      ['speculative', speculative],
      ['net_policy', policy],
    ]);
    if (policy !== undefined && count !== undefined) {
      params.policy = policy;
    }
    this._session._attachLease(params, opts);
    const res = await this._session.client.call('checkpoint.fork', params, callTransportOpts(opts));
    return this._session._decorateForkResult(res);
  }

  delete(opts = {}) {
    const params = { checkpoint_id: this.checkpointId };
    this._session._attachLease(params, opts);
    return this._session.client.call('checkpoint.delete', params, callTransportOpts(opts));
  }
}

/**
 * Profile-scoped browser session handle.
 */
export class MarrowSession {
  constructor(client, profile, options = {}) {
    if (profile === undefined || profile === null || profile === '') {
      throw new RangeError('MarrowSession requires a non-empty profile id');
    }
    this.client = client;
    this.profile = String(profile);
    this._leaseToken = firstDefined(options.leaseToken, options.lease_token) || undefined;
  }

  get leaseToken() {
    return this._leaseToken;
  }

  _attachLease(params, opts) {
    const tok = firstDefined(opts && opts.leaseToken, opts && opts.lease_token, this._leaseToken);
    if (tok) params.lease_token = tok;
    return params;
  }

  _decorateForkResult(res) {
    if (!res || typeof res !== 'object') return res;
    const client = this.client;
    if (typeof res.profile === 'string' && !Object.prototype.hasOwnProperty.call(res, 'session')) {
      Object.defineProperty(res, 'session', {
        enumerable: false,
        configurable: true,
        get: () => client.session(res.profile),
      });
    }
    if (Array.isArray(res.branches) && !Object.prototype.hasOwnProperty.call(res, 'sessions')) {
      Object.defineProperty(res, 'sessions', {
        enumerable: false,
        configurable: true,
        get: () => res.branches.map(b => client.session(typeof b === 'string' ? b : b.profile)),
      });
    }
    return res;
  }

  open(url, opts = {}) {
    const params = { profile: this.profile, url };
    pickDefined(params, [
      ['tier', opts.tier],
      ['auto_escalate', firstDefined(opts.autoEscalate, opts.auto_escalate)],
      ['require_visual', firstDefined(opts.requireVisual, opts.require_visual)],
      ['snapshot', opts.snapshot],
      ['interactive', opts.interactive],
      ['diff', opts.diff],
      ['format', opts.format],
      ['main_only', firstDefined(opts.mainOnly, opts.main_only)],
      ['sanitize', opts.sanitize],
      ['untrusted_boundaries', firstDefined(opts.untrustedBoundaries, opts.untrusted_boundaries)],
      ['effects', opts.effects],
      ['idempotency_key', firstDefined(opts.idempotencyKey, opts.idempotency_key)],
      ['approval_token', firstDefined(opts.approvalToken, opts.approval_token)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('open', params, callTransportOpts(opts));
  }

  act(action, refOrLocator, valueOrOpts = undefined, maybeOpts = undefined) {
    let value;
    let opts;
    if (
      maybeOpts === undefined &&
      valueOrOpts !== null &&
      typeof valueOrOpts === 'object' &&
      (action === 'click' || action === 'submit' || action === 'eval')
    ) {
      opts = valueOrOpts;
      value = undefined;
    } else {
      value = valueOrOpts;
      opts = maybeOpts || {};
    }
    const params = {
      profile: this.profile,
      action,
      ref: refOrLocator,
    };
    pickDefined(params, [
      ['value', value],
      ['snapshot', opts.snapshot],
      ['interactive', opts.interactive],
      ['diff', opts.diff],
      ['sanitize', opts.sanitize],
      ['untrusted_boundaries', firstDefined(opts.untrustedBoundaries, opts.untrusted_boundaries)],
      ['effects', opts.effects],
      ['idempotency_key', firstDefined(opts.idempotencyKey, opts.idempotency_key)],
      ['approval_token', firstDefined(opts.approvalToken, opts.approval_token)],
      ['dry_run', firstDefined(opts.dryRun, opts.dry_run)],
      ['auto_escalate', firstDefined(opts.autoEscalate, opts.auto_escalate)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('act', params, callTransportOpts(opts));
  }

  click(target, opts = {}) {
    return this.act('click', target, undefined, opts);
  }

  type(target, value, opts = {}) {
    return this.act('type', target, String(value), opts);
  }

  select(target, value, opts = {}) {
    return this.act('select', target, String(value), opts);
  }

  submit(target, opts = {}) {
    return this.act('submit', target, undefined, opts);
  }

  eval(expr, opts = {}) {
    return this.act('eval', expr, undefined, opts);
  }

  preview(action, target, valueOrOpts = undefined, maybeOpts = undefined) {
    let value;
    let opts;
    if (
      maybeOpts === undefined &&
      valueOrOpts !== null &&
      typeof valueOrOpts === 'object' &&
      (action === 'click' || action === 'submit' || action === 'eval')
    ) {
      opts = valueOrOpts;
      value = undefined;
    } else {
      value = valueOrOpts;
      opts = maybeOpts || {};
    }
    const params = {
      profile: this.profile,
      action,
      ref: target,
    };
    pickDefined(params, [
      ['value', value],
      ['snapshot', opts.snapshot],
      ['interactive', opts.interactive],
      ['sanitize', opts.sanitize],
      ['untrusted_boundaries', firstDefined(opts.untrustedBoundaries, opts.untrusted_boundaries)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('preview', params, callTransportOpts(opts));
  }

  snapshot(opts = {}) {
    const params = { profile: this.profile };
    pickDefined(params, [
      ['interactive', opts.interactive],
      ['diff', opts.diff],
      ['format', opts.format],
      ['main_only', firstDefined(opts.mainOnly, opts.main_only)],
      ['scope', opts.scope],
      ['sanitize', opts.sanitize],
      ['untrusted_boundaries', firstDefined(opts.untrustedBoundaries, opts.untrusted_boundaries)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('snapshot', params, callTransportOpts(opts));
  }

  wait(opts = {}) {
    const params = { profile: this.profile };
    const waitTimeout = firstDefined(opts.timeoutMs, opts.timeout_ms);
    pickDefined(params, [
      ['selector', opts.selector],
      ['text', opts.text],
      ['url', opts.url],
      ['idle', opts.idle],
      ['timeout_ms', waitTimeout],
      ['snapshot', opts.snapshot],
      ['interactive', opts.interactive],
      ['diff', opts.diff],
      ['sanitize', opts.sanitize],
      ['untrusted_boundaries', firstDefined(opts.untrustedBoundaries, opts.untrusted_boundaries)],
      ['effects', opts.effects],
      ['idempotency_key', firstDefined(opts.idempotencyKey, opts.idempotency_key)],
      ['approval_token', firstDefined(opts.approvalToken, opts.approval_token)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('wait', params, callTransportOpts(opts, 5000));
  }

  fetch(method, urlOrOpts, maybeOpts = undefined) {
    let effMethod = method;
    let effUrl = urlOrOpts;
    let opts = maybeOpts || {};
    if (typeof urlOrOpts !== 'string') {
      effUrl = method;
      effMethod = 'GET';
      opts = urlOrOpts || {};
    }
    const params = {
      profile: this.profile,
      method: effMethod,
      url: effUrl,
    };
    const fetchTimeout = firstDefined(opts.timeoutMs, opts.timeout_ms);
    pickDefined(params, [
      ['headers', opts.headers],
      ['body', opts.body],
      ['json', opts.json],
      ['body_text', firstDefined(opts.bodyText, opts.body_text)],
      ['timeout_ms', fetchTimeout],
      ['effects', opts.effects],
      ['idempotency_key', firstDefined(opts.idempotencyKey, opts.idempotency_key)],
      ['approval_token', firstDefined(opts.approvalToken, opts.approval_token)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('fetch', params, callTransportOpts(opts, 5000));
  }

  screenshot(outPathOrOpts = undefined, maybeOpts = undefined) {
    let outPath;
    let opts;
    if (typeof outPathOrOpts === 'string') {
      outPath = outPathOrOpts;
      opts = maybeOpts || {};
    } else {
      outPath = outPathOrOpts && outPathOrOpts.out;
      opts = outPathOrOpts || {};
    }
    const params = { profile: this.profile };
    pickDefined(params, [
      ['out', outPath],
      ['full_page', firstDefined(opts.fullPage, opts.full_page)],
      ['auto_escalate', firstDefined(opts.autoEscalate, opts.auto_escalate)],
      ['require_visual', firstDefined(opts.requireVisual, opts.require_visual)],
      ['effects', opts.effects],
    ]);
    this._attachLease(params, opts);
    return this.client.call('screenshot', params, callTransportOpts(opts));
  }

  console(opts = {}) {
    const params = { profile: this.profile };
    this._attachLease(params, opts);
    return this.client.call('console', params, callTransportOpts(opts));
  }

  html(opts = {}) {
    const params = { profile: this.profile };
    this._attachLease(params, opts);
    return this.client.call('html', params, callTransportOpts(opts));
  }

  evict(opts = {}) {
    const params = { profile: this.profile };
    pickDefined(params, [
      ['effects', opts.effects],
      ['idempotency_key', firstDefined(opts.idempotencyKey, opts.idempotency_key)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('evict', params, callTransportOpts(opts));
  }

  profileInfo(opts = {}) {
    return this.client.getProfile(this.profile, opts);
  }

  exportProfile(opts = {}) {
    return this.client.exportProfile(this.profile, {
      ...opts,
      leaseToken: firstDefined(opts.leaseToken, opts.lease_token, this._leaseToken),
    });
  }

  policySet(policy, opts = {}) {
    const params = { profile: this.profile, policy };
    this._attachLease(params, opts);
    return this.client.call('policy.set', params, callTransportOpts(opts));
  }

  policyGet(opts = {}) {
    const params = { profile: this.profile };
    this._attachLease(params, opts);
    return this.client.call('policy.get', params, callTransportOpts(opts));
  }

  policyClear(opts = {}) {
    const params = { profile: this.profile };
    this._attachLease(params, opts);
    return this.client.call('policy.clear', params, callTransportOpts(opts));
  }

  async checkpoint(opts = {}) {
    const params = { profile: this.profile };
    pickDefined(params, [
      ['label', opts.label],
      ['durable', opts.durable],
    ]);
    this._attachLease(params, opts);
    const meta = await this.client.call('checkpoint.create', params, callTransportOpts(opts));
    return new CheckpointHandle(this, meta);
  }

  checkpoints(opts = {}) {
    return this.client.listCheckpoints(this.profile, opts);
  }

  async fork(opts = {}) {
    const count = firstDefined(opts.count);
    const into = firstDefined(opts.into);
    const policy = normalizeNetPolicy(opts);
    const speculative = firstDefined(
      opts.speculative,
      count !== undefined ? true : (!into ? true : undefined),
    );
    const params = { profile: this.profile };
    pickDefined(params, [
      ['checkpoint_id', firstDefined(opts.checkpointId, opts.checkpoint_id)],
      ['into', into],
      ['count', count],
      ['speculative', speculative],
      ['net_policy', policy],
    ]);
    if (policy !== undefined && count !== undefined) {
      params.policy = policy;
    }
    this._attachLease(params, opts);
    const res = await this.client.call('checkpoint.fork', params, callTransportOpts(opts));
    return this._decorateForkResult(res);
  }

  discardAllBranches(opts = {}) {
    return this.client.discardAllBranches(this.profile, {
      ...opts,
      leaseToken: firstDefined(opts.leaseToken, opts.lease_token, this._leaseToken),
    });
  }

  authMint(url, opts = {}) {
    const params = { profile: this.profile, url };
    const authTimeout = firstDefined(opts.timeoutMs, opts.timeout_ms);
    pickDefined(params, [
      ['cdp', opts.cdp],
      ['bin', opts.bin],
      ['user_data_dir', firstDefined(opts.userDataDir, opts.user_data_dir)],
      ['headed', opts.headed],
      ['origins', opts.origins],
      ['wait_url', firstDefined(opts.waitUrl, opts.wait_url)],
      ['wait_selector', firstDefined(opts.waitSelector, opts.wait_selector)],
      ['wait_cookie', firstDefined(opts.waitCookie, opts.wait_cookie)],
      ['timeout_ms', authTimeout],
      ['effects', opts.effects],
      ['approval_token', firstDefined(opts.approvalToken, opts.approval_token)],
    ]);
    this._attachLease(params, opts);
    return this.client.call('auth.mint', params, callTransportOpts(opts, 5000));
  }

  toJSON() {
    return { profile: this.profile, leased: Boolean(this._leaseToken) };
  }

  [INSPECT_CUSTOM]() {
    return `MarrowSession { profile: ${JSON.stringify(this.profile)}, leased: ${Boolean(this._leaseToken)} }`;
  }
}

/**
 * Leased session returned by `await marrow.acquireLease(...)` with fencing token enforcement,
 * `.renew()`, `.release()`, and `Symbol.asyncDispose`. Never prints `lease_token` in inspect/JSON.
 */
export class MarrowLeaseSession extends MarrowSession {
  constructor(client, leaseInfo) {
    super(client, leaseInfo.profile, { leaseToken: leaseInfo.lease_token });
    this.pool = leaseInfo.pool || 'default';
    this.owner = leaseInfo.owner || '';
    this.ttlMs = leaseInfo.ttl_ms;
    this.expiresInMs = leaseInfo.expires_in_ms;
    this.released = false;
  }

  async renew(opts = {}) {
    const res = await this.client.renewLease(this.profile, this._leaseToken, opts);
    if (res && typeof res === 'object') {
      if (typeof res.ttl_ms === 'number') this.ttlMs = res.ttl_ms;
      if (typeof res.expires_in_ms === 'number') this.expiresInMs = res.expires_in_ms;
    }
    return res;
  }

  async release(opts = {}) {
    if (this.released) return { ok: true, profile: this.profile, already_released: true };
    const res = await this.client.releaseLease(this.profile, this._leaseToken, opts);
    this.released = true;
    return res;
  }

  async [Symbol.asyncDispose]() {
    if (!this.released) {
      await this.release();
    }
  }

  toJSON() {
    return {
      profile: this.profile,
      pool: this.pool,
      owner: this.owner,
      ttlMs: this.ttlMs,
      expiresInMs: this.expiresInMs,
      released: this.released,
    };
  }

  [INSPECT_CUSTOM]() {
    return `MarrowLeaseSession { profile: ${JSON.stringify(this.profile)}, pool: ${JSON.stringify(this.pool)}, owner: ${JSON.stringify(this.owner)}, released: ${this.released} }`;
  }
}

/**
 * Persistent multiplexed Unix-socket client for Marrow with lazy connection/daemon management.
 * Constructing `new MarrowClient(opts)` touches ZERO files, sockets, or processes.
 */
export class MarrowClient {
  constructor(options = {}) {
    this._options = { ...options };
    this._sock = null;
    this._lineChunks = [];
    this._nextId = 1;
    this._pending = new Map();
    this._connectPromise = null;
    this._closed = false;
    this._socketPath = null;
    this._socketConnectCount = 0;

    // Managed daemon state (populated strictly lazily on first operation).
    this._child = null;
    this._childExitPromise = null;
    this._childExited = false;
    this._childExitInfo = null;
    this._ownedDir = null;
    this._exitHandler = null;
  }

  get connected() {
    return Boolean(this._sock && !this._sock.destroyed);
  }

  get managed() {
    return Boolean(this._child);
  }

  get socketPath() {
    if (this._remoteConfig()) return `tls://${this._remoteConfig().remote}`;
    return this._socketPath || resolveSocketPath(this._options);
  }

  get isRemote() {
    return Boolean(this._remoteConfig());
  }

  _remoteConfig() {
    const o = this._options;
    const env = o.env || process.env;
    const explicitRemote = o.remote;
    const envRemote = !o.socket ? env.MARROW_REMOTE : undefined;
    const remote = firstDefined(explicitRemote, envRemote);
    if (!remote) return null;
    const authTokenFile = firstDefined(o.authTokenFile, o.auth_token_file, env.MARROW_AUTH_TOKEN_FILE);
    let authToken = firstDefined(o.authToken, o.auth_token);
    if (authToken === undefined && authTokenFile) {
      authToken = readFileNoFollow(authTokenFile).toString('utf8').trim();
    }
    if (authToken === undefined && env.MARROW_AUTH_TOKEN) {
      authToken = String(env.MARROW_AUTH_TOKEN).trim();
    }
    return {
      remote: String(remote).trim(),
      tlsCa: firstDefined(o.tlsCa, o.tls_ca, env.MARROW_TLS_CA),
      tlsClientCert: firstDefined(o.tlsClientCert, o.tls_client_cert, env.MARROW_TLS_CLIENT_CERT),
      tlsClientKey: firstDefined(o.tlsClientKey, o.tls_client_key, env.MARROW_TLS_CLIENT_KEY),
      tlsServername: firstDefined(o.tlsServername, o.tls_servername),
      authToken: authToken !== undefined ? String(authToken) : '',
    };
  }

  get socketConnectCount() {
    return this._socketConnectCount;
  }

  get managedPid() {
    return this._child ? this._child.pid : null;
  }

  get managedDir() {
    return this._ownedDir;
  }

  _hasSpawnConfig() {
    const o = this._options;
    return Boolean(
      o.spawn === true ||
      o.managed === true ||
      o.vault ||
      o.masterKey ||
      o.marrowdBin ||
      o.maxWorkers !== undefined ||
      o.threads !== undefined ||
      o.maxRssMb !== undefined ||
      o.jsHeapMb !== undefined ||
      o.settleMs !== undefined ||
      o.cdpPort !== undefined ||
      o.metricsPort !== undefined ||
      o.policy ||
      o.sanitizeDefault ||
      (Array.isArray(o.extraArgs) && o.extraArgs.length > 0),
    );
  }

  async connect() {
    if (this._closed) {
      throw new MarrowError(-1, 'MarrowClient is closed');
    }
    if (this._sock && !this._sock.destroyed) return;
    if (this._connectPromise) return this._connectPromise;
    this._connectPromise = this._ensureConnected();
    try {
      await this._connectPromise;
    } finally {
      this._connectPromise = null;
    }
  }

  async _ensureConnected() {
    const o = this._options;
    const env = o.env || process.env;
    const remoteCfg = this._remoteConfig();
    if (remoteCfg) {
      await this._dialRemote(remoteCfg);
      return;
    }
    const explicitSocket = o.socket || env.MARROW_SOCKET || null;

    if (this._child && !this._childExited && this._socketPath) {
      await this._dial(this._socketPath);
      return;
    }

    const forceSpawn = o.spawn === true || o.managed === true || (!explicitSocket && this._hasSpawnConfig() && o.spawn !== false);
    if (forceSpawn) {
      await this._spawnManagedDaemon(o.socket || undefined);
      await this._dial(this._socketPath);
      return;
    }

    const targetSocket = explicitSocket || DEFAULT_SOCKET;
    try {
      await this._dial(targetSocket);
      this._socketPath = targetSocket;
      return;
    } catch (err) {
      const canAutoSpawn = o.spawn !== false && (!explicitSocket || o.spawn === 'if-missing');
      const unreachable = err && (err.code === 'ENOENT' || err.code === 'ECONNREFUSED');
      if (!canAutoSpawn || !unreachable) {
        throw new MarrowError(
          -1,
          `Cannot reach marrowd at ${targetSocket}: ${err.message}`,
          { socket: targetSocket, errno: err.code },
        );
      }
      await this._spawnManagedDaemon(explicitSocket || undefined);
      await this._dial(this._socketPath);
    }
  }

  async _spawnManagedDaemon(explicitSocket = undefined) {
    const o = this._options;
    const env = o.env || process.env;
    const bin = resolveDaemonBinary(o);
    let ownedDir = null;
    if (!explicitSocket || !o.vault) {
      ownedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marrow-sdk-'));
      try { fs.chmodSync(ownedDir, 0o700); } catch {}
    }

    const socket = explicitSocket || path.join(ownedDir, 'marrowd.sock');
    const vault = o.vault || path.join(ownedDir, 'vault.db');
    const logPath = o.logPath || (ownedDir ? path.join(ownedDir, 'marrowd.log') : null);
    const startupTimeoutMs = o.startupTimeoutMs || 15000;
    const masterKey = o.masterKey || env.MARROW_MASTER_KEY || crypto.randomBytes(24).toString('hex');

    const args = ['--socket', socket, '--vault', vault];
    if (o.maxWorkers !== undefined) args.push('--max-workers', String(o.maxWorkers));
    if (o.threads !== undefined) args.push('--threads', String(o.threads));
    if (o.maxRssMb !== undefined) args.push('--max-rss-mb', String(o.maxRssMb));
    if (o.jsHeapMb !== undefined) args.push('--js-heap-mb', String(o.jsHeapMb));
    if (o.settleMs !== undefined) args.push('--settle-ms', String(o.settleMs));
    if (o.cdpPort !== undefined) args.push('--cdp-port', String(o.cdpPort));
    if (o.metricsPort !== undefined) args.push('--metrics-port', String(o.metricsPort));
    if (o.maxCheckpoints !== undefined) args.push('--max-checkpoints', String(o.maxCheckpoints));
    if (o.maxCheckpointMb !== undefined) args.push('--max-checkpoint-mb', String(o.maxCheckpointMb));
    if (o.maxSpeculative !== undefined) args.push('--max-speculative', String(o.maxSpeculative));
    if (o.tier3Bin) args.push('--tier3-bin', o.tier3Bin);
    if (o.tier3Cdp) args.push('--tier3-cdp', o.tier3Cdp);
    if (o.noWasm) args.push('--no-wasm');
    if (o.autoEscalate) args.push('--auto-escalate');
    if (o.autoDemote === false) args.push('--no-auto-demote');
    if (o.policy) args.push('--policy', o.policy);
    if (o.sanitizeDefault) args.push('--sanitize-default');
    if (Array.isArray(o.extraArgs)) args.push(...o.extraArgs);

    let logFd = null;
    let stdio = ['ignore', 'ignore', 'ignore'];
    if (logPath) {
      logFd = fs.openSync(logPath, 'a', 0o600);
      stdio = ['ignore', logFd, logFd];
    }

    let child;
    try {
      child = spawn(bin, args, {
        stdio,
        env: { ...env, MARROW_MASTER_KEY: masterKey },
      });
    } catch (err) {
      if (logFd !== null) try { fs.closeSync(logFd); } catch {}
      if (ownedDir) try { fs.rmSync(ownedDir, { recursive: true, force: true }); } catch {}
      throw new MarrowError(-1, `Failed to spawn marrowd (${bin}): ${err.message}`);
    }
    if (logFd !== null) {
      try { fs.closeSync(logFd); } catch {}
    }

    this._child = child;
    this._ownedDir = ownedDir;
    this._socketPath = socket;
    this._childExited = false;
    this._childExitInfo = null;
    this._childExitPromise = new Promise(resolve => {
      child.once('exit', (code, signal) => {
        this._childExited = true;
        this._childExitInfo = { code, signal };
        resolve(this._childExitInfo);
      });
      child.once('error', err => {
        this._childExited = true;
        this._childExitInfo = { code: -1, signal: null, error: err };
        resolve(this._childExitInfo);
      });
    });

    this._exitHandler = () => {
      if (this._child && !this._childExited) {
        try { this._child.kill('SIGTERM'); } catch {}
      }
    };
    process.once('exit', this._exitHandler);

    const deadline = Date.now() + startupTimeoutMs;
    let ready = false;
    while (Date.now() < deadline) {
      if (this._childExited) {
        const info = this._childExitInfo || {};
        await this._teardownManaged(500);
        throw new MarrowError(
          -1,
          `marrowd exited early during startup (code=${info.code}, signal=${info.signal})`,
        );
      }
      if (fs.existsSync(socket)) {
        const probeOk = await this._probeSocket(socket);
        if (probeOk) {
          ready = true;
          break;
        }
      }
      await sleep(15);
    }

    if (!ready) {
      await this._teardownManaged(1000);
      throw new MarrowError(-1, `Timed out waiting for marrowd socket at ${socket}`);
    }
  }

  _probeSocket(socketPath) {
    return new Promise(resolve => {
      const s = net.createConnection(socketPath);
      const done = ok => {
        try { s.destroy(); } catch {}
        resolve(ok);
      };
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
  }

  _dialRemote(cfg) {
    const { host, port } = parseRemoteAddress(cfg.remote);
    const tlsOpts = {
      host,
      port,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    };
    const ca = loadPemInput(cfg.tlsCa);
    if (ca) tlsOpts.ca = ca;
    const cert = loadPemInput(cfg.tlsClientCert);
    const key = loadPemInput(cfg.tlsClientKey);
    if (cert || key) {
      if (!cert || !key) {
        return Promise.reject(new MarrowError(-1, 'tlsClientCert and tlsClientKey must both be provided for mTLS'));
      }
      tlsOpts.cert = cert;
      tlsOpts.key = key;
    }
    if (cfg.tlsServername) {
      tlsOpts.servername = cfg.tlsServername;
    } else if (!net.isIP(host)) {
      tlsOpts.servername = host;
    }

    return new Promise((resolve, reject) => {
      const sock = tls.connect(tlsOpts);
      let settled = false;

      const onInitialError = err => {
        if (!settled) {
          settled = true;
          try { sock.destroy(); } catch {}
          reject(new MarrowError(
            ERROR_CODES.NETWORK_ERROR,
            `TLS connection to ${cfg.remote} failed: ${err.message}`,
            { remote: cfg.remote, code: err.code },
          ));
        }
      };

      sock.once('error', onInitialError);
      sock.once('secureConnect', async () => {
        settled = true;
        sock.off('error', onInitialError);
        try { sock.setNoDelay(true); } catch {}
        this._sock = sock;
        this._lineChunks = [];
        this._socketConnectCount += 1;

        sock.on('data', chunk => this._onData(chunk));
        sock.on('error', err => {
          this._rejectAllPending(new MarrowError(-1, `Marrow TLS socket error: ${err.message}`));
        });
        sock.on('close', () => {
          if (this._sock === sock) {
            this._sock = null;
            this._lineChunks = [];
          }
          this._rejectAllPending(new MarrowError(-1, 'Marrow remote TLS socket closed'));
        });

        if (cfg.authToken) {
          try {
            await this._sendRpcOnConnectedSocket('auth.bearer', { token: cfg.authToken }, { timeoutMs: 10000 });
          } catch (authErr) {
            this._sock = null;
            try { sock.destroy(); } catch {}
            reject(authErr);
            return;
          }
        }
        resolve();
      });
    });
  }

  _dial(socketPath) {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(socketPath);
      let settled = false;

      const onInitialError = err => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      sock.once('error', onInitialError);
      sock.once('connect', () => {
        settled = true;
        sock.off('error', onInitialError);
        this._sock = sock;
        this._lineChunks = [];
        this._socketConnectCount += 1;

        sock.on('data', chunk => this._onData(chunk));
        sock.on('error', err => {
          this._rejectAllPending(new MarrowError(-1, `Marrow socket error: ${err.message}`));
        });
        sock.on('close', () => {
          if (this._sock === sock) {
            this._sock = null;
            this._lineChunks = [];
          }
          this._rejectAllPending(new MarrowError(-1, 'Marrow daemon socket closed'));
        });
        resolve();
      });
    });
  }

  _onData(chunk) {
    let start = 0;
    let nl;
    while ((nl = chunk.indexOf(0x0a, start)) !== -1) {
      let lineBuf;
      if (this._lineChunks.length > 0) {
        this._lineChunks.push(chunk.subarray(start, nl));
        lineBuf = Buffer.concat(this._lineChunks);
        this._lineChunks = [];
      } else {
        lineBuf = chunk.subarray(start, nl);
      }
      start = nl + 1;
      this._handleLine(lineBuf);
    }
    if (start < chunk.length) {
      this._lineChunks.push(chunk.subarray(start));
    }
  }

  _handleLine(lineBuf) {
    if (lineBuf.length === 0) return;
    let msg;
    try {
      msg = JSON.parse(lineBuf.toString('utf8'));
    } catch {
      return;
    }
    const entry = this._pending.get(msg.id);
    if (!entry) return;
    this._pending.delete(msg.id);
    entry.cleanup();
    if (msg.error) {
      entry.reject(new MarrowError(msg.error.code, msg.error.message, msg.error.data, entry.method));
    } else {
      entry.resolve(msg.result);
    }
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this._pending.entries()) {
      this._pending.delete(id);
      entry.cleanup();
      entry.reject(err);
    }
  }

  _sendCancelFrame(targetId) {
    if (!this._sock || this._sock.destroyed) return;
    const cancelId = this._nextId++;
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id: cancelId,
      method: 'cancel',
      params: { id: targetId },
    }) + '\n';
    try {
      this._sock.write(payload);
    } catch {}
  }

  /**
   * Low-level multiplexed JSON-RPC call supporting `AbortSignal` and `timeoutMs`.
   */
  async call(method, params = {}, opts = {}) {
    const signal = opts && opts.signal;
    if (signal && signal.aborted) {
      throw new MarrowError(
        ERROR_CODES.CANCELLED,
        'request cancelled',
        { cancelled: true },
        method,
      );
    }

    await this.connect();

    if (signal && signal.aborted) {
      throw new MarrowError(
        ERROR_CODES.CANCELLED,
        'request cancelled',
        { cancelled: true },
        method,
      );
    }

    return this._sendRpcOnConnectedSocket(method, params, opts);
  }

  _sendRpcOnConnectedSocket(method, params = {}, opts = {}) {
    const signal = opts && opts.signal;
    const id = this._nextId++;
    const wire = JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params: params === undefined || params === null ? {} : params,
    }) + '\n';

    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutTimer = null;
      let cancelGraceTimer = null;
      let cancelSent = false;

      const cleanup = () => {
        if (timeoutTimer !== null) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
        if (cancelGraceTimer !== null) {
          clearTimeout(cancelGraceTimer);
          cancelGraceTimer = null;
        }
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const finishResolve = val => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      };

      const finishReject = err => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const triggerCancel = (code, message, data) => {
        if (settled || cancelSent) return;
        cancelSent = true;
        this._sendCancelFrame(id);
        cancelGraceTimer = setTimeout(() => {
          this._pending.delete(id);
          finishReject(new MarrowError(code, message, data, method));
        }, 400);
        cancelGraceTimer.unref();
      };

      const onAbort = () => {
        triggerCancel(ERROR_CODES.CANCELLED, 'request cancelled', { cancelled: true });
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const timeoutMs = opts && typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : 0;
      if (timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
          triggerCancel(ERROR_CODES.CANCELLED, `request timed out after ${timeoutMs}ms`, {
            cancelled: true,
            timeout_ms: timeoutMs,
          });
        }, timeoutMs);
        timeoutTimer.unref();
      }

      this._pending.set(id, {
        method,
        resolve: finishResolve,
        reject: finishReject,
        cleanup,
      });

      try {
        this._sock.write(wire);
      } catch (err) {
        this._pending.delete(id);
        finishReject(new MarrowError(-1, `Failed writing to marrowd socket: ${err.message}`, undefined, method));
      }
    });
  }

  // ---- Profile & Daemon Operations ----

  createProfiles(count = 1, opts = {}) {
    const params = { count };
    if (Array.isArray(opts.proxies) && opts.proxies.length > 0) {
      params.proxies = opts.proxies;
    }
    return this.call('profile.create', params, callTransportOpts(opts));
  }

  getProfile(profile, opts = {}) {
    return this.call('profile.get', { profile: String(profile) }, callTransportOpts(opts));
  }

  async exportProfile(profile, opts = {}) {
    const env = this._options.env || process.env;
    const outPath = firstDefined(opts.out, opts.path);
    const passEnv = firstDefined(opts.passphraseEnv, opts.passphrase_env) || 'MARROW_BUNDLE_KEY';
    const directPass = firstDefined(opts.passphrase, env[passEnv]);
    const params = { profile: String(profile) };
    const isRem = this.isRemote;
    if (!isRem && outPath) params.out = path.resolve(String(outPath));
    if (directPass) params.passphrase = String(directPass);
    else params.passphrase_env = passEnv;
    pickDefined(params, [
      ['include_checkpoints', firstDefined(opts.includeCheckpoints, opts.include_checkpoints)],
      ['no_proxy', firstDefined(opts.noProxy, opts.no_proxy)],
      ['lease_token', firstDefined(opts.leaseToken, opts.lease_token)],
    ]);
    const res = await this.call('profile.export', params, callTransportOpts(opts));
    if (isRem && outPath && res && typeof res.bundle_b64 === 'string') {
      const dest = path.resolve(String(outPath));
      const buf = Buffer.from(res.bundle_b64, 'base64');
      writeFilePrivateNoFollow(dest, buf);
      const clean = { ...res, path: dest, bytes: buf.length };
      delete clean.bundle_b64;
      return clean;
    }
    return res;
  }

  importProfile(fileOrOpts, maybeOpts = {}) {
    const opts = typeof fileOrOpts === 'string'
      ? { ...maybeOpts, path: fileOrOpts }
      : { ...(fileOrOpts || {}), ...(maybeOpts || {}) };
    const env = this._options.env || process.env;
    const srcPath = firstDefined(opts.path, opts.file);
    const passEnv = firstDefined(opts.passphraseEnv, opts.passphrase_env) || 'MARROW_BUNDLE_KEY';
    const directPass = firstDefined(opts.passphrase, env[passEnv]);
    const params = {};
    if (opts.bundle_b64 || opts.bundleB64) {
      params.bundle_b64 = firstDefined(opts.bundleB64, opts.bundle_b64);
    } else if (srcPath) {
      const abs = path.resolve(String(srcPath));
      if (this.isRemote) {
        params.bundle_b64 = readFileNoFollow(abs).toString('base64');
      } else {
        params.path = abs;
      }
    }
    if (directPass) params.passphrase = String(directPass);
    else params.passphrase_env = passEnv;
    pickDefined(params, [
      ['as', firstDefined(opts.as, opts.profile) !== undefined ? String(firstDefined(opts.as, opts.profile)) : undefined],
      ['overwrite', opts.overwrite],
      ['lease_token', firstDefined(opts.leaseToken, opts.lease_token)],
    ]);
    return this.call('profile.import', params, callTransportOpts(opts));
  }

  stats(opts = {}) {
    return this.call('stats', {}, callTransportOpts(opts));
  }

  /**
   * Runs `marrow [--socket PATH | --remote HOST:PORT ...] doctor --json` read-only without auto-spawning `marrowd`.
   */
  doctor(opts = {}) {
    const cliBin = resolveCliBinary(this._options);
    const remoteCfg = this._remoteConfig();
    const baseEnv = this._options.env || process.env;
    const env = { ...baseEnv };
    let args;
    if (remoteCfg) {
      args = ['--remote', remoteCfg.remote];
      if (typeof remoteCfg.tlsCa === 'string' && !remoteCfg.tlsCa.includes('-----BEGIN ')) {
        args.push('--tls-ca', remoteCfg.tlsCa);
      }
      if (typeof remoteCfg.tlsClientCert === 'string' && !remoteCfg.tlsClientCert.includes('-----BEGIN ')) {
        args.push('--tls-client-cert', remoteCfg.tlsClientCert);
      }
      if (typeof remoteCfg.tlsClientKey === 'string' && !remoteCfg.tlsClientKey.includes('-----BEGIN ')) {
        args.push('--tls-client-key', remoteCfg.tlsClientKey);
      }
      if (remoteCfg.authToken) env.MARROW_AUTH_TOKEN = remoteCfg.authToken;
      args.push('doctor', '--json');
    } else {
      args = ['--socket', this.socketPath, 'doctor', '--json'];
    }
    if (opts.strict) args.push('--strict');
    const timeoutMs = firstDefined(opts.timeoutMs, 15000);

    return new Promise((resolve, reject) => {
      const child = spawn(cliBin, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { err += d; });

      let timer = null;
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
          reject(new MarrowError(ERROR_CODES.CANCELLED, `marrow doctor timed out after ${timeoutMs}ms`, { cancelled: true }, 'doctor'));
        }, timeoutMs);
        timer.unref();
      }

      child.once('error', spawnErr => {
        if (timer) clearTimeout(timer);
        reject(new MarrowError(-1, `Failed to run ${cliBin} doctor: ${spawnErr.message}`, undefined, 'doctor'));
      });

      child.once('close', code => {
        if (timer) clearTimeout(timer);
        const so = out.trim();
        const se = err.trim();
        if (so) {
          try {
            const parsed = JSON.parse(so);
            if (code === 0 || (parsed && typeof parsed === 'object' && 'ok' in parsed)) {
              return resolve(parsed);
            }
          } catch {}
        }
        if (se) {
          try {
            const errObj = JSON.parse(se);
            if (errObj && errObj.error) {
              return reject(new MarrowError(errObj.error.code, errObj.error.message, errObj.error.data, 'doctor'));
            }
          } catch {}
        }
        reject(new MarrowError(code || -1, se || so || `marrow doctor exited with code ${code}`, undefined, 'doctor'));
      });
    });
  }

  // ---- Sessions & Leases ----

  session(profile, opts = {}) {
    return new MarrowSession(this, profile, opts);
  }

  async acquireLease(opts = {}) {
    const params = {};
    pickDefined(params, [
      ['pool', opts.pool],
      ['profile', opts.profile !== undefined ? String(opts.profile) : undefined],
      ['owner', opts.owner],
      ['ttl_ms', firstDefined(opts.ttlMs, opts.ttl_ms)],
      ['auto_create', firstDefined(opts.autoCreate, opts.auto_create)],
    ]);
    const res = await this.call('lease.acquire', params, callTransportOpts(opts));
    return new MarrowLeaseSession(this, res);
  }

  renewLease(profile, leaseToken, opts = {}) {
    const params = {
      profile: String(profile),
      lease_token: leaseToken,
      token: leaseToken,
    };
    pickDefined(params, [['ttl_ms', firstDefined(opts.ttlMs, opts.ttl_ms)]]);
    return this.call('lease.renew', params, callTransportOpts(opts));
  }

  releaseLease(profile, leaseToken, opts = {}) {
    const params = {
      profile: String(profile),
      lease_token: leaseToken,
      token: leaseToken,
    };
    pickDefined(params, [['evict', opts.evict]]);
    return this.call('lease.release', params, callTransportOpts(opts));
  }

  listLeases(opts = {}) {
    const params = {};
    pickDefined(params, [['pool', opts.pool]]);
    return this.call('lease.list', params, callTransportOpts(opts));
  }

  // ---- Checkpoints & Speculative Branches ----

  listCheckpoints(profile = undefined, opts = {}) {
    const params = {};
    if (profile !== undefined && profile !== null && profile !== '') {
      params.profile = String(profile);
    }
    return this.call('checkpoint.list', params, callTransportOpts(opts));
  }

  deleteCheckpoint(checkpointId, opts = {}) {
    return this.call('checkpoint.delete', { checkpoint_id: checkpointId }, callTransportOpts(opts));
  }

  promoteBranch(branchProfile, opts = {}) {
    const params = { profile: String(branchProfile) };
    pickDefined(params, [
      ['into', opts.into !== undefined ? String(opts.into) : undefined],
      ['lease_token', firstDefined(opts.leaseToken, opts.lease_token)],
    ]);
    return this.call('checkpoint.promote', params, callTransportOpts(opts));
  }

  discardBranch(branchProfile, opts = {}) {
    const params = { profile: String(branchProfile) };
    pickDefined(params, [['lease_token', firstDefined(opts.leaseToken, opts.lease_token)]]);
    return this.call('checkpoint.discard', params, callTransportOpts(opts));
  }

  discardAllBranches(parentProfile, opts = {}) {
    const p = String(parentProfile);
    const params = { parent: p, profile: p };
    pickDefined(params, [['lease_token', firstDefined(opts.leaseToken, opts.lease_token)]]);
    return this.call('checkpoint.discard_all', params, callTransportOpts(opts));
  }

  // ---- Global Policies ----

  policySet(policy, opts = {}) {
    const params = { policy };
    if (opts.profile !== undefined) params.profile = String(opts.profile);
    pickDefined(params, [['lease_token', firstDefined(opts.leaseToken, opts.lease_token)]]);
    return this.call('policy.set', params, callTransportOpts(opts));
  }

  policyGet(opts = {}) {
    const params = {};
    if (opts.profile !== undefined) params.profile = String(opts.profile);
    pickDefined(params, [['lease_token', firstDefined(opts.leaseToken, opts.lease_token)]]);
    return this.call('policy.get', params, callTransportOpts(opts));
  }

  policyClear(opts = {}) {
    const params = {};
    if (opts.all) params.all = true;
    else if (opts.profile !== undefined) params.profile = String(opts.profile);
    pickDefined(params, [['lease_token', firstDefined(opts.leaseToken, opts.lease_token)]]);
    return this.call('policy.clear', params, callTransportOpts(opts));
  }

  // ---- Pipelined Streaming Batch ----

  /**
   * Concurrent pipelined streaming batch over the single persistent Unix socket.
   * Supports `maxInflight`, `ordered`, `stopOnError`, `timeoutMs`, `dependsOn`, and `AbortSignal`.
   */
  async *batchStream(commands, opts = {}) {
    const maxInflight = Math.max(1, Math.min(1024, Number(firstDefined(opts.maxInflight, opts.max_inflight, 32)) || 32));
    const ordered = Boolean(opts.ordered);
    const stopOnError = Boolean(firstDefined(opts.stopOnError, opts.stop_on_error, false));
    const defaultTimeoutMs = Number(firstDefined(opts.timeoutMs, opts.timeout_ms, 0)) || 0;
    const outerSignal = opts.signal;

    const list = [];
    let seqCounter = 0;
    for await (const raw of commands) {
      seqCounter += 1;
      const id = raw && raw.id !== undefined ? raw.id : seqCounter;
      const rawDeps = firstDefined(raw && raw.dependsOn, raw && raw.depends_on);
      const deps = Array.isArray(rawDeps)
        ? rawDeps.map(d => String(d))
        : (rawDeps !== undefined && rawDeps !== null ? [String(rawDeps)] : []);
      list.push({
        seq: seqCounter,
        id,
        idKey: id === null ? '' : String(id),
        method: raw && raw.method,
        params: (raw && raw.params) || {},
        timeoutMs: Number(firstDefined(raw && raw.timeoutMs, raw && raw.timeout_ms, defaultTimeoutMs)) || 0,
        deps,
      });
    }

    if (list.length === 0) return;

    await this.connect();

    const completedStatus = new Map();
    const pendingQueue = [...list];
    const inflightControllers = new Set();
    let inflightCount = 0;
    let halting = Boolean(outerSignal && outerSignal.aborted);
    let haltReason = halting ? 'batch aborted' : '';

    const readyEmit = [];
    const orderedBuf = new Map();
    let nextEmitSeq = 1;
    let totalEmitted = 0;
    let wakeResolver = null;

    const notify = () => {
      if (wakeResolver) {
        const fn = wakeResolver;
        wakeResolver = null;
        fn();
      }
    };

    const enqueueEmit = row => {
      if (ordered) {
        orderedBuf.set(row.seq, row);
        while (orderedBuf.has(nextEmitSeq)) {
          readyEmit.push(orderedBuf.get(nextEmitSeq));
          orderedBuf.delete(nextEmitSeq);
          nextEmitSeq += 1;
        }
      } else {
        readyEmit.push(row);
      }
      notify();
    };

    const abortAllInflight = reason => {
      if (!halting) {
        halting = true;
        haltReason = reason;
      }
      for (const ac of inflightControllers) {
        if (!ac.signal.aborted) ac.abort();
      }
    };

    const onOuterAbort = () => abortAllInflight('batch aborted');
    if (outerSignal) {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }

    const launchItem = item => {
      if (!item.method || typeof item.method !== 'string') {
        if (item.idKey) completedStatus.set(item.idKey, 'error');
        enqueueEmit({
          id: item.id,
          seq: item.seq,
          ok: false,
          status: 'error',
          elapsed_ms: 0,
          error: { code: ERROR_CODES.INVALID_PARAMS, message: 'command missing required string field "method"' },
        });
        if (stopOnError) abortAllInflight('stopped on error');
        return;
      }

      const ac = new AbortController();
      inflightControllers.add(ac);
      inflightCount += 1;
      const started = performance.now();

      this.call(item.method, item.params, {
        signal: ac.signal,
        timeoutMs: item.timeoutMs,
      }).then(
        result => {
          inflightControllers.delete(ac);
          inflightCount -= 1;
          const elapsed = Math.max(0, Math.round(performance.now() - started));
          if (item.idKey) completedStatus.set(item.idKey, 'ok');
          enqueueEmit({
            id: item.id,
            seq: item.seq,
            ok: true,
            status: 'ok',
            elapsed_ms: elapsed,
            result,
          });
          pump();
        },
        err => {
          inflightControllers.delete(ac);
          inflightCount -= 1;
          const elapsed = Math.max(0, Math.round(performance.now() - started));
          const code = err instanceof MarrowError ? err.code : -1;
          const status = code === ERROR_CODES.CANCELLED ? 'cancelled' : 'error';
          if (item.idKey) completedStatus.set(item.idKey, status);
          const errPayload = { code, message: err.message || 'Marrow RPC error' };
          if (err instanceof MarrowError && err.data !== undefined) {
            errPayload.data = err.data;
          }
          enqueueEmit({
            id: item.id,
            seq: item.seq,
            ok: false,
            status,
            elapsed_ms: elapsed,
            error: errPayload,
          });
          if (stopOnError && !halting) {
            abortAllInflight(`stopped on error in command ${item.id}`);
          }
          pump();
        },
      );
    };

    const pump = () => {
      let progressed = true;
      while (progressed) {
        progressed = false;
        let i = 0;
        while (i < pendingQueue.length) {
          const item = pendingQueue[i];
          if (halting) {
            pendingQueue.splice(i, 1);
            if (item.idKey) completedStatus.set(item.idKey, 'skipped');
            enqueueEmit({
              id: item.id,
              seq: item.seq,
              ok: false,
              status: 'skipped',
              elapsed_ms: 0,
              error: { code: ERROR_CODES.CANCELLED, message: haltReason || 'skipped due to prior error' },
            });
            progressed = true;
            continue;
          }

          let failedDep = null;
          let waiting = false;
          for (const dep of item.deps) {
            const st = completedStatus.get(dep);
            if (!st) {
              waiting = true;
              break;
            }
            if (st !== 'ok') {
              failedDep = dep;
              break;
            }
          }

          if (failedDep !== null) {
            pendingQueue.splice(i, 1);
            if (item.idKey) completedStatus.set(item.idKey, 'skipped');
            enqueueEmit({
              id: item.id,
              seq: item.seq,
              ok: false,
              status: 'skipped',
              elapsed_ms: 0,
              error: { code: ERROR_CODES.CANCELLED, message: `dependency "${failedDep}" did not succeed` },
            });
            progressed = true;
            continue;
          }

          if (waiting) {
            i += 1;
            continue;
          }

          if (inflightCount >= maxInflight) {
            break;
          }

          pendingQueue.splice(i, 1);
          launchItem(item);
          progressed = true;
        }

        // Detect cyclic or unresolvable dependencies when idle.
        if (inflightCount === 0 && pendingQueue.length > 0 && !progressed) {
          const dead = pendingQueue.shift();
          if (dead.idKey) completedStatus.set(dead.idKey, 'skipped');
          enqueueEmit({
            id: dead.id,
            seq: dead.seq,
            ok: false,
            status: 'skipped',
            elapsed_ms: 0,
            error: { code: ERROR_CODES.INVALID_PARAMS, message: 'unresolvable or cyclic depends_on reference' },
          });
          progressed = true;
        }
      }
      notify();
    };

    try {
      pump();
      while (totalEmitted < list.length) {
        if (readyEmit.length === 0) {
          await new Promise(resolve => { wakeResolver = resolve; });
        }
        while (readyEmit.length > 0) {
          totalEmitted += 1;
          yield readyEmit.shift();
        }
      }
    } finally {
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
      if (inflightControllers.size > 0) {
        abortAllInflight('batch stream closed early');
      }
    }
  }

  /**
   * Executes a batch concurrently over the persistent socket and returns all structured results.
   */
  async batch(commands, opts = {}) {
    const results = [];
    for await (const row of this.batchStream(commands, opts)) {
      results.push(row);
    }
    return results;
  }

  // ---- Framework Tool Adapters ----

  asTools(opts = {}) {
    return createTools(this, opts);
  }

  // ---- Lifecycle & Teardown ----

  async _teardownManaged(graceMs = 3000) {
    if (this._exitHandler) {
      process.off('exit', this._exitHandler);
      this._exitHandler = null;
    }
    const child = this._child;
    const exitPromise = this._childExitPromise;
    if (child && !this._childExited) {
      try { child.kill('SIGTERM'); } catch {}
      const timer = setTimeout(() => {
        if (!this._childExited) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, graceMs);
      timer.unref();
      if (exitPromise) await exitPromise;
      clearTimeout(timer);
    }
    this._child = null;
    this._childExitPromise = null;
    const dir = this._ownedDir;
    this._ownedDir = null;
    if (dir && this._options.keepTempDir !== true) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }

  async close(opts = {}) {
    this._closed = true;
    const sock = this._sock;
    this._sock = null;
    this._lineChunks = [];
    this._rejectAllPending(new MarrowError(ERROR_CODES.CANCELLED, 'MarrowClient closed', { cancelled: true }));
    if (sock && !sock.destroyed) {
      await new Promise(resolve => {
        sock.once('close', resolve);
        try {
          sock.end();
          sock.destroy();
        } catch {
          resolve();
        }
      });
    }
    const graceMs = firstDefined(opts && opts.graceMs, 3000);
    await this._teardownManaged(graceMs);
  }

  async [Symbol.asyncDispose]() {
    await this.close();
  }

  toJSON() {
    return {
      socketPath: this.socketPath,
      connected: this.connected,
      managed: this.managed,
      socketConnectCount: this.socketConnectCount,
    };
  }

  [INSPECT_CUSTOM]() {
    return `MarrowClient { socketPath: ${JSON.stringify(this.socketPath)}, connected: ${this.connected}, managed: ${this.managed} }`;
  }
}

/**
 * Creates a lazy zero-side-effect Marrow client.
 * Touches ZERO files, sockets, or processes until the first operation runs.
 */
export function createMarrow(options = {}) {
  return new MarrowClient(options);
}

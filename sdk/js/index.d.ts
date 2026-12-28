export declare const DEFAULT_SOCKET: '/tmp/marrowd.sock';

export declare const ERROR_CODES: Readonly<{
  PARSE_ERROR: -32700;
  INVALID_REQUEST: -32600;
  METHOD_NOT_FOUND: -32601;
  INVALID_PARAMS: -32602;
  INTERNAL_ERROR: -32603;
  VAULT_ERROR: -32001;
  REPLAY_LOCKED: -32005;
  IDEMPOTENCY_CONFLICT: -32009;
  NETWORK_ERROR: -32010;
  ELEMENT_NOT_FOUND: -32011;
  ELEMENT_NOT_INTERACTABLE: -32012;
  SCRIPT_ERROR: -32013;
  SPECULATIVE_LIMIT: -32014;
  SPECULATIVE_BLOCKED: -32015;
  POLICY_BLOCKED: -32016;
  APPROVAL_REQUIRED: -32017;
  PROFILE_LEASED: -32018;
  UNAUTHORIZED: -32019;
  TIER3_ERROR: -32020;
  AUTH_MINT_TIMEOUT: -32022;
  CANCELLED: -32800;
}>;

export type MarrowTier = 'auto' | 'auto-escalate' | '1' | '2' | '3';
export type SnapshotFormat = 'a11y' | 'markdown' | 'tables';
export type ActAction = 'click' | 'type' | 'select' | 'submit' | 'eval';
export type NetPolicy = 'readonly' | 'offline' | 'live';
export type ToolProfile = 'core' | 'standard' | 'full';

export interface CallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  rpcTimeoutMs?: number;
}

export interface LeaseScopedOptions extends CallOptions {
  leaseToken?: string;
  lease_token?: string;
}

export interface CreateMarrowOptions {
  /** Path to an existing or managed `marrowd` Unix socket (defaults to `MARROW_SOCKET` or `/tmp/marrowd.sock`). */
  socket?: string;
  /** Remote authenticated TLS `marrowd` endpoint (`HOST:PORT`, `[IPv6]:PORT`, or `tls://HOST:PORT`; defaults to `MARROW_REMOTE`). */
  remote?: string;
  /** Path or PEM string/Buffer for the trusted TLS CA certificate (`MARROW_TLS_CA`). */
  tlsCa?: string | Buffer;
  tls_ca?: string | Buffer;
  /** Optional path or PEM string/Buffer for mTLS client certificate (`MARROW_TLS_CLIENT_CERT`). */
  tlsClientCert?: string | Buffer;
  tls_client_cert?: string | Buffer;
  /** Optional path or PEM string/Buffer for mTLS client private key (`MARROW_TLS_CLIENT_KEY`). */
  tlsClientKey?: string | Buffer;
  tls_client_key?: string | Buffer;
  /** Optional explicit TLS SNI servername override. */
  tlsServername?: string;
  tls_servername?: string;
  /** Bearer authentication token for remote TLS RPC (`MARROW_AUTH_TOKEN`). Never logged. */
  authToken?: string;
  auth_token?: string;
  /** File path (mode 0600) holding the Bearer authentication token (`MARROW_AUTH_TOKEN_FILE`). */
  authTokenFile?: string;
  auth_token_file?: string;
  /** `true` always spawns a managed `marrowd`; `false` never spawns; `'if-missing'` spawns when `socket` is unreachable; default auto-spawns if default socket is unreachable. */
  spawn?: boolean | 'auto' | 'if-missing';
  /** Alias for `spawn: true`. */
  managed?: boolean;
  /** Path to the encrypted SQLite vault (auto-generated in a 0700 temp dir if omitted in managed mode). */
  vault?: string;
  /** Master encryption key (>= 16 chars; auto-generated randomly in managed mode if omitted). */
  masterKey?: string;
  /** Path to the `marrowd` executable. */
  marrowdBin?: string;
  /** Path to the `marrow` CLI executable (used by `doctor()`). */
  marrowBin?: string;
  /** Optional log file path for managed `marrowd`. */
  logPath?: string;
  /** Keep the auto-created 0700 temp directory on `close()`. */
  keepTempDir?: boolean;
  /** Startup readiness timeout in ms for managed `marrowd` (default 15000). */
  startupTimeoutMs?: number;
  /** Environment variables map override. */
  env?: Record<string, string | undefined>;
  maxWorkers?: number;
  threads?: number;
  maxRssMb?: number;
  jsHeapMb?: number;
  settleMs?: number;
  cdpPort?: number;
  metricsPort?: number;
  maxCheckpoints?: number;
  maxCheckpointMb?: number;
  maxSpeculative?: number;
  tier3Bin?: string;
  tier3Cdp?: string;
  noWasm?: boolean;
  autoEscalate?: boolean;
  autoDemote?: boolean;
  policy?: string;
  sanitizeDefault?: boolean;
  extraArgs?: string[];
}

export interface CreateProfilesOptions extends CallOptions {
  proxies?: string[];
}

export interface CreateProfilesResult {
  count: number;
  profiles?: string[];
  [key: string]: unknown;
}

export interface ProfileExportOptions extends LeaseScopedOptions {
  out?: string;
  path?: string;
  passphrase?: string;
  passphraseEnv?: string;
  passphrase_env?: string;
  includeCheckpoints?: boolean;
  include_checkpoints?: boolean;
  noProxy?: boolean;
  no_proxy?: boolean;
}

export interface ProfileImportOptions extends LeaseScopedOptions {
  path?: string;
  file?: string;
  bundleB64?: string;
  bundle_b64?: string;
  as?: string | number;
  profile?: string | number;
  passphrase?: string;
  passphraseEnv?: string;
  passphrase_env?: string;
  overwrite?: boolean;
}

export interface ProfileInfo {
  profile: string;
  proxied?: boolean;
  accept_language?: string;
  timezone?: string;
  viewport?: [number, number];
  cookies?: number;
  local_storage?: number;
  last_url?: string;
  live: boolean;
  speculative?: boolean;
  parent?: string;
  net_policy?: NetPolicy;
  lane?: number;
}

export interface StatsResult {
  rss_bytes: number;
  heap_bytes: number;
  active_workers: number;
  live_workers: number;
  max_workers: number;
  vaulted_profiles: number;
  checkpoints: number;
  checkpoint_bytes: number;
  speculative_profiles: number;
  tier1_in_flight: number;
  tier1_total: number;
  tier2_total: number;
  mounts: number;
  evictions: number;
  errors: number;
  queued: number;
  escalations: number;
  demotions: number;
  escalation_suggestions: number;
  swap_us: { p50: number; p95: number; samples: number };
  [key: string]: unknown;
}

export interface DoctorOptions {
  strict?: boolean;
  timeoutMs?: number;
}

export interface DoctorResult {
  ok: boolean;
  version?: string;
  platform?: string;
  socket?: Record<string, unknown>;
  vault?: Record<string, unknown>;
  master_key_set?: boolean;
  hints?: string[];
  [key: string]: unknown;
}

export interface OpenOptions extends LeaseScopedOptions {
  tier?: MarrowTier;
  autoEscalate?: boolean;
  auto_escalate?: boolean;
  requireVisual?: boolean;
  require_visual?: boolean;
  snapshot?: boolean;
  interactive?: boolean;
  diff?: boolean;
  format?: SnapshotFormat;
  mainOnly?: boolean;
  main_only?: boolean;
  sanitize?: boolean;
  untrustedBoundaries?: boolean;
  untrusted_boundaries?: boolean;
  effects?: boolean;
  idempotencyKey?: string;
  idempotency_key?: string;
  approvalToken?: string;
  approval_token?: string;
}

export interface ActOptions extends LeaseScopedOptions {
  snapshot?: boolean;
  interactive?: boolean;
  diff?: boolean;
  sanitize?: boolean;
  untrustedBoundaries?: boolean;
  untrusted_boundaries?: boolean;
  effects?: boolean;
  idempotencyKey?: string;
  idempotency_key?: string;
  approvalToken?: string;
  approval_token?: string;
  dryRun?: boolean;
  dry_run?: boolean;
  autoEscalate?: boolean;
  auto_escalate?: boolean;
}

export interface PreviewOptions extends LeaseScopedOptions {
  snapshot?: boolean;
  interactive?: boolean;
  sanitize?: boolean;
  untrustedBoundaries?: boolean;
  untrusted_boundaries?: boolean;
}

export interface SnapshotOptions extends LeaseScopedOptions {
  interactive?: boolean;
  diff?: boolean;
  format?: SnapshotFormat;
  mainOnly?: boolean;
  main_only?: boolean;
  scope?: string;
  sanitize?: boolean;
  untrustedBoundaries?: boolean;
  untrusted_boundaries?: boolean;
}

export interface WaitOptions extends LeaseScopedOptions {
  selector?: string;
  text?: string;
  url?: string;
  idle?: boolean;
  timeoutMs?: number;
  timeout_ms?: number;
  snapshot?: boolean;
  interactive?: boolean;
  diff?: boolean;
  sanitize?: boolean;
  untrustedBoundaries?: boolean;
  untrusted_boundaries?: boolean;
  effects?: boolean;
  idempotencyKey?: string;
  idempotency_key?: string;
  approvalToken?: string;
  approval_token?: string;
}

export interface FetchOptions extends LeaseScopedOptions {
  headers?: Record<string, string>;
  body?: string;
  json?: unknown;
  bodyText?: boolean;
  body_text?: boolean;
  timeoutMs?: number;
  timeout_ms?: number;
  effects?: boolean;
  idempotencyKey?: string;
  idempotency_key?: string;
  approvalToken?: string;
  approval_token?: string;
}

export interface ScreenshotOptions extends LeaseScopedOptions {
  out?: string;
  fullPage?: boolean;
  full_page?: boolean;
  autoEscalate?: boolean;
  auto_escalate?: boolean;
  requireVisual?: boolean;
  require_visual?: boolean;
  effects?: boolean;
}

export interface AuthMintOptions extends LeaseScopedOptions {
  cdp?: string;
  bin?: string;
  userDataDir?: string;
  user_data_dir?: string;
  headed?: boolean;
  origins?: string[];
  waitUrl?: string;
  wait_url?: string;
  waitSelector?: string;
  wait_selector?: string;
  waitCookie?: string;
  wait_cookie?: string;
  timeoutMs?: number;
  timeout_ms?: number;
  effects?: boolean;
  approvalToken?: string;
  approval_token?: string;
}

export interface SessionPolicy {
  allow_domains?: string[];
  deny_domains?: string[];
  allow_methods?: string[] | Record<string, string[]>;
  deny_methods?: string[] | Record<string, string[]>;
  domain_methods?: Array<{
    domain: string;
    allow_methods?: string[];
    deny_methods?: string[];
  }>;
  block_private_ips?: boolean;
  max_requests_per_action?: number;
  require_approval?: Array<{
    name?: string;
    methods?: string[];
    method?: string;
    url_pattern?: string;
    url?: string;
    actions?: string[];
    action?: string;
    label_pattern?: string;
    label?: string;
    roles?: string[];
    role?: string;
  }>;
}

export interface CheckpointCreateOptions extends LeaseScopedOptions {
  label?: string;
  durable?: boolean;
}

export interface CheckpointForkOptions extends LeaseScopedOptions {
  checkpointId?: string;
  checkpoint_id?: string;
  into?: string;
  count?: number;
  speculative?: boolean;
  policy?: NetPolicy;
  netPolicy?: NetPolicy;
  net_policy?: NetPolicy;
}

export interface CheckpointForkResult {
  forked?: boolean;
  ok?: boolean;
  source?: string;
  parent?: string;
  profile?: string;
  checkpoint_id?: string;
  checkpoint?: string;
  speculative?: boolean;
  net_policy?: NetPolicy;
  policy?: NetPolicy;
  lane?: number;
  url?: string;
  count?: number;
  branches?: Array<{ profile: string; lane?: number } | string>;
  readonly session?: MarrowSession;
  readonly sessions?: MarrowSession[];
  [key: string]: unknown;
}

export interface AcquireLeaseOptions extends CallOptions {
  pool?: string;
  profile?: string;
  owner?: string;
  ttlMs?: number;
  ttl_ms?: number;
  autoCreate?: boolean;
  auto_create?: boolean;
}

export interface RenewLeaseOptions extends CallOptions {
  ttlMs?: number;
  ttl_ms?: number;
}

export interface ReleaseLeaseOptions extends CallOptions {
  evict?: boolean;
}

export interface ListLeasesOptions extends CallOptions {
  pool?: string;
}

export interface BatchCommand {
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
  timeout_ms?: number;
  dependsOn?: string | number | Array<string | number>;
  depends_on?: string | number | Array<string | number>;
}

export interface BatchOptions {
  maxInflight?: number;
  max_inflight?: number;
  ordered?: boolean;
  stopOnError?: boolean;
  stop_on_error?: boolean;
  timeoutMs?: number;
  timeout_ms?: number;
  signal?: AbortSignal;
}

export interface BatchResult {
  id: string | number | null;
  seq: number;
  ok: boolean;
  status: 'ok' | 'error' | 'cancelled' | 'skipped';
  elapsed_ms: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface ToolSafety {
  read_only: boolean;
  idempotent: boolean;
  network_access: boolean;
  tier: string;
  profile_isolated: boolean;
  destructive: boolean;
  effect: string;
}

export interface CanonicalToolDescriptor {
  name: string;
  method: string;
  description: string;
  parameters: Record<string, unknown>;
  safety: ToolSafety;
}

export interface OpenAITool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface VercelTool {
  description: string;
  parameters: Record<string, unknown>;
  inputSchema: Record<string, unknown>;
  execute: (args?: Record<string, unknown> | string, callOpts?: CallOptions) => Promise<unknown>;
}

export interface AsToolsOptions {
  profile?: ToolProfile;
  defaultProfile?: string;
  leaseToken?: string;
  defaultLeaseToken?: string;
}

export interface MarrowToolkit {
  profile: ToolProfile;
  tools: CanonicalToolDescriptor[];
  openai: OpenAITool[];
  anthropic: AnthropicTool[];
  vercel: Record<string, VercelTool>;
  execute: (name: string, args?: Record<string, unknown> | string, callOpts?: CallOptions) => Promise<unknown>;
  toOpenAI: () => OpenAITool[];
  toAnthropic: () => AnthropicTool[];
  toVercelAI: () => Record<string, VercelTool>;
}

export declare class MarrowError extends Error {
  readonly code: number;
  readonly data: unknown;
  readonly method: string | undefined;
  readonly reason: string | undefined;
  readonly approvalToken: string | undefined;
  readonly isCancelled: boolean;
  readonly isIdempotencyConflict: boolean;
  readonly isSpeculativeBlocked: boolean;
  readonly isPolicyBlocked: boolean;
  readonly isApprovalRequired: boolean;
  readonly isProfileLeased: boolean;
  readonly isUnauthorized: boolean;
  constructor(code: number, message: string, data?: unknown, method?: string);
}

export declare class CheckpointHandle {
  readonly checkpointId: string;
  readonly checkpoint_id: string;
  readonly profile: string;
  readonly label: string;
  readonly url: string;
  readonly bytes: number;
  readonly createdMs: number;
  readonly created_ms: number;
  readonly durable: boolean;
  readonly raw: Record<string, unknown>;
  restore(opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  fork(opts?: CheckpointForkOptions): Promise<CheckpointForkResult>;
  delete(opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
}

export declare class MarrowSession {
  readonly client: MarrowClient;
  readonly profile: string;
  readonly leaseToken: string | undefined;
  constructor(client: MarrowClient, profile: string | number, options?: { leaseToken?: string; lease_token?: string });
  open(url: string, opts?: OpenOptions): Promise<Record<string, unknown>>;
  act(action: 'click' | 'submit' | 'eval', refOrLocator: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  act(action: ActAction, refOrLocator: string, value?: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  click(target: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  type(target: string, value: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  select(target: string, value: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  submit(target: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  eval(expr: string, opts?: ActOptions): Promise<Record<string, unknown>>;
  preview(action: 'click' | 'submit' | 'eval', target: string, opts?: PreviewOptions): Promise<Record<string, unknown>>;
  preview(action: ActAction, target: string, value?: string, opts?: PreviewOptions): Promise<Record<string, unknown>>;
  snapshot(opts?: SnapshotOptions): Promise<Record<string, unknown>>;
  wait(opts?: WaitOptions): Promise<Record<string, unknown>>;
  fetch(method: string, url: string, opts?: FetchOptions): Promise<Record<string, unknown>>;
  fetch(url: string, opts?: FetchOptions): Promise<Record<string, unknown>>;
  screenshot(outPath?: string | ScreenshotOptions, opts?: ScreenshotOptions): Promise<Record<string, unknown>>;
  console(opts?: LeaseScopedOptions): Promise<{ lines: string[] }>;
  html(opts?: LeaseScopedOptions): Promise<{ html: string }>;
  evict(opts?: LeaseScopedOptions & { effects?: boolean; idempotencyKey?: string; idempotency_key?: string }): Promise<Record<string, unknown>>;
  profileInfo(opts?: CallOptions): Promise<ProfileInfo>;
  exportProfile(opts?: ProfileExportOptions): Promise<Record<string, unknown>>;
  policySet(policy: SessionPolicy, opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  policyGet(opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  policyClear(opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  checkpoint(opts?: CheckpointCreateOptions): Promise<CheckpointHandle>;
  checkpoints(opts?: CallOptions): Promise<Record<string, unknown>>;
  fork(opts?: CheckpointForkOptions): Promise<CheckpointForkResult>;
  discardAllBranches(opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  authMint(url: string, opts?: AuthMintOptions): Promise<Record<string, unknown>>;
}

export declare class MarrowLeaseSession extends MarrowSession {
  readonly pool: string;
  readonly owner: string;
  ttlMs: number;
  expiresInMs: number;
  released: boolean;
  renew(opts?: RenewLeaseOptions): Promise<Record<string, unknown>>;
  release(opts?: ReleaseLeaseOptions): Promise<Record<string, unknown>>;
  [Symbol.asyncDispose](): Promise<void>;
}

export declare class MarrowClient {
  readonly connected: boolean;
  readonly managed: boolean;
  readonly isRemote: boolean;
  readonly socketPath: string;
  readonly socketConnectCount: number;
  readonly managedPid: number | null;
  readonly managedDir: string | null;
  constructor(options?: CreateMarrowOptions);
  connect(): Promise<void>;
  call<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, opts?: CallOptions): Promise<T>;
  createProfiles(count?: number, opts?: CreateProfilesOptions): Promise<CreateProfilesResult>;
  getProfile(profile: string | number, opts?: CallOptions): Promise<ProfileInfo>;
  exportProfile(profile: string | number, opts?: ProfileExportOptions): Promise<Record<string, unknown>>;
  importProfile(fileOrOpts: string | ProfileImportOptions, opts?: ProfileImportOptions): Promise<Record<string, unknown>>;
  stats(opts?: CallOptions): Promise<StatsResult>;
  doctor(opts?: DoctorOptions): Promise<DoctorResult>;
  session(profile: string | number, opts?: { leaseToken?: string; lease_token?: string }): MarrowSession;
  acquireLease(opts?: AcquireLeaseOptions): Promise<MarrowLeaseSession>;
  renewLease(profile: string | number, leaseToken: string, opts?: RenewLeaseOptions): Promise<Record<string, unknown>>;
  releaseLease(profile: string | number, leaseToken: string, opts?: ReleaseLeaseOptions): Promise<Record<string, unknown>>;
  listLeases(opts?: ListLeasesOptions): Promise<Record<string, unknown>>;
  listCheckpoints(profile?: string | number, opts?: CallOptions): Promise<Record<string, unknown>>;
  deleteCheckpoint(checkpointId: string, opts?: CallOptions): Promise<Record<string, unknown>>;
  promoteBranch(branchProfile: string, opts?: LeaseScopedOptions & { into?: string }): Promise<Record<string, unknown>>;
  discardBranch(branchProfile: string, opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  discardAllBranches(parentProfile: string | number, opts?: LeaseScopedOptions): Promise<Record<string, unknown>>;
  policySet(policy: SessionPolicy, opts?: LeaseScopedOptions & { profile?: string }): Promise<Record<string, unknown>>;
  policyGet(opts?: LeaseScopedOptions & { profile?: string }): Promise<Record<string, unknown>>;
  policyClear(opts?: LeaseScopedOptions & { profile?: string; all?: boolean }): Promise<Record<string, unknown>>;
  batchStream(commands: Iterable<BatchCommand> | AsyncIterable<BatchCommand>, opts?: BatchOptions): AsyncGenerator<BatchResult, void, void>;
  batch(commands: Iterable<BatchCommand> | AsyncIterable<BatchCommand>, opts?: BatchOptions): Promise<BatchResult[]>;
  asTools(opts?: AsToolsOptions): MarrowToolkit;
  close(opts?: { graceMs?: number }): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

export declare function createMarrow(options?: CreateMarrowOptions): MarrowClient;
export declare function resolveSocketPath(options?: { socket?: string; env?: Record<string, string | undefined> }): string;
export declare function resolveDaemonBinary(options?: { marrowdBin?: string; env?: Record<string, string | undefined> }): string;
export declare function resolveCliBinary(options?: { marrowBin?: string; env?: Record<string, string | undefined> }): string;

export declare const TOOL_CATALOG: ReadonlyArray<CanonicalToolDescriptor & { takesProfile: boolean }>;
export declare const TOOL_PROFILES: Readonly<{
  core: ReadonlyArray<string>;
  standard: ReadonlyArray<string>;
  full: ReadonlyArray<string>;
}>;
export declare function createTools(client: MarrowClient, options?: AsToolsOptions): MarrowToolkit;
export declare function toOpenAITools(options?: AsToolsOptions): OpenAITool[];
export declare function toAnthropicTools(options?: AsToolsOptions): AnthropicTool[];
export declare function toVercelTools(client: MarrowClient, options?: AsToolsOptions): Record<string, VercelTool>;

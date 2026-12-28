import type { ChildProcess } from 'node:child_process';

export const DEFAULT_SOCKET: string;

export interface MarrowDiscoveryOptions {
  socket?: string;
  cdpFile?: string;
  browserWSEndpoint?: string;
  httpBaseUrl?: string;
  verify?: boolean;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface MarrowCdpVersion {
  Browser: string;
  'Protocol-Version': string;
  'User-Agent': string;
  'V8-Version': string;
  'WebKit-Version': string;
  webSocketDebuggerUrl: string;
}

export interface MarrowEndpoints {
  socket: string;
  cdpFile: string;
  host?: string;
  port?: number;
  httpBaseUrl: string | null;
  versionUrl: string | null;
  listUrl: string | null;
  browserWSEndpoint: string;
  version: MarrowCdpVersion | null;
}

export interface LaunchMarrowDaemonOptions {
  marrowdBin?: string;
  socket?: string;
  vault?: string;
  masterKey?: string;
  cdpPort?: number;
  maxWorkers?: number;
  threads?: number;
  settleMs?: number;
  maxRssMb?: number;
  jsHeapMb?: number;
  tier3Bin?: string;
  tier3Cdp?: string;
  extraArgs?: string[];
  logPath?: string;
  keepTempDir?: boolean;
  startupTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface MarrowDaemonHandle {
  pid: number | undefined;
  process: ChildProcess;
  socket: string;
  vault: string;
  cdpFile: string;
  cdpPort: number;
  httpBaseUrl: string;
  versionUrl: string;
  listUrl: string;
  browserWSEndpoint: string;
  version: MarrowCdpVersion | null;
  stop(graceMs?: number): Promise<{ code: number | null; signal: NodeJS.Signals | null } | null>;
  [Symbol.asyncDispose](): Promise<void>;
}

export function resolveSocketPath(options?: Pick<MarrowDiscoveryOptions, 'socket' | 'env'>): string;
export function resolveCdpFilePath(options?: Pick<MarrowDiscoveryOptions, 'socket' | 'cdpFile' | 'env'>): string;
export function parseCdpFileContents(raw: string): Omit<MarrowEndpoints, 'socket' | 'cdpFile' | 'version'>;
export function fetchCdpVersion(versionUrl: string, timeoutMs?: number): Promise<MarrowCdpVersion>;
export function discoverMarrow(options?: MarrowDiscoveryOptions): Promise<MarrowEndpoints>;
export function pickFreePort(): Promise<number>;
export function resolveDaemonBinary(options?: Pick<LaunchMarrowDaemonOptions, 'marrowdBin' | 'env'>): string;
export function launchMarrowDaemon(options?: LaunchMarrowDaemonOptions): Promise<MarrowDaemonHandle>;

export class MarrowRpcClient {
  socketPath: string;
  constructor(socketPath?: string);
  connect(): Promise<void>;
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  close(): void;
}

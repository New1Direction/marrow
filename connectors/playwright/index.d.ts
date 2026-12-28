import type {
  LaunchMarrowDaemonOptions,
  MarrowCdpVersion,
  MarrowDaemonHandle,
  MarrowDiscoveryOptions,
} from '../shared/index.d.ts';

export interface PlaywrightBrowserTypeLike {
  connectOverCDP(endpointURL: string, options?: Record<string, unknown>): Promise<PlaywrightBrowserLike>;
}

export interface PlaywrightBrowserLike {
  newContext(options?: Record<string, unknown>): Promise<unknown>;
  contexts(): unknown[];
  close(options?: Record<string, unknown>): Promise<void>;
  marrow?: MarrowPlaywrightMeta;
  [key: string]: unknown;
}

export interface MarrowPlaywrightMeta {
  engine: 'marrow';
  connector: 'playwright';
  socket: string;
  cdpFile: string;
  httpBaseUrl: string | null;
  browserWSEndpoint: string;
  version: MarrowCdpVersion | null;
  daemon: MarrowDaemonHandle | null;
}

export interface ConnectMarrowPlaywrightOptions extends MarrowDiscoveryOptions {
  chromium?: PlaywrightBrowserTypeLike;
  timeout?: number;
  headers?: Record<string, string>;
  slowMo?: number;
  connectOptions?: Record<string, unknown>;
}

export interface LaunchMarrowPlaywrightOptions
  extends LaunchMarrowDaemonOptions,
    ConnectMarrowPlaywrightOptions {
  keepDaemon?: boolean;
}

export function connectMarrow<T extends PlaywrightBrowserLike = PlaywrightBrowserLike>(
  options?: ConnectMarrowPlaywrightOptions,
): Promise<T & { marrow: MarrowPlaywrightMeta }>;

export function launchMarrow<T extends PlaywrightBrowserLike = PlaywrightBrowserLike>(
  options?: LaunchMarrowPlaywrightOptions,
): Promise<T & { marrow: MarrowPlaywrightMeta }>;

export { discoverMarrow, launchMarrowDaemon } from '../shared/index.d.ts';

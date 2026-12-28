import type {
  LaunchMarrowDaemonOptions,
  MarrowCdpVersion,
  MarrowDaemonHandle,
  MarrowDiscoveryOptions,
} from '../shared/index.d.ts';

export interface PuppeteerLike {
  connect(options: Record<string, unknown>): Promise<PuppeteerBrowserLike>;
}

export interface PuppeteerBrowserLike {
  createBrowserContext(options?: Record<string, unknown>): Promise<unknown>;
  newPage(): Promise<unknown>;
  close(): Promise<void>;
  disconnect(): Promise<void>;
  marrow?: MarrowPuppeteerMeta;
  [key: string]: unknown;
}

export interface MarrowPuppeteerMeta {
  engine: 'marrow';
  connector: 'puppeteer';
  socket: string;
  cdpFile: string;
  httpBaseUrl: string | null;
  browserWSEndpoint: string;
  version: MarrowCdpVersion | null;
  daemon: MarrowDaemonHandle | null;
}

export interface ConnectMarrowPuppeteerOptions extends MarrowDiscoveryOptions {
  puppeteer?: PuppeteerLike;
  defaultViewport?: { width: number; height: number } | null;
  protocolTimeout?: number;
  slowMo?: number;
  connectOptions?: Record<string, unknown>;
}

export interface LaunchMarrowPuppeteerOptions
  extends LaunchMarrowDaemonOptions,
    ConnectMarrowPuppeteerOptions {
  keepDaemon?: boolean;
}

export function connectMarrow<T extends PuppeteerBrowserLike = PuppeteerBrowserLike>(
  options?: ConnectMarrowPuppeteerOptions,
): Promise<T & { marrow: MarrowPuppeteerMeta }>;

export function launchMarrow<T extends PuppeteerBrowserLike = PuppeteerBrowserLike>(
  options?: LaunchMarrowPuppeteerOptions,
): Promise<T & { marrow: MarrowPuppeteerMeta }>;

export { discoverMarrow, launchMarrowDaemon } from '../shared/index.d.ts';

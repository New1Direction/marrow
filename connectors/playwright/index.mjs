// Drop-in Playwright connector for Marrow over native WebSocket CDP.
import { createRequire } from 'node:module';
import path from 'node:path';
import { discoverMarrow, launchMarrowDaemon } from '../shared/index.mjs';

async function loadChromium(explicit) {
  if (explicit && typeof explicit.connectOverCDP === 'function') return explicit;
  const extraDirs = [process.env.MARROW_CONNECTORS_NODE_PATH, ...(process.env.NODE_PATH || '').split(path.delimiter)].filter(Boolean);
  for (const pkg of ['playwright-core', 'playwright']) {
    try {
      const mod = await import(pkg);
      const chromium = mod.chromium || (mod.default && mod.default.chromium);
      if (chromium && typeof chromium.connectOverCDP === 'function') return chromium;
    } catch {}
    for (const base of [path.join(process.cwd(), 'package.json'), ...extraDirs.map(d => path.join(d, '_resolve.js'))]) {
      try {
        const req = createRequire(base);
        const mod = req(pkg);
        const chromium = mod.chromium || (mod.default && mod.default.chromium);
        if (chromium && typeof chromium.connectOverCDP === 'function') return chromium;
      } catch {}
    }
  }
  throw new Error(
    'Could not load playwright-core (or playwright). Install playwright-core (with PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1) or pass { chromium }.',
  );
}

function attachMeta(browser, meta) {
  Object.defineProperty(browser, 'marrow', {
    value: meta,
    enumerable: true,
    configurable: true,
  });
  return browser;
}

/**
 * Connects Playwright (`chromium.connectOverCDP`) to an already-running `marrowd --cdp-port N`
 * by reading `<socket>.cdp` (`MARROW_CDP_FILE` / `MARROW_SOCKET`) or an explicit `browserWSEndpoint`.
 */
export async function connectMarrow(options = {}) {
  const chromium = await loadChromium(options.chromium);
  const endpoints = await discoverMarrow(options);
  const connectOpts = { ...(options.connectOptions || {}) };
  if (options.timeout !== undefined && connectOpts.timeout === undefined) {
    connectOpts.timeout = options.timeout;
  }
  if (options.headers !== undefined && connectOpts.headers === undefined) {
    connectOpts.headers = options.headers;
  }
  if (options.slowMo !== undefined && connectOpts.slowMo === undefined) {
    connectOpts.slowMo = options.slowMo;
  }
  const browser = await chromium.connectOverCDP(endpoints.browserWSEndpoint, connectOpts);
  return attachMeta(browser, {
    engine: 'marrow',
    connector: 'playwright',
    socket: endpoints.socket,
    cdpFile: endpoints.cdpFile,
    httpBaseUrl: endpoints.httpBaseUrl,
    browserWSEndpoint: endpoints.browserWSEndpoint,
    version: endpoints.version,
    daemon: null,
  });
}

/**
 * Launches a managed `marrowd --cdp-port N` process and connects Playwright to it.
 * Calling `browser.close()` automatically stops the managed daemon unless `keepDaemon: true`.
 */
export async function launchMarrow(options = {}) {
  const daemon = await launchMarrowDaemon(options);
  try {
    const browser = await connectMarrow({
      ...options,
      socket: daemon.socket,
      cdpFile: daemon.cdpFile,
      browserWSEndpoint: daemon.browserWSEndpoint,
      httpBaseUrl: daemon.httpBaseUrl,
      verify: false,
    });
    browser.marrow.version = daemon.version;
    browser.marrow.daemon = daemon;
    if (options.keepDaemon !== true) {
      const origClose = browser.close.bind(browser);
      browser.close = async (...args) => {
        try {
          await origClose(...args);
        } finally {
          await daemon.stop();
        }
      };
    }
    return browser;
  } catch (err) {
    await daemon.stop();
    throw err;
  }
}

export { discoverMarrow, launchMarrowDaemon };

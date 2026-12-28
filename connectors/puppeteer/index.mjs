// Drop-in Puppeteer connector for Marrow over native WebSocket CDP.
import { createRequire } from 'node:module';
import path from 'node:path';
import { discoverMarrow, launchMarrowDaemon } from '../shared/index.mjs';

async function loadPuppeteer(explicit) {
  if (explicit && typeof explicit.connect === 'function') return explicit;
  const extraDirs = [process.env.MARROW_CONNECTORS_NODE_PATH, ...(process.env.NODE_PATH || '').split(path.delimiter)].filter(Boolean);
  for (const pkg of ['puppeteer-core', 'puppeteer']) {
    try {
      const mod = await import(pkg);
      const pptr = mod.default && typeof mod.default.connect === 'function' ? mod.default : mod;
      if (pptr && typeof pptr.connect === 'function') return pptr;
    } catch {}
    for (const base of [path.join(process.cwd(), 'package.json'), ...extraDirs.map(d => path.join(d, '_resolve.js'))]) {
      try {
        const req = createRequire(base);
        const mod = req(pkg);
        const pptr = mod.default && typeof mod.default.connect === 'function' ? mod.default : mod;
        if (pptr && typeof pptr.connect === 'function') return pptr;
      } catch {}
    }
  }
  throw new Error(
    'Could not load puppeteer-core (or puppeteer). Install puppeteer-core (with PUPPETEER_SKIP_DOWNLOAD=1) or pass { puppeteer }.',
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
 * Connects Puppeteer (`puppeteer.connect({ browserWSEndpoint })`) to an already-running
 * `marrowd --cdp-port N` by reading `<socket>.cdp` (`MARROW_CDP_FILE` / `MARROW_SOCKET`)
 * or an explicit `browserWSEndpoint`.
 */
export async function connectMarrow(options = {}) {
  const puppeteer = await loadPuppeteer(options.puppeteer);
  const endpoints = await discoverMarrow(options);
  const connectOpts = {
    ...(options.connectOptions || {}),
    browserWSEndpoint: endpoints.browserWSEndpoint,
  };
  if (options.defaultViewport !== undefined && connectOpts.defaultViewport === undefined) {
    connectOpts.defaultViewport = options.defaultViewport;
  }
  if (options.protocolTimeout !== undefined && connectOpts.protocolTimeout === undefined) {
    connectOpts.protocolTimeout = options.protocolTimeout;
  }
  if (options.slowMo !== undefined && connectOpts.slowMo === undefined) {
    connectOpts.slowMo = options.slowMo;
  }
  const browser = await puppeteer.connect(connectOpts);
  return attachMeta(browser, {
    engine: 'marrow',
    connector: 'puppeteer',
    socket: endpoints.socket,
    cdpFile: endpoints.cdpFile,
    httpBaseUrl: endpoints.httpBaseUrl,
    browserWSEndpoint: endpoints.browserWSEndpoint,
    version: endpoints.version,
    daemon: null,
  });
}

/**
 * Launches a managed `marrowd --cdp-port N` process and connects Puppeteer to it.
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

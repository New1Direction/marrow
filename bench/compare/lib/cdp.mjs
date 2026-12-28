export class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.rxBytes = 0;
    this.txBytes = 0;
    this.closed = false;

    ws.onmessage = ev => {
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8');
      const byteLen = Buffer.byteLength(text, 'utf8');
      this.rxBytes += byteLen;
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          p.reject(new Error(`CDP ${p.method}: ${JSON.stringify(msg.error)}`));
        } else {
          p.resolve({ result: msg.result, bytes: byteLen });
        }
      } else {
        for (const fn of this.listeners) fn(msg);
      }
    };

    ws.onclose = () => {
      this.closed = true;
      for (const [, p] of this.pending) {
        p.reject(new Error(`CDP WebSocket closed while awaiting ${p.method}`));
      }
      this.pending.clear();
    };
  }

  static connect(url, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch {}
          reject(new Error(`CDP connect timeout: ${url}`));
        }
      }, timeoutMs);
      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(new CdpClient(ws));
      };
      ws.onerror = ev => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`CDP connect error (${url}): ${ev.message || ev.type || 'unknown'}`));
      };
    });
  }

  sendWithBytes(method, params = {}, sessionId = undefined, timeoutMs = 20000) {
    if (this.closed) return Promise.reject(new Error(`CDP closed before ${method}`));
    const id = ++this.nextId;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    const text = JSON.stringify(payload);
    this.txBytes += Buffer.byteLength(text, 'utf8');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout (${timeoutMs}ms) on ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); }
      });
      try {
        this.ws.send(text);
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  async send(method, params = {}, sessionId = undefined, timeoutMs = 20000) {
    const { result } = await this.sendWithBytes(method, params, sessionId, timeoutMs);
    return result;
  }

  waitEvent(pred, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(fn);
        reject(new Error(`CDP waitEvent timeout (${timeoutMs}ms)`));
      }, timeoutMs);
      const fn = msg => {
        if (pred(msg)) {
          clearTimeout(timer);
          this.listeners.delete(fn);
          resolve(msg);
        }
      };
      this.listeners.add(fn);
    });
  }

  async navigate(url, sessionId, timeoutMs = 15000) {
    const loadP = this.waitEvent(
      m => m.sessionId === sessionId && m.method === 'Page.loadEventFired',
      timeoutMs
    );
    // Attach no-op catch to prevent unhandled rejection if Page.navigate fails early.
    loadP.catch(() => {});
    const navRes = await this.send('Page.navigate', { url }, sessionId, timeoutMs);
    if (navRes && navRes.errorText) {
      throw new Error(`Page.navigate error: ${navRes.errorText}`);
    }
    await loadP;
    return navRes;
  }

  async evalJson(expression, sessionId, timeoutMs = 15000) {
    const r = await this.send('Runtime.evaluate', {
      expression: `JSON.stringify(${expression})`,
      returnByValue: true,
      awaitPromise: true
    }, sessionId, timeoutMs);
    if (r.exceptionDetails) {
      const desc = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS exception';
      throw new Error(desc);
    }
    if (!r.result || r.result.value === undefined) return undefined;
    return JSON.parse(r.result.value);
  }

  close() {
    this.closed = true;
    try { this.ws.close(); } catch {}
  }
}

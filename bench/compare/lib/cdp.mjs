import net from 'node:net';
import crypto from 'node:crypto';

// Minimal RFC 6455 loopback/plain ws:// fallback for Node < 22 (where globalThis.WebSocket is absent).
class MiniWebSocket {
  constructor(url) {
    const u = new URL(url);
    this.buf = Buffer.alloc(0);
    this.upgraded = false;
    this.frag = null;
    this.closed = false;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    const key = crypto.randomBytes(16).toString('base64');
    const port = Number(u.port || 80);
    this.sock = net.connect(port, u.hostname, () => {
      this.sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
        `Host: ${u.host}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    this.sock.on('data', chunk => {
      this.buf = Buffer.concat([this.buf, chunk]);
      if (!this.upgraded) {
        const end = this.buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = this.buf.subarray(0, end).toString('latin1');
        this.buf = this.buf.subarray(end + 4);
        if (!/^HTTP\/1\.[01]\s+101\b/.test(head)) {
          this.onerror?.(new Error(`WS handshake failed: ${head.split('\r\n')[0]}`));
          this.close();
          return;
        }
        this.upgraded = true;
        this.onopen?.();
      }
      this._drain();
    });
    this.sock.on('error', err => { this.onerror?.(err); });
    this.sock.on('close', () => {
      if (!this.closed) {
        this.closed = true;
        this.onclose?.();
      }
    });
  }

  _drain() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      const mlen = masked ? 4 : 0;
      if (this.buf.length < off + mlen + len) return;
      let payload = this.buf.subarray(off + mlen, off + mlen + len);
      if (masked) {
        const mask = this.buf.subarray(off, off + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      this.buf = this.buf.subarray(off + mlen + len);
      if (op === 8) { this.close(); return; }
      if (op === 9) { this._sendFrame(10, payload); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2) {
        this.frag = fin ? null : [payload];
        if (fin) this.onmessage?.({ data: op === 1 ? payload.toString('utf8') : payload });
      } else if (op === 0 && this.frag) {
        this.frag.push(payload);
        if (fin) {
          const all = Buffer.concat(this.frag);
          this.frag = null;
          this.onmessage?.({ data: all.toString('utf8') });
        }
      }
    }
  }

  _sendFrame(op, data) {
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const len = payload.length;
    const hlen = len < 126 ? 2 : len < 65536 ? 4 : 10;
    const out = Buffer.allocUnsafe(hlen + 4 + len);
    out[0] = 0x80 | (op & 0x0f);
    if (len < 126) {
      out[1] = 0x80 | len;
    } else if (len < 65536) {
      out[1] = 0x80 | 126;
      out.writeUInt16BE(len, 2);
    } else {
      out[1] = 0x80 | 127;
      out.writeBigUInt64BE(BigInt(len), 2);
    }
    const mask = crypto.randomBytes(4);
    mask.copy(out, hlen);
    for (let i = 0; i < len; i++) out[hlen + 4 + i] = payload[i] ^ mask[i & 3];
    this.sock.write(out);
  }

  send(data) { this._sendFrame(1, data); }
  close() {
    if (!this.closed) {
      this.closed = true;
      try { this.sock.destroy(); } catch {}
      this.onclose?.();
    }
  }
}

const WsImpl = typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : MiniWebSocket;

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
      const ws = new WsImpl(url);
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

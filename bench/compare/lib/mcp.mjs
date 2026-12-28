import { createInterface } from 'node:readline';

export class McpClient {
  constructor(proc, profile) {
    this.proc = proc;
    this.profile = profile;
    this.seq = 0;
    this.calls = 0;
    this.rxBytes = 0;
    this.pending = new Map();
    this.broken = false;

    const rl = createInterface({ input: proc.stdout });
    rl.on('line', line => {
      if (!line.trim()) return;
      const bytes = Buffer.byteLength(line, 'utf8') + 1;
      this.rxBytes += bytes;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (!Object.hasOwn(msg, 'id')) return;
      const w = this.pending.get(msg.id);
      if (!w) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        w.reject(new Error(`MCP RPC error: ${JSON.stringify(msg.error)}`));
      } else {
        w.resolve({ result: msg.result, bytes });
      }
    });

    proc.on('close', () => {
      this.broken = true;
      for (const [, w] of this.pending) {
        w.reject(new Error(`MCP process exited: ${proc.err || 'no stderr'}`));
      }
      this.pending.clear();
    });
  }

  rpc(method, params = {}, notify = false, timeoutMs = 20000) {
    if (this.broken || this.proc.exitCode !== null || this.proc.signalCode !== null) {
      return Promise.reject(new Error('MCP client unavailable'));
    }
    const id = ++this.seq;
    const msg = notify
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id, method, params };
    const line = JSON.stringify(msg) + '\n';
    if (notify) {
      this.proc.stdin.write(line);
      return Promise.resolve({ result: null, bytes: 0 });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.broken = true;
        reject(new Error(`MCP timeout (${timeoutMs}ms) on ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); }
      });
      this.proc.stdin.write(line);
    });
  }

  async init() {
    const { result } = await this.rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'marrow-compare-bench', version: '1.0' }
    });
    await this.rpc('notifications/initialized', {}, true);
    return result.serverInfo;
  }

  async toolWithBytes(name, args) {
    this.calls++;
    const { result } = await this.rpc('tools/call', { name, arguments: args });
    const text = result?.content?.[0]?.text;
    if (result?.isError || typeof text !== 'string') {
      throw new Error(`MCP tool ${name} failed: ${JSON.stringify(result).slice(0, 400)}`);
    }
    return { text, bytes: Buffer.byteLength(text, 'utf8') };
  }

  async tool(name, args) {
    const { text } = await this.toolWithBytes(name, args);
    return text;
  }

  goto(url, extra = {}) {
    return this.tool('open', { profile: this.profile, url, ...extra });
  }

  click(selector, extra = {}) {
    return this.tool('act', { profile: this.profile, action: 'click', ref: selector, ...extra });
  }

  type(selector, value, extra = {}) {
    return this.tool('act', { profile: this.profile, action: 'type', ref: selector, value, ...extra });
  }

  select(selector, value, extra = {}) {
    return this.tool('act', { profile: this.profile, action: 'select', ref: selector, value, ...extra });
  }

  async evaluate(expression) {
    const text = await this.tool('act', { profile: this.profile, action: 'eval', ref: expression });
    return JSON.parse(text).value;
  }
}

#!/bin/sh
# Stage 3 / Pillar 3B + Pillar 5A End-to-End Gate:
#   - Flexbox row/column/row-reverse/gap & 3-column CSS Grid (incl. explicit spans) geometry
#   - document.elementFromPoint & document.elementsFromPoint z-index + pointer-events:none
#   - Fixed z-index:9999 cookie modal covering Submit button -> check_occlusion refuses blind click,
#     reports exact occluded_by blocker, dismissing modal allows click to succeed
#   - Tier-2 Native Visual Grounding (marrow visual --format svg & --format png + RPC page.visual + MCP):
#     valid <svg> & RFC 2083 PNG (signature + IHDR + CRC32 + zlib IDAT + IEND), @eN SoM badges,
#     embedded <canvas> drawings, strict secret redaction & password masking (0 secret leaks),
#     < 20 ms render time, and 0 Chromium processes spawned!
set -eu
cd "$(dirname "$0")/.." || exit 1

ROOT="$(pwd)"
TMP="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT

node - "$ROOT" "$TMP" <<'NODE'
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');

const [root, dir] = process.argv.slice(2);
const marrowBin = path.join(root, 'build/marrow');
const marrowdBin = path.join(root, 'build/marrowd');
const sock = path.join(dir, 'm.sock');
const vault = path.join(dir, 'v.db');
const logPath = path.join(dir, 'marrowd.log');
const KEY = 'visual-gate-master-key-abcdef012345';

let ok = 0;
let bad = 0;
const check = (name, got, want) => {
  const g = typeof got === 'string' ? got : JSON.stringify(got);
  const w = typeof want === 'string' ? want : JSON.stringify(want);
  if (g === w) {
    ok++;
  } else {
    bad++;
    console.error(`FAIL ${name}\n  want: ${w}\n  got:  ${String(g).slice(0, 700)}`);
  }
};
const near = (a, b, eps = 1.0) => Math.abs(a - b) <= eps;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const cli = (args, extraEnv = {}) => new Promise(resolve => {
  const proc = spawn(marrowBin, ['--socket', sock, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  let stdout = '';
  let stderr = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { stdout += d; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { stderr += d; });
  const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 15000);
  proc.on('exit', code => {
    clearTimeout(timer);
    let json = null;
    try { json = JSON.parse(stdout); } catch {}
    resolve({ code, out: stdout.trim(), err: stderr.trim(), json });
  });
});

const cliInput = (args, input, extraEnv = {}) => new Promise(resolve => {
  const proc = spawn(marrowBin, ['--socket', sock, ...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  });
  let stdout = '';
  let stderr = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => { stdout += d; });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', d => { stderr += d; });
  const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 15000);
  proc.on('exit', status => {
    clearTimeout(timer);
    resolve({ status, stdout, stderr });
  });
  proc.stdin.end(input);
});

// Pure JS IEEE 802.3 CRC32 for independent PNG chunk verification.
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function verifyPng(buf, wantW, wantH) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 57 || !buf.subarray(0, 8).equals(sig)) {
    return { valid: false, reason: 'bad signature' };
  }
  let pos = 8;
  let ihdr = null;
  let iend = false;
  const idats = [];
  const texts = [];
  let chunks = 0;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    if (pos + 12 + len > buf.length) return { valid: false, reason: 'truncated chunk' };
    const typeBuf = buf.subarray(pos + 4, pos + 8);
    const type = typeBuf.toString('ascii');
    const data = buf.subarray(pos + 8, pos + 8 + len);
    const gotCrc = buf.readUInt32BE(pos + 8 + len);
    const calcCrc = crc32(buf.subarray(pos + 4, pos + 8 + len));
    if (gotCrc !== calcCrc) return { valid: false, reason: `bad CRC32 on ${type}` };
    chunks++;
    if (type === 'IHDR') {
      if (len !== 13) return { valid: false, reason: 'bad IHDR length' };
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        comp: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'tEXt') {
      texts.push(data.toString('utf8'));
    } else if (type === 'IEND') {
      if (len !== 0) return { valid: false, reason: 'non-empty IEND' };
      iend = true;
    }
    pos += 12 + len;
  }
  if (!ihdr || !iend || pos !== buf.length || idats.length === 0) {
    return { valid: false, reason: 'missing required PNG chunks' };
  }
  if (ihdr.width !== wantW || ihdr.height !== wantH || ihdr.bitDepth !== 8 || ihdr.colorType !== 6) {
    return { valid: false, reason: `unexpected IHDR ${JSON.stringify(ihdr)}` };
  }
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idats));
  } catch (e) {
    return { valid: false, reason: `zlib inflate failed: ${e.message}` };
  }
  const expectedLen = wantH * (1 + wantW * 4);
  if (raw.length !== expectedLen) {
    return { valid: false, reason: `raw length ${raw.length} != ${expectedLen}` };
  }
  const hasRgb = (r, g, b) => {
    const stride = 1 + wantW * 4;
    for (let y = 0; y < wantH; y++) {
      const row = y * stride + 1;
      for (let x = 0; x < wantW; x++) {
        const p = row + x * 4;
        if (raw[p] === r && raw[p + 1] === g && raw[p + 2] === b) return true;
      }
    }
    return false;
  };
  return {
    valid: true,
    chunks,
    ihdr,
    texts: texts.join('\n'),
    hasCanvasMagenta: hasRgb(0xff, 0x00, 0xaa),
    hasBlueSom: hasRgb(0x25, 0x63, 0xeb),
    hasRedSom: hasRgb(0xdc, 0x26, 0x26),
  };
}

let orderHits = 0;

const srv = http.createServer((req, res) => {
  if (req.url === '/layout') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html><head><title>Layout &amp; Hit Test</title>
<style>
  body { margin: 0; }
  #flex-row { display: flex; width: 320px; height: 80px; gap: 20px; align-items: center; }
  #fa { flex: 1; height: 40px; }
  #fb { flex: 2; height: 20px; }
  #flex-col { display: flex; flex-direction: column; width: 200px; height: 140px; gap: 20px; }
  #fc1 { flex: 1; }
  #fc2 { flex: 1; }
  #grid3 { display: grid; width: 320px; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .gc { height: 40px; }
  #g-span { grid-column: 1 / 3; height: 40px; }
  #stack-low { position: absolute; top: 400px; left: 50px; width: 100px; height: 40px; z-index: 1; }
  #stack-hi { position: absolute; top: 400px; left: 50px; width: 100px; height: 40px; z-index: 20; }
  #stack-ghost { position: absolute; top: 400px; left: 50px; width: 100px; height: 40px; z-index: 999; pointer-events: none; }
</style></head><body>
  <div id="flex-row"><div id="fa">A</div><div id="fb">B</div></div>
  <div id="flex-col"><div id="fc1">C1</div><div id="fc2">C2</div></div>
  <div id="grid3">
    <div id="g1" class="gc">1</div>
    <div id="g2" class="gc">2</div>
    <div id="g3" class="gc">3</div>
    <div id="g-span">Span12</div>
    <div id="g5" class="gc">5</div>
  </div>
  <button id="stack-low">Low</button>
  <button id="stack-hi">High</button>
  <div id="stack-ghost">Ghost</div>
</body></html>`);
    return;
  }
  if (req.url === '/order' && req.method === 'POST') {
    orderHits++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, orders: orderHits }));
    return;
  }
  if (req.url === '/checkout') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html><head>
  <title>Checkout sk-ant-api03_ABCDEFGHIJ0123456789_xy</title>
  <style>
    body { margin: 0; font-size: 14px; }
    #wrap { display: grid; width: 640px; grid-template-columns: repeat(2, 1fr); gap: 16px; padding: 16px; }
    #submit-btn { width: 150px; height: 40px; background: #22c55e; }
    #pw { width: 180px; height: 30px; }
    #chart { width: 240px; height: 120px; }
    #cookie-modal { position: fixed; top: 0; left: 0; width: 640px; height: 78px; z-index: 9999; background: rgba(15, 23, 42, 0.85); color: #ffffff; }
    #dismiss-cookies { position: absolute; top: 18px; left: 420px; width: 160px; height: 40px; background: #f59e0b; }
  </style>
</head><body>
  <div id="wrap">
    <button id="submit-btn" onclick="window.__clicks=(window.__clicks||0)+1; fetch('/order',{method:'POST'});">Submit Order</button>
    <input id="pw" type="password" value="Hunter2SecretVault99!">
    <p id="sec">AWS AKIAIOSFODNN7EXAMPLE GH ghp_0123456789abcdefghij</p>
    <canvas id="chart" width="240" height="120"></canvas>
  </div>
  <div id="cookie-modal" role="dialog" aria-label="Cookie Consent">
    <p>We use cookies.</p>
    <button id="dismiss-cookies" onclick="document.getElementById('cookie-modal').style.display='none'">Accept Cookies</button>
  </div>
  <script>
    const c = document.getElementById('chart');
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ff00aa';
    ctx.fillRect(10, 10, 80, 50);
    ctx.fillStyle = '#000000';
    ctx.fillText('Token sk-proj-0123456789abcdefghij', 10, 95);
  </script>
</body></html>`);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

let daemon = null;
const startDaemon = async () => {
  const fd = fs.openSync(logPath, 'a', 0o600);
  daemon = spawn(marrowdBin, [
    '--socket', sock, '--vault', vault, '--max-workers', '8', '--threads', '2', '--settle-ms', '200',
  ], {
    stdio: ['ignore', fd, fd],
    env: { ...process.env, MARROW_MASTER_KEY: KEY },
  });
  daemon.done = new Promise(r => daemon.on('exit', (code, sig) => r(sig || code)));
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await sleep(20);
  await sleep(50);
};
const stopDaemon = async () => {
  if (!daemon) return 0;
  daemon.kill('SIGTERM');
  const rc = await daemon.done;
  daemon = null;
  return rc;
};

(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  await startDaemon();

  check('profile create', (await cli(['profile', 'create', '--count', '2'])).code, 0);

  // ---- 1. Flexbox & 3-Column CSS Grid Geometry + elementFromPoint / elementsFromPoint ----
  check('open /layout', (await cli(['open', 'p1', `${baseUrl}/layout`])).code, 0);
  const geomEval = await cli(['act', 'p1', 'eval', `(() => {
    const r = id => { const b = document.getElementById(id).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
    const topHit = document.elementFromPoint(75, 420).id;
    const allHits = document.elementsFromPoint(75, 420).map(e => e.id).filter(Boolean);
    return {
      fa: r('fa'), fb: r('fb'), fc1: r('fc1'), fc2: r('fc2'),
      g1: r('g1'), g2: r('g2'), g3: r('g3'), gSpan: r('g-span'), g5: r('g5'),
      topHit, allHits
    };
  })()`]);
  const g = geomEval.json && geomEval.json.value;
  check('Flexbox row grow+gap+align-items exact geometry', [
    geomEval.code,
    Boolean(g && near(g.fa[0], 0) && near(g.fa[1], 20) && near(g.fa[2], 100) && near(g.fa[3], 40)),
    Boolean(g && near(g.fb[0], 120) && near(g.fb[1], 30) && near(g.fb[2], 200) && near(g.fb[3], 20)),
  ], [0, true, true]);
  check('Flexbox column grow+gap exact geometry', [
    Boolean(g && near(g.fc1[1], 80) && near(g.fc1[2], 200) && near(g.fc1[3], 60)),
    Boolean(g && near(g.fc2[1], 160) && near(g.fc2[2], 200) && near(g.fc2[3], 60)),
  ], [true, true]);
  check('3-column CSS Grid + explicit grid-column: 1 / 3 span exact geometry', [
    Boolean(g && near(g.g1[0], 0) && near(g.g1[2], 100) && near(g.g1[3], 40)),
    Boolean(g && near(g.g2[0], 110) && near(g.g2[2], 100)),
    Boolean(g && near(g.g3[0], 220) && near(g.g3[2], 100)),
    Boolean(g && near(g.gSpan[0], 0) && near(g.gSpan[1] - g.g1[1], 50) && near(g.gSpan[2], 210)),
    Boolean(g && near(g.g5[0], 220) && near(g.g5[1] - g.g1[1], 50) && near(g.g5[2], 100)),
  ], [true, true, true, true, true]);
  check('elementFromPoint & elementsFromPoint respect z-index & skip pointer-events:none', [
    g && g.topHit,
    g && g.allHits,
  ], ['stack-hi', ['stack-hi', 'stack-low']]);

  // ---- 2. Cookie Modal Occlusion Detection & Action Refusal -> Dismiss -> Click Succeeds ----
  check('open /checkout', (await cli(['open', 'p2', `${baseUrl}/checkout`])).code, 0);
  const geoSnap = await cli(['snapshot', 'p2', '-i', '--geometry']);
  const submitNode = geoSnap.json && geoSnap.json.nodes && geoSnap.json.nodes.find(n => n.name === 'Submit Order');
  check('snapshot --geometry reports rect + occluded_by Cookie Consent modal on Submit Order', [
    geoSnap.code,
    Boolean(submitNode && submitNode.rect && submitNode.rect.w === 150 && submitNode.rect.h === 40),
    Boolean(submitNode && submitNode.occluded_by && submitNode.occluded_by.role === 'dialog' && submitNode.occluded_by.name === 'Cookie Consent' && submitNode.occluded_by.id === 'cookie-modal' && /^@e\d+$/.test(submitNode.occluded_by.ref) && submitNode.occluded_by.safe_ref.startsWith('snap-ref:')),
  ], [0, true, true]);

  const blockedAct = await cli(['act', 'p2', 'click', '#submit-btn', '--check-occlusion']);
  check('act --check-occlusion refuses blind click through cookie modal and names blocker', [
    blockedAct.code,
    Boolean(blockedAct.json && blockedAct.json.ok === false && blockedAct.json.occluded === true),
    Boolean(blockedAct.json && blockedAct.json.occluded_by && blockedAct.json.occluded_by.role === 'dialog' && blockedAct.json.occluded_by.name === 'Cookie Consent' && /^@e\d+$/.test(blockedAct.json.occluded_by.ref) && blockedAct.json.occluded_by.safe_ref.startsWith('snap-ref:')),
    orderHits,
  ], [0, true, true, 0]);

  // ---- 3. Tier-2 Native Visual Grounding (SVG & PNG) BEFORE dismissing modal (tests occlusion badge!) ----
  const svgOut = path.join(dir, 'page.svg');
  const pngOut = path.join(dir, 'page.png');
  const tSvg0 = process.hrtime.bigint();
  const visSvg = await cli(['visual', 'p2', '--format', 'svg', '--width', '800', '--height', '500', '-o', svgOut]);
  const wallSvgMs = Number(process.hrtime.bigint() - tSvg0) / 1e6;

  const tPng0 = process.hrtime.bigint();
  const visPng = await cli(['visual', 'p2', '--format', 'png', '--width', '800', '--height', '500', '-o', pngOut]);
  const wallPngMs = Number(process.hrtime.bigint() - tPng0) / 1e6;

  const svgTxt = fs.existsSync(svgOut) ? fs.readFileSync(svgOut, 'utf8') : '';
  const pngBuf = fs.existsSync(pngOut) ? fs.readFileSync(pngOut) : Buffer.alloc(0);
  const svgMode = fs.existsSync(svgOut) ? (fs.statSync(svgOut).mode & 0o777).toString(8) : '';
  const pngMode = fs.existsSync(pngOut) ? (fs.statSync(pngOut).mode & 0o777).toString(8) : '';

  const secretNeedles = [
    'sk-ant-api03_ABCDEFGHIJ0123456789_xy',
    'sk-proj-0123456789abcdefghij',
    'AKIAIOSFODNN7EXAMPLE',
    'ghp_0123456789abcdefghij',
    'Hunter2SecretVault99!',
  ];
  const svgLeaks = secretNeedles.filter(s => svgTxt.includes(s)).length;
  const pngAscii = pngBuf.toString('latin1');
  const pngLeaks = secretNeedles.filter(s => pngAscii.includes(s)).length;

  check('marrow visual --format svg produces valid redacted SoM SVG in < 20 ms', [
    visSvg.code,
    visSvg.json && visSvg.json.ok,
    visSvg.json && visSvg.json.tier,
    visSvg.json && visSvg.json.format,
    svgMode,
    svgTxt.startsWith('<svg ') && svgTxt.endsWith('</svg>'),
    /@e\d+/.test(svgTxt) && svgTxt.includes('data-occluded="true"'),
    svgTxt.includes('marrow-canvas') && svgTxt.includes('#ff00aa'),
    svgTxt.includes('[REDACTED_SECRET]') && svgTxt.includes('•••'),
    svgLeaks,
    Boolean(visSvg.json && visSvg.json.secrets_redacted >= 4 && visSvg.json.render_ms < 20),
  ], [0, true, 2, 'svg', '600', true, true, true, true, 0, true]);

  const pngCheck = verifyPng(pngBuf, 800, 500);
  check('marrow visual --format png produces valid RFC 2083 PNG (IHDR/CRC32/IDAT/IEND), SoM & canvas pixels, 0 leaks, < 20 ms', [
    visPng.code,
    visPng.json && visPng.json.ok,
    visPng.json && visPng.json.tier,
    visPng.json && visPng.json.format,
    pngMode,
    pngCheck.valid,
    pngCheck.hasCanvasMagenta,
    pngCheck.hasBlueSom,
    pngCheck.hasRedSom,
    /@e\d+/.test(pngCheck.texts || ''),
    pngLeaks,
    Boolean(visPng.json && visPng.json.secrets_redacted >= 4 && visPng.json.render_ms < 20),
  ], [0, true, 2, 'png', '600', true, true, true, true, true, 0, true]);

  // Inline RPC/MCP visual test (zero file output, returns inline svg & data_base64)
  const mcpIn = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'visual', arguments: { profile: 'p2', format: 'png', width: 320, height: 200, som: true } } }),
  ].join('\n') + '\n';
  const mcpRes = await cliInput(['mcp', '--profile', 'full'], mcpIn);
  const mcpLines = mcpRes.stdout.trim().split('\n').map(l => JSON.parse(l));
  const hasVisualTool = mcpLines[1] && mcpLines[1].result && mcpLines[1].result.tools.some(t => t.name === 'visual');
  const mcpVisBody = mcpLines[2] && mcpLines[2].result && !mcpLines[2].result.isError
    ? JSON.parse(mcpLines[2].result.content[0].text) : null;
  const mcpPngBuf = mcpVisBody && mcpVisBody.data_base64 ? Buffer.from(mcpVisBody.data_base64, 'base64') : Buffer.alloc(0);
  const mcpPngCheck = verifyPng(mcpPngBuf, 320, 200);
  check('MCP tools/list exposes visual and tools/call visual returns valid inline base64 PNG', [
    mcpRes.status,
    hasVisualTool,
    Boolean(mcpVisBody && mcpVisBody.ok && mcpVisBody.tier === 2 && mcpPngCheck.valid),
  ], [0, true, true]);

  // ---- 4. Dismiss Cookie Modal -> Submit Click Now Succeeds! ----
  const dismissRes = await cli(['act', 'p2', 'click', '#dismiss-cookies', '--check-occlusion', '--no-snapshot']);
  const submitRes = await cli(['act', 'p2', 'click', '#submit-btn', '--check-occlusion', '--no-snapshot']);
  const clicksAfter = await cli(['act', 'p2', 'eval', 'window.__clicks || 0']);
  check('dismissing cookie modal allows check-occlusion click on Submit Order to succeed', [
    dismissRes.code,
    Boolean(dismissRes.json && dismissRes.json.ok === true),
    submitRes.code,
    Boolean(submitRes.json && submitRes.json.ok === true && !submitRes.json.occluded),
    clicksAfter.json && clicksAfter.json.value,
    orderHits,
  ], [0, true, 0, true, 1, 1]);

  // ---- 5. Verify 0 Tier-3 Escalations / 0 Chromium Processes Spawned ----
  const st = (await cli(['stats'])).json;
  const childProcs = spawnSync('pgrep', ['-P', String(daemon.pid)], { encoding: 'utf8' });
  const childPids = (childProcs.stdout || '').trim() ? childProcs.stdout.trim().split('\n').filter(Boolean) : [];
  let nonWorkerChildren = 0;
  for (const cpid of childPids) {
    const cmd = (spawnSync('ps', ['-o', 'args=', '-p', cpid], { encoding: 'utf8' }).stdout || '').trim();
    if (!cmd.includes('--worker-child')) nonWorkerChildren++;
  }
  check('0 Tier-3 escalations / 0 Chromium child processes spawned', [
    st && st.escalations,
    nonWorkerChildren,
  ], [0, 0]);

  check('clean daemon stop', await stopDaemon(), 0);
  srv.close();

  console.log(JSON.stringify({
    checks: ok + bad,
    passed: ok,
    failed: bad,
    svg_render_ms: visSvg.json ? visSvg.json.render_ms : -1,
    svg_wall_ms: +wallSvgMs.toFixed(2),
    svg_bytes: svgTxt.length,
    png_render_ms: visPng.json ? visPng.json.render_ms : -1,
    png_wall_ms: +wallPngMs.toFixed(2),
    png_bytes: pngBuf.length,
    svg_leaks: svgLeaks,
    png_leaks: pngLeaks,
    escalations: st ? st.escalations : -1,
  }));
  process.exit(bad ? 1 : 0);
})().catch(async e => {
  console.error('FAIL visual_gate crashed:', e);
  try { await stopDaemon(); } catch {}
  try { srv.close(); } catch {}
  process.exit(1);
});
NODE

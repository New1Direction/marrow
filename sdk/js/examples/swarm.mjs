// Multi-agent Marrow swarm example using @marrow/sdk.
// Demonstrates lazy auto-spawn, persistent multiplexed concurrency across isolated profiles,
// speculative dry-run preview, checkpointing, and clean teardown.
import http from 'node:http';
import { createMarrow } from '../index.mjs';

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const agent = url.searchParams.get('agent') || '0';
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html><head><title>Agent ${agent}</title></head><body>
    <main>
      <h1>Workspace ${agent}</h1>
      <button id="go">Run Task ${agent}</button>
    </main>
  </body></html>`);
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

// Zero processes spawned until the first RPC call runs.
const marrow = createMarrow({ spawn: true, threads: 4, maxWorkers: 16 });

try {
  const agents = 8;
  await marrow.createProfiles(agents);

  const snapshots = await Promise.all(
    Array.from({ length: agents }, (_, idx) => {
      const session = marrow.session(`p${idx + 1}`);
      return session.open(`${baseUrl}/?agent=${idx + 1}`, {
        format: 'markdown',
        mainOnly: true,
        sanitize: true,
      });
    }),
  );

  for (let i = 0; i < snapshots.length; i++) {
    console.log(`p${i + 1}: ${snapshots[i].title}`);
  }

  const stats = await marrow.stats();
  console.log(
    `Completed ${agents} parallel agents over ${marrow.socketConnectCount} persistent socket ` +
    `(live_workers=${stats.live_workers}, rss_mb=${(stats.rss_bytes / 1048576).toFixed(1)})`,
  );
} finally {
  await marrow.close();
  server.close();
}

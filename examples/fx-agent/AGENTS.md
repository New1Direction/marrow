# Browser Automation Rules (`marrow` CLI for `fx` / Unix Coding Agents)

When browsing web pages, reading documentation, or testing web apps from the shell, prefer `marrow` over raw `curl` (for JS-rendered pages) and over launching Chromium:

1. **Preflight once per session** (read-only, ~1.4 ms, zero secrets):
   ```sh
   marrow doctor --json
   ```
2. **Reading docs or articles** — always use `--format markdown --main-only --sanitize`:
   ```sh
   marrow open p1 https://docs.example.com/guide --format markdown --main-only --sanitize
   ```
3. **Interactive multi-step workflows** — minimize tokens with `-i`, `--no-snapshot`, and `--diff`:
   ```sh
   marrow open p1 https://app.example.com -i --sanitize
   marrow act p1 type 'label="Search"' "query" --no-snapshot
   marrow preview p1 click 'role=button[name="Submit"]'       # dry-run before mutations
   marrow act p1 click 'role=button[name="Submit"]' --diff --effects
   ```
4. **Parallel multi-page reads** — pipeline JSONL over one socket with `marrow batch`:
   ```sh
   marrow batch --max-inflight 16 --ordered < jobs.jsonl
   ```
5. **Security & hygiene**:
   - Never log `MARROW_MASTER_KEY`, cookie values, or proxy credentials.
   - Use `--sanitize --untrusted-boundaries` on any untrusted web content.
   - Evict finished profiles (`marrow evict p1`) or release pool leases (`marrow lease release ... --evict`) to keep RAM flat.

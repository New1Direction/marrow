// Framework-agnostic AI tool adapters for Marrow (OpenAI, Anthropic, Vercel AI SDK).
// Zero runtime dependencies; zero import-time side effects.

const PROFILE_PROP = Object.freeze({
  type: 'string',
  description: 'Profile id (e.g. "p1") or active speculative branch name',
});

const LEASE_TOKEN_PROP = Object.freeze({
  type: 'string',
  description: 'Optional fencing lease token when operating on a leased profile',
});

/**
 * Canonical Marrow tool catalog matching `cli/connector.blood` and Phase-6 swarm primitives.
 */
export const TOOL_CATALOG = Object.freeze([
  {
    name: 'profile_create',
    method: 'profile.create',
    description: 'Create isolated browser profiles. Each has its own cookies, storage, and optional proxy.',
    takesProfile: false,
    parameters: {
      type: 'object',
      properties: {
        count: { type: 'integer', minimum: 1, maximum: 100000, description: 'Number of profiles to create (default 1)' },
        proxies: { type: 'array', items: { type: 'string' }, description: 'Proxy URIs, assigned round-robin' },
      },
    },
    safety: { read_only: false, idempotent: false, network_access: false, tier: 'vault', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'profile_get',
    method: 'profile.get',
    description: 'Show a profile\'s settings and how much state it holds, never cookie values.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: { profile: PROFILE_PROP },
      required: ['profile'],
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: 'vault', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'profile_export',
    method: 'profile.export',
    description: 'Export an isolated profile (cookies, localStorage, sessionStorage, IndexedDB, and optional durable checkpoints) to an AES-256-GCM encrypted .marrowprofile bundle using an independent passphrase env var.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        out: { type: 'string', description: 'Destination file path for the mode-0600 .marrowprofile bundle' },
        passphrase_env: { type: 'string', description: 'Env var holding the export passphrase (>= 16 chars, default MARROW_BUNDLE_KEY)' },
        include_checkpoints: { type: 'boolean', description: 'Include durable encrypted checkpoints belonging to the profile' },
        no_proxy: { type: 'boolean', description: 'Strip proxy URI/credentials from the exported bundle' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: 'vault', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'profile_import',
    method: 'profile.import',
    description: 'Verify and import an AES-256-GCM encrypted .marrowprofile bundle into this daemon\'s encrypted vault (re-encrypted under the local master key).',
    takesProfile: false,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the .marrowprofile encrypted bundle file' },
        as: { type: 'string', description: 'Optional target profile id (e.g. p2); omit to allocate a new profile id' },
        passphrase_env: { type: 'string', description: 'Env var holding the import passphrase (>= 16 chars, default MARROW_BUNDLE_KEY)' },
        overwrite: { type: 'boolean', description: 'Allow overwriting an existing target profile' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['path'],
    },
    safety: { read_only: false, idempotent: false, network_access: false, tier: 'vault', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'open',
    method: 'open',
    description: 'Open a URL in a profile. Returns an a11y snapshot (whose @eN refs work with act), clean CommonMark markdown, or structured tables.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        url: { type: 'string', description: 'URL to open' },
        tier: { type: 'string', enum: ['auto', 'auto-escalate', '1', '2', '3'], description: '1 fetches without scripts; 2 runs the page; auto-escalate hands off Tier-2 walls to Tier 3' },
        auto_escalate: { type: 'boolean', description: 'Automatically escalate to Tier 3 if a Tier-2 wall is detected' },
        require_visual: { type: 'boolean', description: 'Require visual Tier-3 rendering' },
        snapshot: { type: 'boolean', description: 'Include a page snapshot (default true)' },
        interactive: { type: 'boolean', description: 'Return only interactive controls with @eN refs' },
        diff: { type: 'boolean', description: 'Return only changes since the tab\'s previous snapshot' },
        format: { type: 'string', enum: ['a11y', 'markdown', 'tables'], description: 'Snapshot output format' },
        main_only: { type: 'boolean', description: 'For markdown format, prefer <main>/<article> and strip chrome' },
        sanitize: { type: 'boolean', description: 'Strip hidden/camouflaged text and invisible bidi/zero-width characters' },
        untrusted_boundaries: { type: 'boolean', description: 'Wrap untrusted page content metadata cleanly for prompt-injection defense' },
        effects: { type: 'boolean', description: 'Include per-action state effects ledger' },
        idempotency_key: { type: 'string', description: 'Idempotency key to deduplicate retries' },
        approval_token: { type: 'string', description: 'Single-use approval token returned by a prior -32017 error' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile', 'url'],
    },
    safety: { read_only: false, idempotent: false, network_access: true, tier: 'auto|1|2|3', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'snapshot',
    method: 'snapshot',
    description: 'Return the current page as an accessibility tree, interactive-only list, delta diff, clean CommonMark markdown, or structured JSON tables.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        interactive: { type: 'boolean', description: 'Return only interactive controls with @eN refs' },
        diff: { type: 'boolean', description: 'Return only changes since the tab\'s previous snapshot' },
        format: { type: 'string', enum: ['a11y', 'markdown', 'tables'], description: 'Output format' },
        main_only: { type: 'boolean', description: 'For markdown format, prefer <main>/<article> and strip chrome' },
        scope: { type: 'string', description: 'Restrict snapshot to a subtree matched by @eN ref, semantic locator, or CSS selector' },
        sanitize: { type: 'boolean', description: 'Strip hidden/camouflaged text and invisible bidi/zero-width characters' },
        untrusted_boundaries: { type: 'boolean', description: 'Wrap untrusted page content metadata cleanly' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: '2|3', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'act',
    method: 'act',
    description: 'Click, type into, select in, or submit an element by @eN ref, semantic locator (role=, label=, placeholder=, text=, testid=), or CSS selector, or evaluate JavaScript.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        action: { type: 'string', enum: ['click', 'type', 'select', 'submit', 'eval'] },
        ref: { type: 'string', description: 'An @eN ref, semantic locator, CSS selector, or for eval the JS expression' },
        value: { type: 'string', description: 'Value for type or select actions' },
        snapshot: { type: 'boolean', description: 'Include a fresh snapshot (default true)' },
        interactive: { type: 'boolean', description: 'Return only interactive controls with @eN refs' },
        diff: { type: 'boolean', description: 'Return only changes since the tab\'s previous snapshot' },
        sanitize: { type: 'boolean', description: 'Strip hidden/camouflaged text and invisible characters' },
        untrusted_boundaries: { type: 'boolean', description: 'Wrap untrusted page content metadata cleanly' },
        effects: { type: 'boolean', description: 'Include per-action state effects ledger' },
        idempotency_key: { type: 'string', description: 'Idempotency key to deduplicate retries' },
        approval_token: { type: 'string', description: 'Single-use approval token from a prior -32017 error' },
        dry_run: { type: 'boolean', description: 'Execute speculatively in an ephemeral readonly clone with zero side effects' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile', 'action', 'ref'],
    },
    safety: { read_only: false, idempotent: false, network_access: true, tier: '2|3', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'preview',
    method: 'preview',
    description: 'Run a speculative dry-run preview of click, type, select, submit, or eval in an isolated ephemeral clone without mutating live state, vault, or sending mutating HTTP requests.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        action: { type: 'string', enum: ['click', 'type', 'select', 'submit', 'eval'] },
        ref: { type: 'string', description: 'An @eN ref, semantic locator, CSS selector, or for eval the expression' },
        value: { type: 'string' },
        snapshot: { type: 'boolean', description: 'Include the speculative post-action snapshot (default false)' },
        interactive: { type: 'boolean', description: 'Use interactive-only snapshot mode' },
        sanitize: { type: 'boolean', description: 'Strip hidden/camouflaged text and invisible characters' },
        untrusted_boundaries: { type: 'boolean', description: 'Wrap untrusted page content metadata cleanly' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile', 'action', 'ref'],
    },
    safety: { read_only: true, idempotent: true, network_access: true, tier: '2', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'wait',
    method: 'wait',
    description: 'Wait cooperatively for a CSS selector or semantic locator, visible text, URL substring, or network/timer idle without polling.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        selector: { type: 'string', description: 'CSS selector or semantic locator to wait until visible' },
        text: { type: 'string', description: 'Visible page text substring to wait for' },
        url: { type: 'string', description: 'URL substring to wait for' },
        idle: { type: 'boolean', description: 'Wait until network fetches and imminent timers settle' },
        timeout_ms: { type: 'integer', minimum: 0, maximum: 120000, description: 'Maximum wait duration in ms (default 5000)' },
        snapshot: { type: 'boolean', description: 'Embed a page snapshot in the result (default false)' },
        interactive: { type: 'boolean', description: 'Embed an interactive-only snapshot' },
        diff: { type: 'boolean', description: 'Embed a delta snapshot' },
        sanitize: { type: 'boolean', description: 'Sanitize embedded snapshot' },
        untrusted_boundaries: { type: 'boolean', description: 'Wrap untrusted page content metadata cleanly' },
        effects: { type: 'boolean', description: 'Include per-action state effects ledger' },
        idempotency_key: { type: 'string', description: 'Idempotency key to deduplicate retries' },
        approval_token: { type: 'string', description: 'Single-use approval token' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: true, idempotent: true, network_access: true, tier: '2|3', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'fetch',
    method: 'fetch',
    description: 'Send one HTTP request with a profile\'s cookies and proxy, without loading a page.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        method: { type: 'string', description: 'HTTP method (default GET)' },
        url: { type: 'string', description: 'Request URL' },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
        body: { type: 'string' },
        json: { description: 'JSON payload (sets Content-Type: application/json)' },
        effects: { type: 'boolean', description: 'Include per-action state effects ledger' },
        idempotency_key: { type: 'string', description: 'Idempotency key to deduplicate retries' },
        approval_token: { type: 'string', description: 'Single-use approval token' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile', 'url'],
    },
    safety: { read_only: false, idempotent: false, network_access: true, tier: '1', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'screenshot',
    method: 'screenshot',
    description: 'Capture a PNG screenshot of a profile mounted on Tier 3 (or auto-escalate from Tier 2 when enabled).',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        out: { type: 'string', description: 'Destination file path (mode 0600); omit for base64' },
        full_page: { type: 'boolean', description: 'Capture full scrollable page' },
        auto_escalate: { type: 'boolean', description: 'Auto-escalate Tier-2 profile to Tier 3' },
        require_visual: { type: 'boolean', description: 'Request visual Tier-3 escalation' },
        effects: { type: 'boolean', description: 'Include per-action state effects ledger' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: '3', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'auth_mint',
    method: 'auth.mint',
    description: 'Human-interactive Tier-3 auth session handoff: imports origin-scoped cookies, storage, and IndexedDB into the encrypted vault and demotes to Tier 2.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        url: { type: 'string', description: 'Login URL (http:// or https://)' },
        cdp: { type: 'string', description: 'Attach mode CDP endpoint (ws://... or http://127.0.0.1:PORT)' },
        bin: { type: 'string', description: 'Managed mode browser binary path' },
        user_data_dir: { type: 'string', description: 'Managed mode optional persistent browser directory' },
        headed: { type: 'boolean', description: 'Launch a visible browser window in managed mode' },
        origins: { type: 'array', items: { type: 'string' }, description: 'Allowed origins for strict state extraction' },
        wait_url: { type: 'string', description: 'Wait until tab URL contains this substring' },
        wait_selector: { type: 'string', description: 'Wait until a visible element matches this CSS selector' },
        wait_cookie: { type: 'string', description: 'Wait until a cookie with this name is present' },
        timeout_ms: { type: 'integer', minimum: 1, maximum: 600000 },
        effects: { type: 'boolean' },
        approval_token: { type: 'string' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile', 'url'],
    },
    safety: { read_only: false, idempotent: false, network_access: true, tier: 'tier3', profile_isolated: true, destructive: false, effect: 'auth_session_import' },
  },
  {
    name: 'checkpoint_create',
    method: 'checkpoint.create',
    description: 'Capture a checkpoint (DOM, JS heap, timers, cookies, storage, @eN refs) of a resting profile, optionally durable in encrypted vault.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        label: { type: 'string', description: 'Optional human-readable label' },
        durable: { type: 'boolean', description: 'Persist AES-256-GCM encrypted checkpoint in vault.db across daemon restarts' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: false, idempotent: false, network_access: false, tier: '2', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'checkpoint_list',
    method: 'checkpoint.list',
    description: 'List checkpoints and their memory usage (never exposes cookies or storage).',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: { profile: PROFILE_PROP },
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'checkpoint_restore',
    method: 'checkpoint.restore',
    description: 'Atomically restore a profile\'s state from a live or durable checkpoint.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        checkpoint_id: { type: 'string', description: 'Checkpoint id returned by checkpoint_create' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile', 'checkpoint_id'],
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: '2', profile_isolated: true, destructive: false, effect: 'idempotent_effect' },
  },
  {
    name: 'checkpoint_delete',
    method: 'checkpoint.delete',
    description: 'Delete a stored checkpoint and free its memory/vault space immediately.',
    takesProfile: false,
    parameters: {
      type: 'object',
      properties: {
        checkpoint_id: { type: 'string', description: 'Checkpoint id to delete' },
      },
      required: ['checkpoint_id'],
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: true, effect: 'idempotent_effect' },
  },
  {
    name: 'checkpoint_fork',
    method: 'checkpoint.fork',
    description: 'Fork a checkpoint (or live profile state) into another profile or 1..32 isolated speculative branches with an egress firewall.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        checkpoint_id: { type: 'string', description: 'Optional checkpoint id; omit to fork current live state' },
        into: { type: 'string', description: 'Target profile or speculative branch name' },
        count: { type: 'integer', minimum: 1, maximum: 32, description: 'Number of speculative sibling branches to fan out atomically' },
        speculative: { type: 'boolean', description: 'Run in isolated in-memory speculative branch(es)' },
        net_policy: { type: 'string', enum: ['readonly', 'offline', 'live'], description: 'Network egress firewall policy' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: false, idempotent: false, network_access: false, tier: '2', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'checkpoint_promote',
    method: 'checkpoint.promote',
    description: 'Atomically promote a winning speculative branch\'s state into its parent profile and discard the branch.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        into: { type: 'string', description: 'Target vaulted parent profile (defaults to branch parent)' },
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: false, idempotent: false, network_access: false, tier: 'vault', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'checkpoint_discard',
    method: 'checkpoint.discard',
    description: 'Discard a speculative branch and immediately free 100% of its RAM without touching SQLite.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        lease_token: LEASE_TOKEN_PROP,
      },
      required: ['profile'],
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: '2', profile_isolated: true, destructive: true, effect: 'idempotent_effect' },
  },
  {
    name: 'policy_set',
    method: 'policy.set',
    description: 'Configure a declarative global or per-profile session security policy.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        policy: { type: 'object', description: 'Declarative policy object (allow_domains, deny_domains, allow_methods, deny_methods, domain_methods, block_private_ips, max_requests_per_action, require_approval)' },
        lease_token: LEASE_TOKEN_PROP,
      },
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: false, effect: 'idempotent_effect' },
  },
  {
    name: 'policy_get',
    method: 'policy.get',
    description: 'Inspect the active global or per-profile session security policy.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        lease_token: LEASE_TOKEN_PROP,
      },
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: false, effect: 'read_only' },
  },
  {
    name: 'policy_clear',
    method: 'policy.clear',
    description: 'Clear the global, per-profile, or all session security policies.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        all: { type: 'boolean', description: 'Clear global policy, all per-profile overrides, and pending approvals' },
        lease_token: LEASE_TOKEN_PROP,
      },
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: true, effect: 'idempotent_effect' },
  },
  {
    name: 'lease_acquire',
    method: 'lease.acquire',
    description: 'Atomically acquire an exclusive fencing lease on a profile or from a named pool.',
    takesProfile: false,
    parameters: {
      type: 'object',
      properties: {
        pool: { type: 'string', description: 'Pool name (default "default")' },
        profile: PROFILE_PROP,
        owner: { type: 'string', description: 'Logical worker/agent owner identifier' },
        ttl_ms: { type: 'integer', minimum: 1000, maximum: 3600000, description: 'Lease TTL in milliseconds (default 60000)' },
        auto_create: { type: 'boolean', description: 'Auto-create a profile if the pool has no free profiles' },
      },
    },
    safety: { read_only: false, idempotent: false, network_access: false, tier: 'daemon', profile_isolated: true, destructive: false, effect: 'non_idempotent_effect' },
  },
  {
    name: 'lease_renew',
    method: 'lease.renew',
    description: 'Extend an active profile lease TTL using its fencing token.',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        token: { type: 'string', description: 'Active lease fencing token' },
        lease_token: LEASE_TOKEN_PROP,
        ttl_ms: { type: 'integer', minimum: 1000, maximum: 3600000 },
      },
      required: ['profile'],
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: false, effect: 'idempotent_effect' },
  },
  {
    name: 'lease_release',
    method: 'lease.release',
    description: 'Release an active profile lease (optionally evicting the tab from RAM).',
    takesProfile: true,
    parameters: {
      type: 'object',
      properties: {
        profile: PROFILE_PROP,
        token: { type: 'string', description: 'Active lease fencing token' },
        lease_token: LEASE_TOKEN_PROP,
        evict: { type: 'boolean', description: 'Evict profile from live RAM upon release' },
      },
      required: ['profile'],
    },
    safety: { read_only: false, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: true, destructive: false, effect: 'idempotent_effect' },
  },
  {
    name: 'lease_list',
    method: 'lease.list',
    description: 'List active profile leases without exposing lease tokens.',
    takesProfile: false,
    parameters: {
      type: 'object',
      properties: {
        pool: { type: 'string', description: 'Optional pool filter' },
      },
    },
    safety: { read_only: true, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: false, destructive: false, effect: 'read_only' },
  },
  {
    name: 'stats',
    method: 'stats',
    description: 'Memory, live workers, profile count, checkpoints, and swap latency.',
    takesProfile: false,
    parameters: { type: 'object', properties: {} },
    safety: { read_only: true, idempotent: true, network_access: false, tier: 'daemon', profile_isolated: false, destructive: false, effect: 'read_only' },
  },
]);

export const TOOL_PROFILES = Object.freeze({
  core: Object.freeze(['open', 'act', 'snapshot', 'wait', 'fetch']),
  standard: Object.freeze([
    'open',
    'act',
    'snapshot',
    'wait',
    'fetch',
    'profile_create',
    'profile_get',
    'preview',
    'checkpoint_create',
    'checkpoint_restore',
    'stats',
  ]),
  full: Object.freeze(TOOL_CATALOG.map(t => t.name)),
});

const TOOL_BY_NAME = new Map(TOOL_CATALOG.map(t => [t.name, t]));

function cloneSchema(schema, defaultProfile) {
  const out = structuredClone(schema);
  if (defaultProfile && out && out.properties && out.properties.profile) {
    out.properties.profile = {
      ...out.properties.profile,
      description: `${out.properties.profile.description} (defaults to "${defaultProfile}")`,
    };
    if (Array.isArray(out.required)) {
      out.required = out.required.filter(k => k !== 'profile');
      if (out.required.length === 0) delete out.required;
    }
  }
  return out;
}

function selectDescriptors(options = {}) {
  const profile = options.profile || 'full';
  const names = TOOL_PROFILES[profile];
  if (!names) {
    throw new RangeError(`Unknown tool profile "${profile}"; expected "core", "standard", or "full"`);
  }
  const defaultProfile = options.defaultProfile || undefined;
  return names.map(name => {
    const def = TOOL_BY_NAME.get(name);
    return {
      name: def.name,
      method: def.method,
      description: def.description,
      parameters: cloneSchema(def.parameters, def.takesProfile ? defaultProfile : undefined),
      safety: { ...def.safety },
    };
  });
}

/**
 * Formats Marrow tools for OpenAI Chat Completions / Responses API (`tools: [...]`).
 */
export function toOpenAITools(options = {}) {
  return selectDescriptors(options).map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

/**
 * Formats Marrow tools for Anthropic Messages API (`tools: [...]`).
 */
export function toAnthropicTools(options = {}) {
  return selectDescriptors(options).map(t => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

/**
 * Formats Marrow tools as a Vercel AI SDK tool map (`{ [name]: { description, parameters, inputSchema, execute } }`).
 */
export function toVercelTools(client, options = {}) {
  const descriptors = selectDescriptors(options);
  const execute = makeExecutor(client, options);
  const map = {};
  for (const t of descriptors) {
    map[t.name] = {
      description: t.description,
      parameters: t.parameters,
      inputSchema: t.parameters,
      execute: (args, callOpts) => execute(t.name, args, callOpts),
    };
  }
  return map;
}

function makeExecutor(client, options = {}) {
  const defaultProfile = options.defaultProfile || undefined;
  const defaultLeaseToken = options.leaseToken || options.defaultLeaseToken || undefined;

  return async function execute(name, rawArgs = {}, callOpts = {}) {
    const def = TOOL_BY_NAME.get(name);
    if (!def) {
      throw new RangeError(`Unknown Marrow tool: "${name}"`);
    }
    let args = rawArgs;
    if (typeof args === 'string') {
      try {
        args = args.trim() ? JSON.parse(args) : {};
      } catch (err) {
        throw new SyntaxError(`Invalid JSON arguments for tool "${name}": ${err.message}`);
      }
    }
    if (args === null || args === undefined) {
      args = {};
    }
    if (typeof args !== 'object' || Array.isArray(args)) {
      throw new TypeError(`Tool "${name}" arguments must be a JSON object`);
    }

    const params = { ...args };
    if (def.takesProfile && params.profile === undefined && defaultProfile !== undefined) {
      params.profile = defaultProfile;
    }
    if (defaultLeaseToken !== undefined && params.lease_token === undefined && def.takesProfile) {
      params.lease_token = defaultLeaseToken;
    }
    if ((name === 'lease_renew' || name === 'lease_release') && params.lease_token && !params.token) {
      params.token = params.lease_token;
    } else if ((name === 'lease_renew' || name === 'lease_release') && params.token && !params.lease_token) {
      params.lease_token = params.token;
    }

    return client.call(def.method, params, callOpts);
  };
}

/**
 * Creates a multi-framework tool bundle bound to a Marrow client.
 */
export function createTools(client, options = {}) {
  const profile = options.profile || 'full';
  const descriptors = selectDescriptors(options);
  const execute = makeExecutor(client, options);
  const openai = descriptors.map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
  const anthropic = descriptors.map(t => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
  const vercel = {};
  for (const t of descriptors) {
    vercel[t.name] = {
      description: t.description,
      parameters: t.parameters,
      inputSchema: t.parameters,
      execute: (args, callOpts) => execute(t.name, args, callOpts),
    };
  }

  return {
    profile,
    tools: descriptors,
    openai,
    anthropic,
    vercel,
    execute,
    toOpenAI: () => structuredClone(openai),
    toAnthropic: () => structuredClone(anthropic),
    toVercelAI: () => ({ ...vercel }),
  };
}

"""OpenAI and Anthropic AI framework tool schemas and argument preparation for Marrow."""

from __future__ import annotations

import copy
import json
from typing import Any

_PROFILE_PROP: dict[str, Any] = {
    "type": "string",
    "description": 'Profile id (e.g. "p1") or active speculative branch name',
}

_LEASE_TOKEN_PROP: dict[str, Any] = {
    "type": "string",
    "description": "Optional fencing lease token when operating on a leased profile",
}

TOOL_CATALOG: tuple[dict[str, Any], ...] = (
    {
        "name": "profile_create",
        "method": "profile.create",
        "description": "Create isolated browser profiles. Each has its own cookies, storage, and optional proxy.",
        "takes_profile": False,
        "parameters": {
            "type": "object",
            "properties": {
                "count": {"type": "integer", "minimum": 1, "maximum": 100000, "description": "Number of profiles to create"},
                "proxies": {"type": "array", "items": {"type": "string"}, "description": "Proxy URIs assigned round-robin"},
            },
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": False, "tier": "vault", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "profile_get",
        "method": "profile.get",
        "description": "Show a profile's settings and how much state it holds, never cookie values.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {"profile": _PROFILE_PROP},
            "required": ["profile"],
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "vault", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "profile_export",
        "method": "profile.export",
        "description": "Export an isolated profile (cookies, localStorage, sessionStorage, IndexedDB, and optional durable checkpoints) to an AES-256-GCM encrypted .marrowprofile bundle using an independent passphrase env var.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "out": {"type": "string", "description": "Destination file path for the mode-0600 .marrowprofile bundle"},
                "passphrase_env": {"type": "string", "description": "Env var holding the export passphrase (>= 16 chars, default MARROW_BUNDLE_KEY)"},
                "include_checkpoints": {"type": "boolean", "description": "Include durable encrypted checkpoints belonging to the profile"},
                "no_proxy": {"type": "boolean", "description": "Strip proxy URI/credentials from the exported bundle"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "vault", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "profile_import",
        "method": "profile.import",
        "description": "Verify and import an AES-256-GCM encrypted .marrowprofile bundle into this daemon's encrypted vault (re-encrypted under the local master key).",
        "takes_profile": False,
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Path to the .marrowprofile encrypted bundle file"},
                "as": {"type": "string", "description": "Optional target profile id (e.g. p2); omit to allocate a new profile id"},
                "passphrase_env": {"type": "string", "description": "Env var holding the import passphrase (>= 16 chars, default MARROW_BUNDLE_KEY)"},
                "overwrite": {"type": "boolean", "description": "Allow overwriting an existing target profile"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["path"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": False, "tier": "vault", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "open",
        "method": "open",
        "description": "Open a URL in a profile. Returns an a11y snapshot (whose @eN refs work with act), clean CommonMark markdown, or structured tables.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "url": {"type": "string", "description": "URL to open"},
                "tier": {"type": "string", "enum": ["auto", "auto-escalate", "1", "2", "3"]},
                "auto_escalate": {"type": "boolean"},
                "require_visual": {"type": "boolean"},
                "snapshot": {"type": "boolean", "description": "Include a page snapshot (default true)"},
                "interactive": {"type": "boolean", "description": "Return only interactive controls with @eN refs"},
                "diff": {"type": "boolean", "description": "Return only changes since the previous snapshot"},
                "format": {"type": "string", "enum": ["a11y", "markdown", "tables"]},
                "main_only": {"type": "boolean"},
                "sanitize": {"type": "boolean"},
                "untrusted_boundaries": {"type": "boolean"},
                "effects": {"type": "boolean"},
                "idempotency_key": {"type": "string"},
                "approval_token": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile", "url"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": True, "tier": "auto|1|2|3", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "snapshot",
        "method": "snapshot",
        "description": "Return the current page as an accessibility tree, interactive-only list, delta diff, clean CommonMark markdown, or structured JSON tables.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "interactive": {"type": "boolean"},
                "diff": {"type": "boolean"},
                "format": {"type": "string", "enum": ["a11y", "markdown", "tables"]},
                "main_only": {"type": "boolean"},
                "scope": {"type": "string"},
                "sanitize": {"type": "boolean"},
                "untrusted_boundaries": {"type": "boolean"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "2|3", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "act",
        "method": "act",
        "description": "Click, type into, select in, or submit an element by @eN ref, semantic locator (role=, label=, placeholder=, text=, testid=), or CSS selector, or evaluate JavaScript.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "action": {"type": "string", "enum": ["click", "type", "select", "submit", "eval"]},
                "ref": {"type": "string", "description": "An @eN ref, semantic locator, CSS selector, or JS expression for eval"},
                "value": {"type": "string"},
                "snapshot": {"type": "boolean"},
                "interactive": {"type": "boolean"},
                "diff": {"type": "boolean"},
                "sanitize": {"type": "boolean"},
                "untrusted_boundaries": {"type": "boolean"},
                "effects": {"type": "boolean"},
                "idempotency_key": {"type": "string"},
                "approval_token": {"type": "string"},
                "dry_run": {"type": "boolean"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile", "action", "ref"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": True, "tier": "2|3", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "preview",
        "method": "preview",
        "description": "Run a speculative dry-run preview of click, type, select, submit, or eval in an isolated ephemeral clone without mutating live state, vault, or sending mutating HTTP requests.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "action": {"type": "string", "enum": ["click", "type", "select", "submit", "eval"]},
                "ref": {"type": "string"},
                "value": {"type": "string"},
                "snapshot": {"type": "boolean"},
                "interactive": {"type": "boolean"},
                "sanitize": {"type": "boolean"},
                "untrusted_boundaries": {"type": "boolean"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile", "action", "ref"],
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": True, "tier": "2", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "wait",
        "method": "wait",
        "description": "Wait cooperatively for a CSS selector or semantic locator, visible text, URL substring, or network/timer idle without polling.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "selector": {"type": "string"},
                "text": {"type": "string"},
                "url": {"type": "string"},
                "idle": {"type": "boolean"},
                "timeout_ms": {"type": "integer", "minimum": 0, "maximum": 120000},
                "snapshot": {"type": "boolean"},
                "interactive": {"type": "boolean"},
                "diff": {"type": "boolean"},
                "sanitize": {"type": "boolean"},
                "untrusted_boundaries": {"type": "boolean"},
                "effects": {"type": "boolean"},
                "idempotency_key": {"type": "string"},
                "approval_token": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": True, "tier": "2|3", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "fetch",
        "method": "fetch",
        "description": "Send one HTTP request with a profile's cookies and proxy, without loading a page.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "method": {"type": "string"},
                "url": {"type": "string"},
                "headers": {"type": "object", "additionalProperties": {"type": "string"}},
                "body": {"type": "string"},
                "json": {},
                "effects": {"type": "boolean"},
                "idempotency_key": {"type": "string"},
                "approval_token": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile", "url"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": True, "tier": "1", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "screenshot",
        "method": "screenshot",
        "description": "Capture a PNG screenshot of a profile mounted on Tier 3 (or auto-escalate from Tier 2 when enabled).",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "out": {"type": "string"},
                "full_page": {"type": "boolean"},
                "auto_escalate": {"type": "boolean"},
                "require_visual": {"type": "boolean"},
                "effects": {"type": "boolean"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "3", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "auth_mint",
        "method": "auth.mint",
        "description": "Human-interactive Tier-3 auth session handoff: imports origin-scoped cookies, storage, and IndexedDB into the encrypted vault and demotes to Tier 2.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "url": {"type": "string"},
                "cdp": {"type": "string"},
                "bin": {"type": "string"},
                "user_data_dir": {"type": "string"},
                "headed": {"type": "boolean"},
                "origins": {"type": "array", "items": {"type": "string"}},
                "wait_url": {"type": "string"},
                "wait_selector": {"type": "string"},
                "wait_cookie": {"type": "string"},
                "timeout_ms": {"type": "integer", "minimum": 1, "maximum": 600000},
                "effects": {"type": "boolean"},
                "approval_token": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile", "url"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": True, "tier": "tier3", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "checkpoint_create",
        "method": "checkpoint.create",
        "description": "Capture a checkpoint (DOM, JS heap, timers, cookies, storage, @eN refs) of a resting profile, optionally durable in encrypted vault.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "label": {"type": "string"},
                "durable": {"type": "boolean"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": False, "tier": "2", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "checkpoint_list",
        "method": "checkpoint.list",
        "description": "List checkpoints and their memory usage (never exposes cookies or storage).",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {"profile": _PROFILE_PROP},
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "checkpoint_restore",
        "method": "checkpoint.restore",
        "description": "Atomically restore a profile's state from a live or durable checkpoint.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "checkpoint_id": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile", "checkpoint_id"],
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "2", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "checkpoint_delete",
        "method": "checkpoint.delete",
        "description": "Delete a stored checkpoint and free its memory/vault space immediately.",
        "takes_profile": False,
        "parameters": {
            "type": "object",
            "properties": {"checkpoint_id": {"type": "string"}},
            "required": ["checkpoint_id"],
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": True},
    },
    {
        "name": "checkpoint_fork",
        "method": "checkpoint.fork",
        "description": "Fork a checkpoint (or live profile state) into another profile or 1..32 isolated speculative branches with an egress firewall.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "checkpoint_id": {"type": "string"},
                "into": {"type": "string"},
                "count": {"type": "integer", "minimum": 1, "maximum": 32},
                "speculative": {"type": "boolean"},
                "net_policy": {"type": "string", "enum": ["readonly", "offline", "live"]},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": False, "tier": "2", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "checkpoint_promote",
        "method": "checkpoint.promote",
        "description": "Atomically promote a winning speculative branch's state into its parent profile and discard the branch.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "into": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": False, "tier": "vault", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "checkpoint_discard",
        "method": "checkpoint.discard",
        "description": "Discard a speculative branch and immediately free 100% of its RAM without touching SQLite.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "lease_token": _LEASE_TOKEN_PROP,
            },
            "required": ["profile"],
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "2", "profile_isolated": True, "destructive": True},
    },
    {
        "name": "policy_set",
        "method": "policy.set",
        "description": "Configure a declarative global or per-profile session security policy.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "policy": {"type": "object"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "policy_get",
        "method": "policy.get",
        "description": "Inspect the active global or per-profile session security policy.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "lease_token": _LEASE_TOKEN_PROP,
            },
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "policy_clear",
        "method": "policy.clear",
        "description": "Clear the global, per-profile, or all session security policies.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "all": {"type": "boolean"},
                "lease_token": _LEASE_TOKEN_PROP,
            },
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": True},
    },
    {
        "name": "lease_acquire",
        "method": "lease.acquire",
        "description": "Atomically acquire an exclusive fencing lease on a profile or from a named pool.",
        "takes_profile": False,
        "parameters": {
            "type": "object",
            "properties": {
                "pool": {"type": "string"},
                "profile": _PROFILE_PROP,
                "owner": {"type": "string"},
                "ttl_ms": {"type": "integer", "minimum": 1000, "maximum": 3600000},
                "auto_create": {"type": "boolean"},
            },
        },
        "safety": {"read_only": False, "idempotent": False, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "lease_renew",
        "method": "lease.renew",
        "description": "Extend an active profile lease TTL using its fencing token.",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "token": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
                "ttl_ms": {"type": "integer", "minimum": 1000, "maximum": 3600000},
            },
            "required": ["profile"],
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "lease_release",
        "method": "lease.release",
        "description": "Release an active profile lease (optionally evicting the tab from RAM).",
        "takes_profile": True,
        "parameters": {
            "type": "object",
            "properties": {
                "profile": _PROFILE_PROP,
                "token": {"type": "string"},
                "lease_token": _LEASE_TOKEN_PROP,
                "evict": {"type": "boolean"},
            },
            "required": ["profile"],
        },
        "safety": {"read_only": False, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": True, "destructive": False},
    },
    {
        "name": "lease_list",
        "method": "lease.list",
        "description": "List active profile leases without exposing lease tokens.",
        "takes_profile": False,
        "parameters": {
            "type": "object",
            "properties": {"pool": {"type": "string"}},
        },
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": False, "destructive": False},
    },
    {
        "name": "stats",
        "method": "stats",
        "description": "Memory, live workers, profile count, checkpoints, and swap latency.",
        "takes_profile": False,
        "parameters": {"type": "object", "properties": {}},
        "safety": {"read_only": True, "idempotent": True, "network_access": False, "tier": "daemon", "profile_isolated": False, "destructive": False},
    },
)

TOOL_PROFILES: dict[str, tuple[str, ...]] = {
    "core": ("open", "act", "snapshot", "wait", "fetch"),
    "standard": (
        "open",
        "act",
        "snapshot",
        "wait",
        "fetch",
        "profile_create",
        "profile_get",
        "preview",
        "checkpoint_create",
        "checkpoint_restore",
        "stats",
    ),
    "full": tuple(t["name"] for t in TOOL_CATALOG),
}

_TOOL_BY_NAME: dict[str, dict[str, Any]] = {t["name"]: t for t in TOOL_CATALOG}


def _clone_schema(schema: dict[str, Any], default_profile: str | None) -> dict[str, Any]:
    out = copy.deepcopy(schema)
    if default_profile and "properties" in out and "profile" in out["properties"]:
        desc = out["properties"]["profile"].get("description", "")
        out["properties"]["profile"]["description"] = f'{desc} (defaults to "{default_profile}")'.strip()
        req = out.get("required")
        if isinstance(req, list) and "profile" in req:
            new_req = [k for k in req if k != "profile"]
            if new_req:
                out["required"] = new_req
            else:
                out.pop("required", None)
    return out


def _select_tools(profile: str = "full", default_profile: str | None = None) -> list[dict[str, Any]]:
    names = TOOL_PROFILES.get(profile)
    if names is None:
        raise ValueError(f'Unknown tool profile {profile!r}; expected "core", "standard", or "full"')
    selected: list[dict[str, Any]] = []
    for name in names:
        spec = _TOOL_BY_NAME[name]
        selected.append(
            {
                "name": spec["name"],
                "method": spec["method"],
                "description": spec["description"],
                "parameters": _clone_schema(
                    spec["parameters"],
                    default_profile if spec["takes_profile"] else None,
                ),
            }
        )
    return selected


def as_openai_tools(
    profile: str = "full",
    default_profile: str | None = None,
) -> list[dict[str, Any]]:
    """Return OpenAI Chat Completions / Responses API tool definitions."""
    return [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["parameters"],
            },
        }
        for t in _select_tools(profile=profile, default_profile=default_profile)
    ]


def as_anthropic_tools(
    profile: str = "full",
    default_profile: str | None = None,
) -> list[dict[str, Any]]:
    """Return Anthropic Messages API tool definitions."""
    return [
        {
            "name": t["name"],
            "description": t["description"],
            "input_schema": t["parameters"],
        }
        for t in _select_tools(profile=profile, default_profile=default_profile)
    ]


def prepare_tool_call(
    name: str,
    args: dict[str, Any] | str | None = None,
    *,
    default_profile: str | None = None,
    lease_token: str | None = None,
) -> tuple[str, dict[str, Any]]:
    """Resolve a canonical tool name and arguments into `(rpc_method, params)`."""
    spec = _TOOL_BY_NAME.get(name)
    if spec is None:
        raise ValueError(f"Unknown Marrow tool: {name!r}")

    parsed: Any
    if args is None:
        parsed = {}
    elif isinstance(args, str):
        stripped = args.strip()
        parsed = json.loads(stripped) if stripped else {}
    else:
        parsed = args

    if not isinstance(parsed, dict):
        raise TypeError(f"Tool {name!r} arguments must be a JSON object")

    params = dict(parsed)
    if spec["takes_profile"] and "profile" not in params and default_profile is not None:
        params["profile"] = str(default_profile)
    if spec["takes_profile"] and lease_token and "lease_token" not in params:
        params["lease_token"] = lease_token
    if name in ("lease_renew", "lease_release"):
        if "lease_token" in params and "token" not in params:
            params["token"] = params["lease_token"]
        elif "token" in params and "lease_token" not in params:
            params["lease_token"] = params["token"]
    return spec["method"], params

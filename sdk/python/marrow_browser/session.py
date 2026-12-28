"""Sync and async profile sessions, checkpoint handles, and leased sessions."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .async_client import AsyncMarrow
    from .client import Marrow


def _put(params: dict[str, Any], key: str, value: Any) -> None:
    if value is not None:
        params[key] = value


def _resolve_timeout(timeout_ms: int | None, rpc_timeout_ms: int | None, grace_ms: int = 5000) -> int | None:
    if rpc_timeout_ms is not None:
        return rpc_timeout_ms
    if timeout_ms is not None and timeout_ms > 0:
        return timeout_ms + grace_ms
    return None


class Checkpoint:
    """Synchronous handle returned by `Session.checkpoint(...)`."""

    def __init__(self, session: Session, meta: dict[str, Any]) -> None:
        self._session = session
        self.checkpoint_id: str = str(meta.get("checkpoint_id", ""))
        self.profile: str = str(meta.get("profile", session.profile))
        self.label: str = str(meta.get("label", ""))
        self.url: str = str(meta.get("url", ""))
        self.bytes: int = int(meta.get("bytes", 0))
        self.created_ms: int = int(meta.get("created_ms", 0))
        self.durable: bool = bool(meta.get("durable", False))
        self.raw: dict[str, Any] = meta

    def restore(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "checkpoint_id": self.checkpoint_id}
        self._session._attach_lease(params, lease_token)
        return self._session.client.call("checkpoint.restore", params, timeout_ms=timeout_ms)

    def fork(
        self,
        *,
        count: int | None = None,
        into: str | None = None,
        speculative: bool | None = None,
        policy: str | None = None,
        net_policy: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        eff_policy = net_policy if net_policy is not None else policy
        eff_spec = speculative
        if eff_spec is None:
            if count is not None or not into:
                eff_spec = True
        params: dict[str, Any] = {"profile": self.profile, "checkpoint_id": self.checkpoint_id}
        _put(params, "into", into)
        _put(params, "count", count)
        _put(params, "speculative", eff_spec)
        _put(params, "net_policy", eff_policy)
        if eff_policy is not None and count is not None:
            params["policy"] = eff_policy
        self._session._attach_lease(params, lease_token)
        return self._session.client.call("checkpoint.fork", params, timeout_ms=timeout_ms)

    def delete(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"checkpoint_id": self.checkpoint_id}
        self._session._attach_lease(params, lease_token)
        return self._session.client.call("checkpoint.delete", params, timeout_ms=timeout_ms)


class AsyncCheckpoint:
    """Asynchronous handle returned by `await AsyncSession.checkpoint(...)`."""

    def __init__(self, session: AsyncSession, meta: dict[str, Any]) -> None:
        self._session = session
        self.checkpoint_id: str = str(meta.get("checkpoint_id", ""))
        self.profile: str = str(meta.get("profile", session.profile))
        self.label: str = str(meta.get("label", ""))
        self.url: str = str(meta.get("url", ""))
        self.bytes: int = int(meta.get("bytes", 0))
        self.created_ms: int = int(meta.get("created_ms", 0))
        self.durable: bool = bool(meta.get("durable", False))
        self.raw: dict[str, Any] = meta

    async def restore(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "checkpoint_id": self.checkpoint_id}
        self._session._attach_lease(params, lease_token)
        return await self._session.client.call("checkpoint.restore", params, timeout_ms=timeout_ms)

    async def fork(
        self,
        *,
        count: int | None = None,
        into: str | None = None,
        speculative: bool | None = None,
        policy: str | None = None,
        net_policy: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        eff_policy = net_policy if net_policy is not None else policy
        eff_spec = speculative
        if eff_spec is None:
            if count is not None or not into:
                eff_spec = True
        params: dict[str, Any] = {"profile": self.profile, "checkpoint_id": self.checkpoint_id}
        _put(params, "into", into)
        _put(params, "count", count)
        _put(params, "speculative", eff_spec)
        _put(params, "net_policy", eff_policy)
        if eff_policy is not None and count is not None:
            params["policy"] = eff_policy
        self._session._attach_lease(params, lease_token)
        return await self._session.client.call("checkpoint.fork", params, timeout_ms=timeout_ms)

    async def delete(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"checkpoint_id": self.checkpoint_id}
        self._session._attach_lease(params, lease_token)
        return await self._session.client.call("checkpoint.delete", params, timeout_ms=timeout_ms)


class Session:
    """Synchronous profile-scoped Marrow session."""

    def __init__(self, client: Marrow, profile: str | int, *, lease_token: str | None = None) -> None:
        if profile is None or str(profile) == "":
            raise ValueError("Session requires a non-empty profile id")
        self.client = client
        self.profile: str = str(profile)
        self._lease_token: str | None = lease_token

    @property
    def lease_token(self) -> str | None:
        return self._lease_token

    def _attach_lease(self, params: dict[str, Any], lease_token: str | None = None) -> dict[str, Any]:
        tok = lease_token if lease_token is not None else self._lease_token
        if tok:
            params["lease_token"] = tok
        return params

    def open(
        self,
        url: str,
        *,
        tier: str | None = None,
        auto_escalate: bool | None = None,
        require_visual: bool | None = None,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        diff: bool | None = None,
        format: str | None = None,
        main_only: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "url": url}
        _put(params, "tier", tier)
        _put(params, "auto_escalate", auto_escalate)
        _put(params, "require_visual", require_visual)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "format", format)
        _put(params, "main_only", main_only)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return self.client.call("open", params, timeout_ms=timeout_ms)

    def act(
        self,
        action: str,
        ref: str,
        value: str | None = None,
        *,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        diff: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        dry_run: bool | None = None,
        auto_escalate: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "action": action, "ref": ref}
        _put(params, "value", value)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        _put(params, "dry_run", dry_run)
        _put(params, "auto_escalate", auto_escalate)
        self._attach_lease(params, lease_token)
        return self.client.call("act", params, timeout_ms=timeout_ms)

    def click(self, target: str, **kwargs: Any) -> dict[str, Any]:
        return self.act("click", target, None, **kwargs)

    def type(self, target: str, value: str, **kwargs: Any) -> dict[str, Any]:
        return self.act("type", target, str(value), **kwargs)

    def select(self, target: str, value: str, **kwargs: Any) -> dict[str, Any]:
        return self.act("select", target, str(value), **kwargs)

    def submit(self, target: str, **kwargs: Any) -> dict[str, Any]:
        return self.act("submit", target, None, **kwargs)

    def eval(self, expr: str, **kwargs: Any) -> dict[str, Any]:
        return self.act("eval", expr, None, **kwargs)

    def preview(
        self,
        action: str,
        target: str,
        value: str | None = None,
        *,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "action": action, "ref": target}
        _put(params, "value", value)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        self._attach_lease(params, lease_token)
        return self.client.call("preview", params, timeout_ms=timeout_ms)

    def snapshot(
        self,
        *,
        interactive: bool | None = None,
        diff: bool | None = None,
        format: str | None = None,
        main_only: bool | None = None,
        scope: str | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "format", format)
        _put(params, "main_only", main_only)
        _put(params, "scope", scope)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        self._attach_lease(params, lease_token)
        return self.client.call("snapshot", params, timeout_ms=timeout_ms)

    def wait(
        self,
        *,
        selector: str | None = None,
        text: str | None = None,
        url: str | None = None,
        idle: bool | None = None,
        timeout_ms: int | None = None,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        diff: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        rpc_timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "selector", selector)
        _put(params, "text", text)
        _put(params, "url", url)
        _put(params, "idle", idle)
        _put(params, "timeout_ms", timeout_ms)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return self.client.call(
            "wait",
            params,
            timeout_ms=_resolve_timeout(timeout_ms, rpc_timeout_ms),
        )

    def fetch(
        self,
        method: str,
        url: str | None = None,
        *,
        headers: dict[str, str] | None = None,
        body: str | None = None,
        json: Any = None,
        body_text: bool | None = None,
        timeout_ms: int | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        rpc_timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        eff_method = "GET" if url is None else method
        eff_url = method if url is None else url
        params: dict[str, Any] = {"profile": self.profile, "method": eff_method, "url": eff_url}
        _put(params, "headers", headers)
        _put(params, "body", body)
        _put(params, "json", json)
        _put(params, "body_text", body_text)
        _put(params, "timeout_ms", timeout_ms)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return self.client.call(
            "fetch",
            params,
            timeout_ms=_resolve_timeout(timeout_ms, rpc_timeout_ms),
        )

    def screenshot(
        self,
        out_path: str | None = None,
        *,
        full_page: bool | None = None,
        auto_escalate: bool | None = None,
        require_visual: bool | None = None,
        effects: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "out", out_path)
        _put(params, "full_page", full_page)
        _put(params, "auto_escalate", auto_escalate)
        _put(params, "require_visual", require_visual)
        _put(params, "effects", effects)
        self._attach_lease(params, lease_token)
        return self.client.call("screenshot", params, timeout_ms=timeout_ms)

    def console(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return self.client.call("console", params, timeout_ms=timeout_ms)

    def html(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return self.client.call("html", params, timeout_ms=timeout_ms)

    def evict(
        self,
        *,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        self._attach_lease(params, lease_token)
        return self.client.call("evict", params, timeout_ms=timeout_ms)

    def profile_info(self, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.client.get_profile(self.profile, timeout_ms=timeout_ms)

    def export_profile(
        self,
        *,
        out: str | Any | None = None,
        passphrase: str | None = None,
        passphrase_env: str = "MARROW_BUNDLE_KEY",
        include_checkpoints: bool = False,
        no_proxy: bool = False,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        tok = lease_token if lease_token is not None else self._lease_token
        return self.client.export_profile(
            self.profile,
            out=out,
            passphrase=passphrase,
            passphrase_env=passphrase_env,
            include_checkpoints=include_checkpoints,
            no_proxy=no_proxy,
            lease_token=tok,
            timeout_ms=timeout_ms,
        )

    def policy_set(
        self,
        policy: dict[str, Any],
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "policy": policy}
        self._attach_lease(params, lease_token)
        return self.client.call("policy.set", params, timeout_ms=timeout_ms)

    def policy_get(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return self.client.call("policy.get", params, timeout_ms=timeout_ms)

    def policy_clear(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return self.client.call("policy.clear", params, timeout_ms=timeout_ms)

    def checkpoint(
        self,
        *,
        label: str | None = None,
        durable: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> Checkpoint:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "label", label)
        _put(params, "durable", durable)
        self._attach_lease(params, lease_token)
        meta = self.client.call("checkpoint.create", params, timeout_ms=timeout_ms)
        return Checkpoint(self, meta)

    def checkpoints(self, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.client.list_checkpoints(self.profile, timeout_ms=timeout_ms)

    def fork(
        self,
        *,
        checkpoint_id: str | None = None,
        count: int | None = None,
        into: str | None = None,
        speculative: bool | None = None,
        policy: str | None = None,
        net_policy: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        eff_policy = net_policy if net_policy is not None else policy
        eff_spec = speculative
        if eff_spec is None:
            if count is not None or not into:
                eff_spec = True
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "checkpoint_id", checkpoint_id)
        _put(params, "into", into)
        _put(params, "count", count)
        _put(params, "speculative", eff_spec)
        _put(params, "net_policy", eff_policy)
        if eff_policy is not None and count is not None:
            params["policy"] = eff_policy
        self._attach_lease(params, lease_token)
        return self.client.call("checkpoint.fork", params, timeout_ms=timeout_ms)

    def discard_all_branches(
        self,
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        tok = lease_token if lease_token is not None else self._lease_token
        return self.client.discard_all_branches(self.profile, lease_token=tok, timeout_ms=timeout_ms)

    def auth_mint(
        self,
        url: str,
        *,
        cdp: str | None = None,
        bin: str | None = None,
        user_data_dir: str | None = None,
        headed: bool | None = None,
        origins: list[str] | None = None,
        wait_url: str | None = None,
        wait_selector: str | None = None,
        wait_cookie: str | None = None,
        timeout_ms: int | None = None,
        effects: bool | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        rpc_timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "url": url}
        _put(params, "cdp", cdp)
        _put(params, "bin", bin)
        _put(params, "user_data_dir", user_data_dir)
        _put(params, "headed", headed)
        _put(params, "origins", origins)
        _put(params, "wait_url", wait_url)
        _put(params, "wait_selector", wait_selector)
        _put(params, "wait_cookie", wait_cookie)
        _put(params, "timeout_ms", timeout_ms)
        _put(params, "effects", effects)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return self.client.call(
            "auth.mint",
            params,
            timeout_ms=_resolve_timeout(timeout_ms, rpc_timeout_ms),
        )

    def __repr__(self) -> str:
        return f"Session(profile={self.profile!r}, leased={bool(self._lease_token)})"


class LeaseSession(Session):
    """Synchronous leased session with `.renew()`, `.release()`, and `with` support."""

    def __init__(self, client: Marrow, lease_info: dict[str, Any]) -> None:
        super().__init__(
            client,
            str(lease_info["profile"]),
            lease_token=str(lease_info.get("lease_token", "")),
        )
        self.pool: str = str(lease_info.get("pool", "default"))
        self.owner: str = str(lease_info.get("owner", ""))
        self.ttl_ms: int = int(lease_info.get("ttl_ms", 0))
        self.expires_in_ms: int = int(lease_info.get("expires_in_ms", 0))
        self.released: bool = False

    def renew(self, *, ttl_ms: int | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        res = self.client.renew_lease(self.profile, self._lease_token or "", ttl_ms=ttl_ms, timeout_ms=timeout_ms)
        if isinstance(res, dict):
            if isinstance(res.get("ttl_ms"), int):
                self.ttl_ms = res["ttl_ms"]
            if isinstance(res.get("expires_in_ms"), int):
                self.expires_in_ms = res["expires_in_ms"]
        return res

    def release(self, *, evict: bool = False, timeout_ms: int | None = None) -> dict[str, Any]:
        if self.released:
            return {"ok": True, "profile": self.profile, "already_released": True}
        res = self.client.release_lease(self.profile, self._lease_token or "", evict=evict, timeout_ms=timeout_ms)
        self.released = True
        return res

    def __enter__(self) -> LeaseSession:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if not self.released:
            self.release()

    def __repr__(self) -> str:
        return (
            f"LeaseSession(profile={self.profile!r}, pool={self.pool!r}, "
            f"owner={self.owner!r}, released={self.released!r})"
        )


class AsyncSession:
    """Asynchronous profile-scoped Marrow session."""

    def __init__(self, client: AsyncMarrow, profile: str | int, *, lease_token: str | None = None) -> None:
        if profile is None or str(profile) == "":
            raise ValueError("AsyncSession requires a non-empty profile id")
        self.client = client
        self.profile: str = str(profile)
        self._lease_token: str | None = lease_token

    @property
    def lease_token(self) -> str | None:
        return self._lease_token

    def _attach_lease(self, params: dict[str, Any], lease_token: str | None = None) -> dict[str, Any]:
        tok = lease_token if lease_token is not None else self._lease_token
        if tok:
            params["lease_token"] = tok
        return params

    async def open(
        self,
        url: str,
        *,
        tier: str | None = None,
        auto_escalate: bool | None = None,
        require_visual: bool | None = None,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        diff: bool | None = None,
        format: str | None = None,
        main_only: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "url": url}
        _put(params, "tier", tier)
        _put(params, "auto_escalate", auto_escalate)
        _put(params, "require_visual", require_visual)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "format", format)
        _put(params, "main_only", main_only)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return await self.client.call("open", params, timeout_ms=timeout_ms)

    async def act(
        self,
        action: str,
        ref: str,
        value: str | None = None,
        *,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        diff: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        dry_run: bool | None = None,
        auto_escalate: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "action": action, "ref": ref}
        _put(params, "value", value)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        _put(params, "dry_run", dry_run)
        _put(params, "auto_escalate", auto_escalate)
        self._attach_lease(params, lease_token)
        return await self.client.call("act", params, timeout_ms=timeout_ms)

    async def click(self, target: str, **kwargs: Any) -> dict[str, Any]:
        return await self.act("click", target, None, **kwargs)

    async def type(self, target: str, value: str, **kwargs: Any) -> dict[str, Any]:
        return await self.act("type", target, str(value), **kwargs)

    async def select(self, target: str, value: str, **kwargs: Any) -> dict[str, Any]:
        return await self.act("select", target, str(value), **kwargs)

    async def submit(self, target: str, **kwargs: Any) -> dict[str, Any]:
        return await self.act("submit", target, None, **kwargs)

    async def eval(self, expr: str, **kwargs: Any) -> dict[str, Any]:
        return await self.act("eval", expr, None, **kwargs)

    async def preview(
        self,
        action: str,
        target: str,
        value: str | None = None,
        *,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "action": action, "ref": target}
        _put(params, "value", value)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        self._attach_lease(params, lease_token)
        return await self.client.call("preview", params, timeout_ms=timeout_ms)

    async def snapshot(
        self,
        *,
        interactive: bool | None = None,
        diff: bool | None = None,
        format: str | None = None,
        main_only: bool | None = None,
        scope: str | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "format", format)
        _put(params, "main_only", main_only)
        _put(params, "scope", scope)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        self._attach_lease(params, lease_token)
        return await self.client.call("snapshot", params, timeout_ms=timeout_ms)

    async def wait(
        self,
        *,
        selector: str | None = None,
        text: str | None = None,
        url: str | None = None,
        idle: bool | None = None,
        timeout_ms: int | None = None,
        snapshot: bool | None = None,
        interactive: bool | None = None,
        diff: bool | None = None,
        sanitize: bool | None = None,
        untrusted_boundaries: bool | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        rpc_timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "selector", selector)
        _put(params, "text", text)
        _put(params, "url", url)
        _put(params, "idle", idle)
        _put(params, "timeout_ms", timeout_ms)
        _put(params, "snapshot", snapshot)
        _put(params, "interactive", interactive)
        _put(params, "diff", diff)
        _put(params, "sanitize", sanitize)
        _put(params, "untrusted_boundaries", untrusted_boundaries)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return await self.client.call(
            "wait",
            params,
            timeout_ms=_resolve_timeout(timeout_ms, rpc_timeout_ms),
        )

    async def fetch(
        self,
        method: str,
        url: str | None = None,
        *,
        headers: dict[str, str] | None = None,
        body: str | None = None,
        json: Any = None,
        body_text: bool | None = None,
        timeout_ms: int | None = None,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        rpc_timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        eff_method = "GET" if url is None else method
        eff_url = method if url is None else url
        params: dict[str, Any] = {"profile": self.profile, "method": eff_method, "url": eff_url}
        _put(params, "headers", headers)
        _put(params, "body", body)
        _put(params, "json", json)
        _put(params, "body_text", body_text)
        _put(params, "timeout_ms", timeout_ms)
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return await self.client.call(
            "fetch",
            params,
            timeout_ms=_resolve_timeout(timeout_ms, rpc_timeout_ms),
        )

    async def screenshot(
        self,
        out_path: str | None = None,
        *,
        full_page: bool | None = None,
        auto_escalate: bool | None = None,
        require_visual: bool | None = None,
        effects: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "out", out_path)
        _put(params, "full_page", full_page)
        _put(params, "auto_escalate", auto_escalate)
        _put(params, "require_visual", require_visual)
        _put(params, "effects", effects)
        self._attach_lease(params, lease_token)
        return await self.client.call("screenshot", params, timeout_ms=timeout_ms)

    async def console(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return await self.client.call("console", params, timeout_ms=timeout_ms)

    async def html(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return await self.client.call("html", params, timeout_ms=timeout_ms)

    async def evict(
        self,
        *,
        effects: bool | None = None,
        idempotency_key: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "effects", effects)
        _put(params, "idempotency_key", idempotency_key)
        self._attach_lease(params, lease_token)
        return await self.client.call("evict", params, timeout_ms=timeout_ms)

    async def profile_info(self, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return await self.client.get_profile(self.profile, timeout_ms=timeout_ms)

    async def export_profile(
        self,
        *,
        out: str | Any | None = None,
        passphrase: str | None = None,
        passphrase_env: str = "MARROW_BUNDLE_KEY",
        include_checkpoints: bool = False,
        no_proxy: bool = False,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        tok = lease_token if lease_token is not None else self._lease_token
        return await self.client.export_profile(
            self.profile,
            out=out,
            passphrase=passphrase,
            passphrase_env=passphrase_env,
            include_checkpoints=include_checkpoints,
            no_proxy=no_proxy,
            lease_token=tok,
            timeout_ms=timeout_ms,
        )

    async def policy_set(
        self,
        policy: dict[str, Any],
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "policy": policy}
        self._attach_lease(params, lease_token)
        return await self.client.call("policy.set", params, timeout_ms=timeout_ms)

    async def policy_get(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return await self.client.call("policy.get", params, timeout_ms=timeout_ms)

    async def policy_clear(self, *, lease_token: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile}
        self._attach_lease(params, lease_token)
        return await self.client.call("policy.clear", params, timeout_ms=timeout_ms)

    async def checkpoint(
        self,
        *,
        label: str | None = None,
        durable: bool | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> AsyncCheckpoint:
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "label", label)
        _put(params, "durable", durable)
        self._attach_lease(params, lease_token)
        meta = await self.client.call("checkpoint.create", params, timeout_ms=timeout_ms)
        return AsyncCheckpoint(self, meta)

    async def checkpoints(self, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return await self.client.list_checkpoints(self.profile, timeout_ms=timeout_ms)

    async def fork(
        self,
        *,
        checkpoint_id: str | None = None,
        count: int | None = None,
        into: str | None = None,
        speculative: bool | None = None,
        policy: str | None = None,
        net_policy: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        eff_policy = net_policy if net_policy is not None else policy
        eff_spec = speculative
        if eff_spec is None:
            if count is not None or not into:
                eff_spec = True
        params: dict[str, Any] = {"profile": self.profile}
        _put(params, "checkpoint_id", checkpoint_id)
        _put(params, "into", into)
        _put(params, "count", count)
        _put(params, "speculative", eff_spec)
        _put(params, "net_policy", eff_policy)
        if eff_policy is not None and count is not None:
            params["policy"] = eff_policy
        self._attach_lease(params, lease_token)
        return await self.client.call("checkpoint.fork", params, timeout_ms=timeout_ms)

    async def discard_all_branches(
        self,
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        tok = lease_token if lease_token is not None else self._lease_token
        return await self.client.discard_all_branches(self.profile, lease_token=tok, timeout_ms=timeout_ms)

    async def auth_mint(
        self,
        url: str,
        *,
        cdp: str | None = None,
        bin: str | None = None,
        user_data_dir: str | None = None,
        headed: bool | None = None,
        origins: list[str] | None = None,
        wait_url: str | None = None,
        wait_selector: str | None = None,
        wait_cookie: str | None = None,
        timeout_ms: int | None = None,
        effects: bool | None = None,
        approval_token: str | None = None,
        lease_token: str | None = None,
        rpc_timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": self.profile, "url": url}
        _put(params, "cdp", cdp)
        _put(params, "bin", bin)
        _put(params, "user_data_dir", user_data_dir)
        _put(params, "headed", headed)
        _put(params, "origins", origins)
        _put(params, "wait_url", wait_url)
        _put(params, "wait_selector", wait_selector)
        _put(params, "wait_cookie", wait_cookie)
        _put(params, "timeout_ms", timeout_ms)
        _put(params, "effects", effects)
        _put(params, "approval_token", approval_token)
        self._attach_lease(params, lease_token)
        return await self.client.call(
            "auth.mint",
            params,
            timeout_ms=_resolve_timeout(timeout_ms, rpc_timeout_ms),
        )

    def __repr__(self) -> str:
        return f"AsyncSession(profile={self.profile!r}, leased={bool(self._lease_token)})"


class AsyncLeaseSession(AsyncSession):
    """Asynchronous leased session with `.renew()`, `.release()`, and `async with` support."""

    def __init__(self, client: AsyncMarrow, lease_info: dict[str, Any]) -> None:
        super().__init__(
            client,
            str(lease_info["profile"]),
            lease_token=str(lease_info.get("lease_token", "")),
        )
        self.pool: str = str(lease_info.get("pool", "default"))
        self.owner: str = str(lease_info.get("owner", ""))
        self.ttl_ms: int = int(lease_info.get("ttl_ms", 0))
        self.expires_in_ms: int = int(lease_info.get("expires_in_ms", 0))
        self.released: bool = False

    async def renew(self, *, ttl_ms: int | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        res = await self.client.renew_lease(
            self.profile,
            self._lease_token or "",
            ttl_ms=ttl_ms,
            timeout_ms=timeout_ms,
        )
        if isinstance(res, dict):
            if isinstance(res.get("ttl_ms"), int):
                self.ttl_ms = res["ttl_ms"]
            if isinstance(res.get("expires_in_ms"), int):
                self.expires_in_ms = res["expires_in_ms"]
        return res

    async def release(self, *, evict: bool = False, timeout_ms: int | None = None) -> dict[str, Any]:
        if self.released:
            return {"ok": True, "profile": self.profile, "already_released": True}
        res = await self.client.release_lease(
            self.profile,
            self._lease_token or "",
            evict=evict,
            timeout_ms=timeout_ms,
        )
        self.released = True
        return res

    async def __aenter__(self) -> AsyncLeaseSession:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if not self.released:
            await self.release()

    def __repr__(self) -> str:
        return (
            f"AsyncLeaseSession(profile={self.profile!r}, pool={self.pool!r}, "
            f"owner={self.owner!r}, released={self.released!r})"
        )

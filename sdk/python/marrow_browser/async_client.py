"""Asynchronous zero-dependency multiplexed Unix-socket client for Marrow (`asyncio`)."""

from __future__ import annotations

import asyncio
import atexit
import base64
from collections.abc import AsyncIterable, AsyncIterator, Iterable, Mapping
import json
import os
import secrets
import shutil
import socket
import ssl
import tempfile
import time
from typing import Any, Callable

from .client import (
    DEFAULT_SOCKET,
    _build_daemon_args,
    _build_ssl_context,
    _has_spawn_config,
    _parse_doctor_output,
    _parse_remote_address,
    _read_file_nofollow,
    _resolve_remote_config,
    _write_file_private_nofollow,
    resolve_cli_binary,
    resolve_daemon_binary,
    resolve_socket_path,
)
from .errors import ErrorCode, MarrowError
from .session import AsyncLeaseSession, AsyncSession
from .tools import as_anthropic_tools, as_openai_tools, prepare_tool_call


async def _probe_unix_socket_async(socket_path: str) -> bool:
    try:
        _, writer = await asyncio.wait_for(asyncio.open_unix_connection(socket_path), timeout=0.5)
        writer.close()
        try:
            await writer.wait_closed()
        except OSError:
            pass
        return True
    except (OSError, asyncio.TimeoutError):
        return False


class AsyncMarrow:
    """Asynchronous zero-dependency Marrow client (`asyncio`) with lazy startup and
    true concurrent multiplexing over a single persistent Unix socket.

    Constructing `AsyncMarrow(...)` touches ZERO files, sockets, event loops, or processes.
    """

    def __init__(
        self,
        socket: str | None = None,
        *,
        remote: str | None = None,
        tls_ca: str | os.PathLike[str] | None = None,
        tls_client_cert: str | os.PathLike[str] | None = None,
        tls_client_key: str | os.PathLike[str] | None = None,
        tls_servername: str | None = None,
        auth_token: str | None = None,
        auth_token_file: str | os.PathLike[str] | None = None,
        spawn: bool | str | None = None,
        managed: bool = False,
        vault: str | None = None,
        master_key: str | None = None,
        marrowd_bin: str | None = None,
        marrow_bin: str | None = None,
        log_path: str | None = None,
        keep_temp_dir: bool = False,
        startup_timeout_ms: int = 15000,
        env: Mapping[str, str] | None = None,
        max_workers: int | None = None,
        threads: int | None = None,
        max_rss_mb: int | None = None,
        js_heap_mb: int | None = None,
        settle_ms: int | None = None,
        cdp_port: int | None = None,
        metrics_port: int | None = None,
        max_checkpoints: int | None = None,
        max_checkpoint_mb: int | None = None,
        max_speculative: int | None = None,
        tier3_bin: str | None = None,
        tier3_cdp: str | None = None,
        no_wasm: bool = False,
        auto_escalate: bool = False,
        auto_demote: bool | None = None,
        policy: str | None = None,
        sanitize_default: bool = False,
        extra_args: list[str] | None = None,
    ) -> None:
        self._opts: dict[str, Any] = {
            "socket": socket,
            "remote": remote,
            "tls_ca": tls_ca,
            "tls_client_cert": tls_client_cert,
            "tls_client_key": tls_client_key,
            "tls_servername": tls_servername,
            "auth_token": auth_token,
            "auth_token_file": auth_token_file,
            "spawn": spawn,
            "managed": managed,
            "vault": vault,
            "master_key": master_key,
            "marrowd_bin": marrowd_bin,
            "marrow_bin": marrow_bin,
            "log_path": log_path,
            "keep_temp_dir": keep_temp_dir,
            "startup_timeout_ms": startup_timeout_ms,
            "env": dict(env) if env is not None else None,
            "max_workers": max_workers,
            "threads": threads,
            "max_rss_mb": max_rss_mb,
            "js_heap_mb": js_heap_mb,
            "settle_ms": settle_ms,
            "cdp_port": cdp_port,
            "metrics_port": metrics_port,
            "max_checkpoints": max_checkpoints,
            "max_checkpoint_mb": max_checkpoint_mb,
            "max_speculative": max_speculative,
            "tier3_bin": tier3_bin,
            "tier3_cdp": tier3_cdp,
            "no_wasm": no_wasm,
            "auto_escalate": auto_escalate,
            "auto_demote": auto_demote,
            "policy": policy,
            "sanitize_default": sanitize_default,
            "extra_args": list(extra_args) if extra_args else None,
        }
        self._connect_lock: asyncio.Lock | None = None
        self._write_lock: asyncio.Lock | None = None
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._reader_task: asyncio.Task[None] | None = None
        self._pending: dict[int, tuple[str, asyncio.Future[Any]]] = {}
        self._next_id: int = 1
        self._closed: bool = False
        self._socket_path: str | None = None
        self._socket_connect_count: int = 0

        self._proc: asyncio.subprocess.Process | None = None
        self._owned_dir: str | None = None
        self._atexit_cb: Callable[[], None] | None = None

    @property
    def connected(self) -> bool:
        return self._writer is not None and not self._writer.is_closing()

    @property
    def managed(self) -> bool:
        return self._proc is not None

    @property
    def socket_path(self) -> str:
        rc = _resolve_remote_config(self._opts)
        if rc is not None:
            return f"tls://{rc['remote']}"
        return self._socket_path or resolve_socket_path(self._opts["socket"], self._opts["env"])

    @property
    def is_remote(self) -> bool:
        return _resolve_remote_config(self._opts) is not None

    @property
    def socket_connect_count(self) -> int:
        return self._socket_connect_count

    @property
    def managed_pid(self) -> int | None:
        return self._proc.pid if self._proc is not None else None

    @property
    def managed_dir(self) -> str | None:
        return self._owned_dir

    async def __aenter__(self) -> AsyncMarrow:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        await self.close()

    def _locks(self) -> tuple[asyncio.Lock, asyncio.Lock]:
        if self._connect_lock is None:
            self._connect_lock = asyncio.Lock()
        if self._write_lock is None:
            self._write_lock = asyncio.Lock()
        return self._connect_lock, self._write_lock

    async def connect(self) -> None:
        if self._closed:
            raise MarrowError(-1, "AsyncMarrow client is closed")
        if self._writer is not None and not self._writer.is_closing():
            return
        connect_lock, _ = self._locks()
        async with connect_lock:
            if self._closed:
                raise MarrowError(-1, "AsyncMarrow client is closed")
            if self._writer is not None and not self._writer.is_closing():
                return
            await self._ensure_connected_locked()

    async def _ensure_connected_locked(self) -> None:
        o = self._opts
        env = o["env"] if o["env"] is not None else os.environ
        remote_cfg = _resolve_remote_config(o)
        if remote_cfg is not None:
            await self._dial_remote_locked(remote_cfg)
            return
        explicit_socket = o["socket"] or env.get("MARROW_SOCKET")

        if self._proc is not None and self._proc.returncode is None and self._socket_path:
            await self._dial_locked(self._socket_path)
            return

        force_spawn = (
            o["spawn"] is True
            or o["managed"] is True
            or (not explicit_socket and _has_spawn_config(o) and o["spawn"] is not False)
        )
        if force_spawn:
            await self._spawn_managed_locked(o["socket"])
            assert self._socket_path is not None
            await self._dial_locked(self._socket_path)
            return

        target_socket = explicit_socket or DEFAULT_SOCKET
        try:
            await self._dial_locked(target_socket)
            self._socket_path = target_socket
            return
        except OSError as exc:
            can_auto = o["spawn"] is not False and (not explicit_socket or o["spawn"] == "if-missing")
            if not can_auto:
                raise MarrowError(
                    -1,
                    f"Cannot reach marrowd at {target_socket}: {exc}",
                    {"socket": target_socket},
                ) from exc
            await self._spawn_managed_locked(explicit_socket)
            assert self._socket_path is not None
            await self._dial_locked(self._socket_path)

    async def _spawn_managed_locked(self, explicit_socket: str | None = None) -> None:
        o = self._opts
        base_env = dict(o["env"] if o["env"] is not None else os.environ)
        bin_path = resolve_daemon_binary(o["marrowd_bin"], base_env)

        owned_dir: str | None = None
        if not explicit_socket or not o["vault"]:
            owned_dir = tempfile.mkdtemp(prefix="marrow-sdk-")
            os.chmod(owned_dir, 0o700)

        sock_path = explicit_socket or os.path.join(owned_dir or tempfile.gettempdir(), "marrowd.sock")
        vault_path = o["vault"] or os.path.join(owned_dir or tempfile.gettempdir(), "vault.db")
        log_path = o["log_path"] or (os.path.join(owned_dir, "marrowd.log") if owned_dir else None)
        master_key = o["master_key"] or base_env.get("MARROW_MASTER_KEY") or secrets.token_hex(24)

        args = _build_daemon_args(sock_path, vault_path, o)
        child_env = dict(base_env)
        child_env["MARROW_MASTER_KEY"] = master_key

        log_fd: int | None = None
        try:
            if log_path:
                log_fd = os.open(log_path, os.O_CREAT | os.O_WRONLY | os.O_APPEND, 0o600)
                proc = await asyncio.create_subprocess_exec(
                    bin_path,
                    *args,
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=log_fd,
                    stderr=log_fd,
                    env=child_env,
                )
            else:
                proc = await asyncio.create_subprocess_exec(
                    bin_path,
                    *args,
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                    env=child_env,
                )
        except OSError as exc:
            if log_fd is not None:
                os.close(log_fd)
            if owned_dir:
                shutil.rmtree(owned_dir, ignore_errors=True)
            raise MarrowError(-1, f"Failed to spawn marrowd ({bin_path}): {exc}") from exc
        finally:
            if log_fd is not None:
                try:
                    os.close(log_fd)
                except OSError:
                    pass

        self._proc = proc
        self._owned_dir = owned_dir
        self._socket_path = sock_path

        def _cleanup_on_exit() -> None:
            if self._proc is not None and self._proc.returncode is None:
                try:
                    self._proc.terminate()
                except ProcessLookupError:
                    pass

        self._atexit_cb = _cleanup_on_exit
        atexit.register(_cleanup_on_exit)

        deadline = time.monotonic() + (o["startup_timeout_ms"] / 1000.0)
        while time.monotonic() < deadline:
            if proc.returncode is not None:
                rc = proc.returncode
                await self._teardown_managed(grace_s=0.5)
                raise MarrowError(-1, f"marrowd exited early during startup (code={rc})")
            if os.path.exists(sock_path) and await _probe_unix_socket_async(sock_path):
                return
            await asyncio.sleep(0.015)

        await self._teardown_managed(grace_s=1.0)
        raise MarrowError(-1, f"Timed out waiting for marrowd socket at {sock_path}")

    async def _dial_remote_locked(self, cfg: dict[str, Any]) -> None:
        host, port = _parse_remote_address(cfg["remote"])
        try:
            ctx = _build_ssl_context(cfg["tls_ca"], cfg["tls_client_cert"], cfg["tls_client_key"])
        except (OSError, ssl.SSLError) as exc:
            raise MarrowError(
                ErrorCode.NETWORK_ERROR,
                f"TLS configuration error for {cfg['remote']}: {exc}",
                {"remote": cfg["remote"]},
            ) from exc
        server_hostname = cfg["tls_servername"] or host
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(host, port, ssl=ctx, server_hostname=server_hostname),
                timeout=10.0,
            )
            raw_sock = writer.get_extra_info("socket")
            if raw_sock is not None:
                try:
                    raw_sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                except OSError:
                    pass
        except (OSError, ssl.SSLError, asyncio.TimeoutError) as exc:
            raise MarrowError(
                ErrorCode.NETWORK_ERROR,
                f"TLS connection to {cfg['remote']} failed: {exc}",
                {"remote": cfg["remote"]},
            ) from exc

        if cfg["auth_token"]:
            auth_id = self._next_id
            self._next_id += 1
            auth_wire = (
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": auth_id,
                        "method": "auth.bearer",
                        "params": {"token": cfg["auth_token"]},
                    },
                    separators=(",", ":"),
                )
                + "\n"
            ).encode("utf-8")
            try:
                writer.write(auth_wire)
                await writer.drain()
                raw_line = await asyncio.wait_for(reader.readline(), timeout=10.0)
                if not raw_line:
                    raise MarrowError(ErrorCode.UNAUTHORIZED, "marrowd closed connection during auth.bearer")
                msg = json.loads(raw_line.decode("utf-8"))
                if isinstance(msg, dict) and msg.get("error"):
                    e = msg["error"]
                    raise MarrowError(
                        int(e.get("code", ErrorCode.UNAUTHORIZED)),
                        str(e.get("message", "unauthorized")),
                        e.get("data"),
                        "auth.bearer",
                    )
            except MarrowError:
                writer.close()
                try:
                    await writer.wait_closed()
                except OSError:
                    pass
                raise
            except (OSError, ssl.SSLError, asyncio.TimeoutError, UnicodeDecodeError, json.JSONDecodeError) as exc:
                writer.close()
                try:
                    await writer.wait_closed()
                except OSError:
                    pass
                raise MarrowError(ErrorCode.NETWORK_ERROR, f"TLS auth handshake failed: {exc}") from exc

        self._reader = reader
        self._writer = writer
        self._socket_connect_count += 1
        self._reader_task = asyncio.create_task(self._reader_loop(reader, writer))

    async def _dial_locked(self, socket_path: str) -> None:
        reader, writer = await asyncio.open_unix_connection(socket_path)
        self._reader = reader
        self._writer = writer
        self._socket_connect_count += 1
        self._reader_task = asyncio.create_task(self._reader_loop(reader, writer))

    async def _reader_loop(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        buf = bytearray()
        try:
            while True:
                chunk = await reader.read(65536)
                if not chunk:
                    break
                buf.extend(chunk)
                while True:
                    nl = buf.find(0x0A)
                    if nl < 0:
                        break
                    raw_line = bytes(buf[:nl])
                    del buf[: nl + 1]
                    if not raw_line:
                        continue
                    self._dispatch_line(raw_line)
        except (OSError, asyncio.CancelledError):
            pass
        finally:
            if self._writer is writer:
                self._reader = None
                self._writer = None
            self._fail_all_pending(MarrowError(-1, "Marrow daemon socket closed"))

    def _dispatch_line(self, raw_line: bytes) -> None:
        try:
            msg = json.loads(raw_line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return
        if not isinstance(msg, dict) or "id" not in msg:
            return
        req_id = msg["id"]
        entry = self._pending.pop(req_id, None)
        if entry is None:
            return
        method, fut = entry
        if fut.done():
            return
        if "error" in msg and msg["error"] is not None:
            e = msg["error"]
            fut.set_exception(
                MarrowError(
                    int(e.get("code", -1)),
                    str(e.get("message", "Marrow RPC error")),
                    e.get("data"),
                    method,
                )
            )
        else:
            fut.set_result(msg.get("result"))

    def _fail_all_pending(self, err: MarrowError) -> None:
        pending = list(self._pending.values())
        self._pending.clear()
        for _, fut in pending:
            if not fut.done():
                fut.set_exception(err)

    def _send_cancel_nowait(self, target_id: int) -> None:
        writer = self._writer
        if writer is None or writer.is_closing():
            return
        cancel_id = self._next_id
        self._next_id += 1
        payload = (
            json.dumps(
                {"jsonrpc": "2.0", "id": cancel_id, "method": "cancel", "params": {"id": target_id}},
                separators=(",", ":"),
            )
            + "\n"
        ).encode("utf-8")
        try:
            writer.write(payload)
        except OSError:
            pass

    async def call(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        timeout_ms: int | None = None,
    ) -> Any:
        """Send one multiplexed JSON-RPC call over the persistent Unix socket.

        Task cancellation (`asyncio.CancelledError`) and `timeout_ms` propagate real
        `cancel` RPC frames to `marrowd`.
        """
        await self.connect()
        writer = self._writer
        if writer is None or writer.is_closing():
            raise MarrowError(-1, "Marrow socket is not connected", None, method)

        loop = asyncio.get_running_loop()
        req_id = self._next_id
        self._next_id += 1
        fut: asyncio.Future[Any] = loop.create_future()
        self._pending[req_id] = (method, fut)

        wire = (
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "method": method,
                    "params": params if params is not None else {},
                },
                separators=(",", ":"),
            )
            + "\n"
        ).encode("utf-8")

        _, write_lock = self._locks()
        try:
            async with write_lock:
                writer.write(wire)
                await writer.drain()
        except OSError as exc:
            self._pending.pop(req_id, None)
            raise MarrowError(-1, f"Failed writing to marrowd socket: {exc}", None, method) from exc
        except asyncio.CancelledError:
            self._pending.pop(req_id, None)
            self._send_cancel_nowait(req_id)
            raise

        timeout_s = (timeout_ms / 1000.0) if (timeout_ms is not None and timeout_ms > 0) else None
        try:
            if timeout_s is not None:
                return await asyncio.wait_for(asyncio.shield(fut), timeout=timeout_s)
            return await fut
        except asyncio.TimeoutError:
            self._send_cancel_nowait(req_id)
            try:
                return await asyncio.wait_for(fut, timeout=0.4)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                self._pending.pop(req_id, None)
                raise MarrowError(
                    ErrorCode.CANCELLED,
                    f"request timed out after {timeout_ms}ms",
                    {"cancelled": True, "timeout_ms": timeout_ms},
                    method,
                ) from None
        except asyncio.CancelledError:
            self._pending.pop(req_id, None)
            self._send_cancel_nowait(req_id)
            raise

    # ---- Profiles & Daemon Operations ----

    async def create_profiles(
        self,
        count: int = 1,
        *,
        proxies: list[str] | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"count": count}
        if proxies:
            params["proxies"] = list(proxies)
        return await self.call("profile.create", params, timeout_ms=timeout_ms)

    async def get_profile(self, profile: str | int, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return await self.call("profile.get", {"profile": str(profile)}, timeout_ms=timeout_ms)

    async def export_profile(
        self,
        profile: str | int,
        *,
        out: str | os.PathLike[str] | None = None,
        passphrase: str | None = None,
        passphrase_env: str = "MARROW_BUNDLE_KEY",
        include_checkpoints: bool = False,
        no_proxy: bool = False,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        env = self._opts["env"] if self._opts["env"] is not None else os.environ
        direct_pass = passphrase if passphrase is not None else env.get(passphrase_env)
        params: dict[str, Any] = {"profile": str(profile)}
        is_rem = self.is_remote
        if not is_rem and out is not None:
            params["out"] = os.path.abspath(os.fspath(out))
        if direct_pass:
            params["passphrase"] = direct_pass
        else:
            params["passphrase_env"] = passphrase_env
        if include_checkpoints:
            params["include_checkpoints"] = True
        if no_proxy:
            params["no_proxy"] = True
        if lease_token:
            params["lease_token"] = lease_token
        res = await self.call("profile.export", params, timeout_ms=timeout_ms)
        if is_rem and out is not None and isinstance(res, dict) and isinstance(res.get("bundle_b64"), str):
            dest = os.path.abspath(os.fspath(out))
            raw = base64.b64decode(res["bundle_b64"])
            _write_file_private_nofollow(dest, raw)
            clean = dict(res)
            clean.pop("bundle_b64", None)
            clean["path"] = dest
            clean["bytes"] = len(raw)
            return clean
        return res

    async def import_profile(
        self,
        path: str | os.PathLike[str] | None = None,
        *,
        bundle_b64: str | None = None,
        as_profile: str | int | None = None,
        passphrase: str | None = None,
        passphrase_env: str = "MARROW_BUNDLE_KEY",
        overwrite: bool = False,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        env = self._opts["env"] if self._opts["env"] is not None else os.environ
        direct_pass = passphrase if passphrase is not None else env.get(passphrase_env)
        params: dict[str, Any] = {}
        if bundle_b64 is not None:
            params["bundle_b64"] = bundle_b64
        elif path is not None:
            abs_p = os.path.abspath(os.fspath(path))
            if self.is_remote:
                params["bundle_b64"] = base64.b64encode(_read_file_nofollow(abs_p)).decode("ascii")
            else:
                params["path"] = abs_p
        if as_profile is not None:
            params["as"] = str(as_profile)
        if direct_pass:
            params["passphrase"] = direct_pass
        else:
            params["passphrase_env"] = passphrase_env
        if overwrite:
            params["overwrite"] = True
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("profile.import", params, timeout_ms=timeout_ms)

    async def stats(self, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return await self.call("stats", {}, timeout_ms=timeout_ms)

    async def doctor(self, *, strict: bool = False, timeout_ms: int = 15000) -> dict[str, Any]:
        """Run `marrow [--socket PATH | --remote HOST:PORT ...] doctor --json` read-only without auto-spawning marrowd."""
        env = dict(self._opts["env"] if self._opts["env"] is not None else os.environ)
        cli_bin = resolve_cli_binary(self._opts["marrow_bin"], env)
        rc = _resolve_remote_config(self._opts)
        if rc is not None:
            args = ["--remote", rc["remote"]]
            if rc["tls_ca"] and "-----BEGIN " not in os.fspath(rc["tls_ca"]):
                args.extend(["--tls-ca", os.fspath(rc["tls_ca"])])
            if rc["tls_client_cert"]:
                args.extend(["--tls-client-cert", os.fspath(rc["tls_client_cert"])])
            if rc["tls_client_key"]:
                args.extend(["--tls-client-key", os.fspath(rc["tls_client_key"])])
            if rc["auth_token"]:
                env["MARROW_AUTH_TOKEN"] = rc["auth_token"]
            args.extend(["doctor", "--json"])
        else:
            args = ["--socket", self.socket_path, "doctor", "--json"]
        if strict:
            args.append("--strict")
        try:
            proc = await asyncio.create_subprocess_exec(
                cli_bin,
                *args,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=env,
            )
            timeout_s = (timeout_ms / 1000.0) if timeout_ms > 0 else None
            out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
        except asyncio.TimeoutError as exc:
            try:
                proc.kill()
                await proc.wait()
            except Exception:
                pass
            raise MarrowError(
                ErrorCode.CANCELLED,
                f"marrow doctor timed out after {timeout_ms}ms",
                {"cancelled": True},
                "doctor",
            ) from exc
        except OSError as exc:
            raise MarrowError(-1, f"Failed to run {cli_bin} doctor: {exc}", None, "doctor") from exc
        return _parse_doctor_output(
            proc.returncode or 0,
            out_b.decode("utf-8", errors="replace"),
            err_b.decode("utf-8", errors="replace"),
        )

    # ---- Sessions & Leases ----

    def session(self, profile: str | int, *, lease_token: str | None = None) -> AsyncSession:
        return AsyncSession(self, profile, lease_token=lease_token)

    async def acquire_lease(
        self,
        *,
        pool: str | None = None,
        profile: str | int | None = None,
        owner: str | None = None,
        ttl_ms: int | None = None,
        auto_create: bool | None = None,
        timeout_ms: int | None = None,
    ) -> AsyncLeaseSession:
        params: dict[str, Any] = {}
        if pool is not None:
            params["pool"] = pool
        if profile is not None:
            params["profile"] = str(profile)
        if owner is not None:
            params["owner"] = owner
        if ttl_ms is not None:
            params["ttl_ms"] = ttl_ms
        if auto_create is not None:
            params["auto_create"] = auto_create
        res = await self.call("lease.acquire", params, timeout_ms=timeout_ms)
        return AsyncLeaseSession(self, res)

    async def renew_lease(
        self,
        profile: str | int,
        lease_token: str,
        *,
        ttl_ms: int | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "profile": str(profile),
            "lease_token": lease_token,
            "token": lease_token,
        }
        if ttl_ms is not None:
            params["ttl_ms"] = ttl_ms
        return await self.call("lease.renew", params, timeout_ms=timeout_ms)

    async def release_lease(
        self,
        profile: str | int,
        lease_token: str,
        *,
        evict: bool = False,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "profile": str(profile),
            "lease_token": lease_token,
            "token": lease_token,
        }
        if evict:
            params["evict"] = True
        return await self.call("lease.release", params, timeout_ms=timeout_ms)

    async def list_leases(self, *, pool: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if pool is not None:
            params["pool"] = pool
        return await self.call("lease.list", params, timeout_ms=timeout_ms)

    # ---- Checkpoints & Speculative Branches ----

    async def list_checkpoints(
        self,
        profile: str | int | None = None,
        *,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if profile is not None:
            params["profile"] = str(profile)
        return await self.call("checkpoint.list", params, timeout_ms=timeout_ms)

    async def delete_checkpoint(self, checkpoint_id: str, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return await self.call("checkpoint.delete", {"checkpoint_id": checkpoint_id}, timeout_ms=timeout_ms)

    async def promote_branch(
        self,
        branch_profile: str,
        *,
        into: str | int | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": str(branch_profile)}
        if into is not None:
            params["into"] = str(into)
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("checkpoint.promote", params, timeout_ms=timeout_ms)

    async def discard_branch(
        self,
        branch_profile: str,
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": str(branch_profile)}
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("checkpoint.discard", params, timeout_ms=timeout_ms)

    async def discard_all_branches(
        self,
        parent_profile: str | int,
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        p = str(parent_profile)
        params: dict[str, Any] = {"parent": p, "profile": p}
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("checkpoint.discard_all", params, timeout_ms=timeout_ms)

    # ---- Global Policies ----

    async def policy_set(
        self,
        policy: dict[str, Any],
        *,
        profile: str | int | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"policy": policy}
        if profile is not None:
            params["profile"] = str(profile)
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("policy.set", params, timeout_ms=timeout_ms)

    async def policy_get(
        self,
        *,
        profile: str | int | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if profile is not None:
            params["profile"] = str(profile)
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("policy.get", params, timeout_ms=timeout_ms)

    async def policy_clear(
        self,
        *,
        profile: str | int | None = None,
        all: bool = False,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if all:
            params["all"] = True
        elif profile is not None:
            params["profile"] = str(profile)
        if lease_token:
            params["lease_token"] = lease_token
        return await self.call("policy.clear", params, timeout_ms=timeout_ms)

    # ---- Pipelined Multiplexed Batch ----

    async def batch_stream(
        self,
        commands: Iterable[dict[str, Any]] | AsyncIterable[dict[str, Any]],
        *,
        max_inflight: int = 32,
        ordered: bool = False,
        stop_on_error: bool = False,
        timeout_ms: int = 0,
    ) -> AsyncIterator[dict[str, Any]]:
        """Stream concurrent pipelined batch commands over the single persistent Unix socket."""
        cap = max(1, min(1024, int(max_inflight)))
        raw_list: list[Any] = []
        if isinstance(commands, AsyncIterable):
            async for item in commands:
                raw_list.append(item)
        else:
            for item in commands:
                raw_list.append(item)

        items: list[dict[str, Any]] = []
        for seq, raw in enumerate(raw_list, start=1):
            cid = raw.get("id", seq) if isinstance(raw, dict) else seq
            raw_deps = raw.get("depends_on") if isinstance(raw, dict) else None
            if isinstance(raw_deps, list):
                deps = [str(d) for d in raw_deps]
            elif raw_deps is not None:
                deps = [str(raw_deps)]
            else:
                deps = []
            items.append(
                {
                    "seq": seq,
                    "id": cid,
                    "id_key": "" if cid is None else str(cid),
                    "method": raw.get("method") if isinstance(raw, dict) else None,
                    "params": (raw.get("params") or {}) if isinstance(raw, dict) else {},
                    "timeout_ms": int(raw.get("timeout_ms", timeout_ms)) if isinstance(raw, dict) else timeout_ms,
                    "deps": deps,
                }
            )

        if not items:
            return

        await self.connect()

        done_q: asyncio.Queue[tuple[asyncio.Task[None], str, dict[str, Any]]] = asyncio.Queue()
        completed_status: dict[str, str] = {}
        pending_queue = list(items)
        inflight_tasks: set[asyncio.Task[None]] = set()
        halting = False
        halt_reason = ""
        ordered_buf: dict[int, dict[str, Any]] = {}
        ready_emit: list[dict[str, Any]] = []
        next_emit_seq = 1
        emitted = 0

        def enqueue_emit(row: dict[str, Any]) -> None:
            nonlocal next_emit_seq
            if ordered:
                ordered_buf[row["seq"]] = row
                while next_emit_seq in ordered_buf:
                    ready_emit.append(ordered_buf.pop(next_emit_seq))
                    next_emit_seq += 1
            else:
                ready_emit.append(row)

        def halt_all(reason: str) -> None:
            nonlocal halting, halt_reason
            if not halting:
                halting = True
                halt_reason = reason
            for t in list(inflight_tasks):
                if not t.done():
                    t.cancel()

        def launch(item: dict[str, Any]) -> None:
            method = item["method"]
            if not isinstance(method, str) or not method:
                if item["id_key"]:
                    completed_status[item["id_key"]] = "error"
                enqueue_emit(
                    {
                        "id": item["id"],
                        "seq": item["seq"],
                        "ok": False,
                        "status": "error",
                        "elapsed_ms": 0,
                        "error": {"code": int(ErrorCode.INVALID_PARAMS), "message": 'command missing required string field "method"'},
                    }
                )
                if stop_on_error:
                    halt_all("stopped on error")
                return

            async def _runner() -> None:
                started = time.monotonic()
                task = asyncio.current_task()
                assert task is not None
                try:
                    res = await self.call(
                        method,
                        item["params"],
                        timeout_ms=item["timeout_ms"] if item["timeout_ms"] > 0 else None,
                    )
                    elapsed = max(0, int(round((time.monotonic() - started) * 1000)))
                    row = {
                        "id": item["id"],
                        "seq": item["seq"],
                        "ok": True,
                        "status": "ok",
                        "elapsed_ms": elapsed,
                        "result": res,
                    }
                except asyncio.CancelledError:
                    elapsed = max(0, int(round((time.monotonic() - started) * 1000)))
                    row = {
                        "id": item["id"],
                        "seq": item["seq"],
                        "ok": False,
                        "status": "cancelled",
                        "elapsed_ms": elapsed,
                        "error": {"code": int(ErrorCode.CANCELLED), "message": "request cancelled"},
                    }
                except MarrowError as err:
                    elapsed = max(0, int(round((time.monotonic() - started) * 1000)))
                    status = "cancelled" if err.code == ErrorCode.CANCELLED else "error"
                    err_obj: dict[str, Any] = {"code": err.code, "message": err.message}
                    if err.data is not None:
                        err_obj["data"] = err.data
                    row = {
                        "id": item["id"],
                        "seq": item["seq"],
                        "ok": False,
                        "status": status,
                        "elapsed_ms": elapsed,
                        "error": err_obj,
                    }
                except Exception as exc:
                    elapsed = max(0, int(round((time.monotonic() - started) * 1000)))
                    row = {
                        "id": item["id"],
                        "seq": item["seq"],
                        "ok": False,
                        "status": "error",
                        "elapsed_ms": elapsed,
                        "error": {"code": -1, "message": str(exc)},
                    }
                await done_q.put((task, item["id_key"], row))

            task = asyncio.create_task(_runner())
            inflight_tasks.add(task)

        def pump() -> None:
            progressed = True
            while progressed:
                progressed = False
                idx = 0
                while idx < len(pending_queue):
                    item = pending_queue[idx]
                    if halting:
                        pending_queue.pop(idx)
                        if item["id_key"]:
                            completed_status[item["id_key"]] = "skipped"
                        enqueue_emit(
                            {
                                "id": item["id"],
                                "seq": item["seq"],
                                "ok": False,
                                "status": "skipped",
                                "elapsed_ms": 0,
                                "error": {"code": int(ErrorCode.CANCELLED), "message": halt_reason or "skipped due to prior error"},
                            }
                        )
                        progressed = True
                        continue

                    failed_dep: str | None = None
                    waiting = False
                    for dep in item["deps"]:
                        st = completed_status.get(dep)
                        if st is None:
                            waiting = True
                            break
                        if st != "ok":
                            failed_dep = dep
                            break

                    if failed_dep is not None:
                        pending_queue.pop(idx)
                        if item["id_key"]:
                            completed_status[item["id_key"]] = "skipped"
                        enqueue_emit(
                            {
                                "id": item["id"],
                                "seq": item["seq"],
                                "ok": False,
                                "status": "skipped",
                                "elapsed_ms": 0,
                                "error": {
                                    "code": int(ErrorCode.CANCELLED),
                                    "message": f'dependency "{failed_dep}" did not succeed',
                                },
                            }
                        )
                        progressed = True
                        continue

                    if waiting:
                        idx += 1
                        continue

                    if len(inflight_tasks) >= cap:
                        break

                    pending_queue.pop(idx)
                    launch(item)
                    progressed = True

                if not inflight_tasks and pending_queue and not progressed:
                    dead = pending_queue.pop(0)
                    if dead["id_key"]:
                        completed_status[dead["id_key"]] = "skipped"
                    enqueue_emit(
                        {
                            "id": dead["id"],
                            "seq": dead["seq"],
                            "ok": False,
                            "status": "skipped",
                            "elapsed_ms": 0,
                            "error": {
                                "code": int(ErrorCode.INVALID_PARAMS),
                                "message": "unresolvable or cyclic depends_on reference",
                            },
                        }
                    )
                    progressed = True

        try:
            pump()
            while emitted < len(items):
                while ready_emit:
                    emitted += 1
                    yield ready_emit.pop(0)
                if emitted >= len(items):
                    break
                task, id_key, row = await done_q.get()
                inflight_tasks.discard(task)
                if id_key:
                    completed_status[id_key] = row["status"]
                if not row["ok"] and stop_on_error and not halting:
                    halt_all(f"stopped on error in command {row['id']}")
                enqueue_emit(row)
                pump()
        finally:
            if inflight_tasks:
                halt_all("batch stream closed early")
                await asyncio.gather(*inflight_tasks, return_exceptions=True)

    async def batch(
        self,
        commands: Iterable[dict[str, Any]] | AsyncIterable[dict[str, Any]],
        *,
        max_inflight: int = 32,
        ordered: bool = False,
        stop_on_error: bool = False,
        timeout_ms: int = 0,
    ) -> list[dict[str, Any]]:
        """Execute a batch concurrently over the persistent socket and return all structured results."""
        results: list[dict[str, Any]] = []
        async for row in self.batch_stream(
            commands,
            max_inflight=max_inflight,
            ordered=ordered,
            stop_on_error=stop_on_error,
            timeout_ms=timeout_ms,
        ):
            results.append(row)
        return results

    # ---- AI Tool Adapters ----

    def as_openai_tools(
        self,
        *,
        profile: str = "full",
        default_profile: str | None = None,
    ) -> list[dict[str, Any]]:
        return as_openai_tools(profile=profile, default_profile=default_profile)

    def as_anthropic_tools(
        self,
        *,
        profile: str = "full",
        default_profile: str | None = None,
    ) -> list[dict[str, Any]]:
        return as_anthropic_tools(profile=profile, default_profile=default_profile)

    async def execute_tool(
        self,
        name: str,
        args: dict[str, Any] | str | None = None,
        *,
        default_profile: str | None = None,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> Any:
        method, params = prepare_tool_call(
            name,
            args,
            default_profile=default_profile,
            lease_token=lease_token,
        )
        return await self.call(method, params, timeout_ms=timeout_ms)

    # ---- Teardown ----

    async def _teardown_managed(self, grace_s: float = 3.0) -> None:
        if self._atexit_cb is not None:
            try:
                atexit.unregister(self._atexit_cb)
            except Exception:
                pass
            self._atexit_cb = None

        proc = self._proc
        self._proc = None
        if proc is not None and proc.returncode is None:
            try:
                proc.terminate()
                await asyncio.wait_for(proc.wait(), timeout=grace_s)
            except asyncio.TimeoutError:
                try:
                    proc.kill()
                    await asyncio.wait_for(proc.wait(), timeout=2.0)
                except (ProcessLookupError, asyncio.TimeoutError):
                    pass
            except ProcessLookupError:
                pass

        owned_dir = self._owned_dir
        self._owned_dir = None
        if owned_dir and not self._opts.get("keep_temp_dir"):
            shutil.rmtree(owned_dir, ignore_errors=True)

    async def close(self, *, grace_ms: int = 3000) -> None:
        self._closed = True
        reader_task = self._reader_task
        self._reader_task = None
        if reader_task is not None and not reader_task.done():
            reader_task.cancel()
            await asyncio.gather(reader_task, return_exceptions=True)

        writer = self._writer
        self._reader = None
        self._writer = None
        if writer is not None:
            try:
                writer.close()
                await writer.wait_closed()
            except OSError:
                pass

        self._fail_all_pending(MarrowError(ErrorCode.CANCELLED, "AsyncMarrow client closed", {"cancelled": True}))
        await self._teardown_managed(grace_s=grace_ms / 1000.0)

    def __repr__(self) -> str:
        return (
            f"AsyncMarrow(socket_path={self.socket_path!r}, connected={self.connected!r}, "
            f"managed={self.managed!r})"
        )

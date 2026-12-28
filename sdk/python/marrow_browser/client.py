"""Synchronous thread-safe multiplexed Unix-socket client for Marrow."""

from __future__ import annotations

import atexit
import base64
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
import json
import os
from pathlib import Path
import queue
import secrets
import select
import shutil
import socket
import ssl
import stat
import subprocess
import tempfile
import threading
import time
from typing import Any, Callable

from .errors import ErrorCode, MarrowError
from .session import LeaseSession, Session
from .tools import as_anthropic_tools, as_openai_tools, prepare_tool_call

DEFAULT_SOCKET = "/tmp/marrowd.sock"
_REPO_ROOT = Path(__file__).resolve().parents[3]


def resolve_socket_path(
    socket_path: str | None = None,
    env: Mapping[str, str] | None = None,
) -> str:
    source = env if env is not None else os.environ
    return socket_path or source.get("MARROW_SOCKET") or DEFAULT_SOCKET


def resolve_daemon_binary(
    marrowd_bin: str | None = None,
    env: Mapping[str, str] | None = None,
) -> str:
    source = env if env is not None else os.environ
    if marrowd_bin:
        return marrowd_bin
    if source.get("MARROW_DAEMON_BIN"):
        return source["MARROW_DAEMON_BIN"]
    repo_build = _REPO_ROOT / "build" / "marrowd"
    if repo_build.is_file():
        return str(repo_build)
    home = source.get("HOME")
    if home:
        local_bin = Path(home) / ".local" / "bin" / "marrowd"
        if local_bin.is_file():
            return str(local_bin)
    return "marrowd"


def resolve_cli_binary(
    marrow_bin: str | None = None,
    env: Mapping[str, str] | None = None,
) -> str:
    source = env if env is not None else os.environ
    if marrow_bin:
        return marrow_bin
    if source.get("MARROW_BIN"):
        return source["MARROW_BIN"]
    repo_build = _REPO_ROOT / "build" / "marrow"
    if repo_build.is_file():
        return str(repo_build)
    home = source.get("HOME")
    if home:
        local_bin = Path(home) / ".local" / "bin" / "marrow"
        if local_bin.is_file():
            return str(local_bin)
    return "marrow"


def _build_daemon_args(
    socket_path: str,
    vault_path: str,
    opts: dict[str, Any],
) -> list[str]:
    args = ["--socket", socket_path, "--vault", vault_path]
    flag_pairs = (
        ("max_workers", "--max-workers"),
        ("threads", "--threads"),
        ("max_rss_mb", "--max-rss-mb"),
        ("js_heap_mb", "--js-heap-mb"),
        ("settle_ms", "--settle-ms"),
        ("cdp_port", "--cdp-port"),
        ("metrics_port", "--metrics-port"),
        ("max_checkpoints", "--max-checkpoints"),
        ("max_checkpoint_mb", "--max-checkpoint-mb"),
        ("max_speculative", "--max-speculative"),
        ("tier3_bin", "--tier3-bin"),
        ("tier3_cdp", "--tier3-cdp"),
        ("policy", "--policy"),
    )
    for key, flag in flag_pairs:
        val = opts.get(key)
        if val is not None:
            args.extend([flag, str(val)])
    if opts.get("no_wasm"):
        args.append("--no-wasm")
    if opts.get("auto_escalate"):
        args.append("--auto-escalate")
    if opts.get("auto_demote") is False:
        args.append("--no-auto-demote")
    if opts.get("sanitize_default"):
        args.append("--sanitize-default")
    extra = opts.get("extra_args")
    if extra:
        args.extend(str(a) for a in extra)
    return args


def _has_spawn_config(opts: dict[str, Any]) -> bool:
    if opts.get("spawn") is True or opts.get("managed") is True:
        return True
    keys = (
        "vault",
        "master_key",
        "marrowd_bin",
        "max_workers",
        "threads",
        "max_rss_mb",
        "js_heap_mb",
        "settle_ms",
        "cdp_port",
        "metrics_port",
        "policy",
        "sanitize_default",
        "extra_args",
    )
    return any(opts.get(k) not in (None, False, []) for k in keys)


def _parse_remote_address(raw: str) -> tuple[str, int]:
    s = str(raw).strip()
    if not s:
        raise ValueError("remote address must be non-empty HOST:PORT")
    if s.startswith("tls://"):
        s = s[6:]
    elif s.startswith("https://"):
        s = s[8:]
    s = s.rstrip("/")
    if s.startswith("["):
        rb = s.find("]")
        if rb <= 1 or rb + 2 >= len(s) or s[rb + 1] != ":":
            raise ValueError(f"invalid remote address: {raw}")
        host = s[1:rb]
        port_s = s[rb + 2 :]
    else:
        if s.count(":") != 1:
            raise ValueError(f"invalid remote address: {raw}")
        host, port_s = s.split(":", 1)
    try:
        port = int(port_s)
    except ValueError as exc:
        raise ValueError(f"invalid remote port in {raw}") from exc
    if not host or port < 1 or port > 65535:
        raise ValueError(f"invalid remote address: {raw}")
    return host, port


def _read_file_nofollow(file_path: str | os.PathLike[str]) -> bytes:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(os.fspath(file_path), flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise OSError(f"not a regular file: {file_path}")
        chunks: list[bytes] = []
        while True:
            b = os.read(fd, 65536)
            if not b:
                break
            chunks.append(b)
        return b"".join(chunks)
    finally:
        os.close(fd)


def _write_file_private_nofollow(file_path: str | os.PathLike[str], data: bytes) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(os.fspath(file_path), flags, 0o600)
    try:
        try:
            os.fchmod(fd, 0o600)
        except OSError:
            pass
        view = memoryview(data)
        off = 0
        while off < len(data):
            n = os.write(fd, view[off:])
            if n <= 0:
                raise OSError("short write")
            off += n
    finally:
        os.close(fd)


def _build_ssl_context(
    tls_ca: str | os.PathLike[str] | None,
    tls_client_cert: str | os.PathLike[str] | None,
    tls_client_key: str | os.PathLike[str] | None,
) -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.check_hostname = True
    ctx.verify_mode = ssl.CERT_REQUIRED
    if tls_ca:
        ca_s = os.fspath(tls_ca)
        if "-----BEGIN " in ca_s:
            ctx.load_verify_locations(cadata=ca_s)
        else:
            ctx.load_verify_locations(cafile=ca_s)
    else:
        ctx.load_default_certs(ssl.Purpose.SERVER_AUTH)
    if tls_client_cert or tls_client_key:
        if not tls_client_cert or not tls_client_key:
            raise MarrowError(-1, "tls_client_cert and tls_client_key must both be provided for mTLS")
        ctx.load_cert_chain(certfile=os.fspath(tls_client_cert), keyfile=os.fspath(tls_client_key))
    return ctx


def _resolve_remote_config(opts: dict[str, Any]) -> dict[str, Any] | None:
    env = opts["env"] if opts["env"] is not None else os.environ
    explicit_remote = opts.get("remote")
    env_remote = env.get("MARROW_REMOTE") if not opts.get("socket") else None
    remote = explicit_remote or env_remote
    if not remote:
        return None
    tok = opts.get("auth_token")
    tok_file = opts.get("auth_token_file") or env.get("MARROW_AUTH_TOKEN_FILE")
    if tok is None and tok_file:
        tok = _read_file_nofollow(tok_file).decode("utf-8").strip()
    if tok is None:
        tok = env.get("MARROW_AUTH_TOKEN", "").strip()
    return {
        "remote": str(remote).strip(),
        "tls_ca": opts.get("tls_ca") or env.get("MARROW_TLS_CA"),
        "tls_client_cert": opts.get("tls_client_cert") or env.get("MARROW_TLS_CLIENT_CERT"),
        "tls_client_key": opts.get("tls_client_key") or env.get("MARROW_TLS_CLIENT_KEY"),
        "tls_servername": opts.get("tls_servername"),
        "auth_token": str(tok) if tok is not None else "",
    }


def _probe_unix_socket(socket_path: str) -> bool:
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        s.settimeout(0.5)
        s.connect(socket_path)
        return True
    except OSError:
        return False
    finally:
        try:
            s.close()
        except OSError:
            pass


def _parse_doctor_output(code: int, stdout: str, stderr: str) -> dict[str, Any]:
    so = stdout.strip()
    se = stderr.strip()
    if so:
        try:
            parsed = json.loads(so)
            if isinstance(parsed, dict) and (code == 0 or "ok" in parsed):
                return parsed
        except json.JSONDecodeError:
            pass
    if se:
        try:
            err_obj = json.loads(se)
            if isinstance(err_obj, dict) and isinstance(err_obj.get("error"), dict):
                e = err_obj["error"]
                raise MarrowError(
                    int(e.get("code", -1)),
                    str(e.get("message", "marrow doctor failed")),
                    e.get("data"),
                    "doctor",
                )
        except json.JSONDecodeError:
            pass
    raise MarrowError(code or -1, se or so or f"marrow doctor exited with code {code}", None, "doctor")


@dataclass
class _PendingCall:
    method: str
    event: threading.Event | None = None
    result: Any = None
    error: MarrowError | None = None
    callback: Callable[[Any, MarrowError | None], None] | None = None


class Marrow:
    """Synchronous zero-dependency Marrow client with lazy startup and multiplexed Unix socket.

    Constructing `Marrow(...)` performs ZERO file, socket, thread, or process operations until
    the first RPC call executes.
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
        self._connect_lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._pending_lock = threading.Lock()
        self._sock: socket.socket | None = None
        self._is_tls_sock: bool = False
        self._tls_out_buf: bytearray = bytearray()
        self._tls_wake_r: socket.socket | None = None
        self._tls_wake_w: socket.socket | None = None
        self._reader_thread: threading.Thread | None = None
        self._pending: dict[int, _PendingCall] = {}
        self._next_id: int = 1
        self._closed: bool = False
        self._socket_path: str | None = None
        self._socket_connect_count: int = 0

        self._proc: subprocess.Popen[bytes] | None = None
        self._owned_dir: str | None = None
        self._atexit_cb: Callable[[], None] | None = None

    @property
    def connected(self) -> bool:
        return self._sock is not None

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

    def __enter__(self) -> Marrow:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    def connect(self) -> None:
        if self._closed:
            raise MarrowError(-1, "Marrow client is closed")
        if self._sock is not None:
            return
        with self._connect_lock:
            if self._closed:
                raise MarrowError(-1, "Marrow client is closed")
            if self._sock is not None:
                return
            self._ensure_connected_locked()

    def _ensure_connected_locked(self) -> None:
        o = self._opts
        env = o["env"] if o["env"] is not None else os.environ
        remote_cfg = _resolve_remote_config(o)
        if remote_cfg is not None:
            self._dial_remote_locked(remote_cfg)
            return
        explicit_socket = o["socket"] or env.get("MARROW_SOCKET")

        if self._proc is not None and self._proc.poll() is None and self._socket_path:
            self._dial_locked(self._socket_path)
            return

        force_spawn = (
            o["spawn"] is True
            or o["managed"] is True
            or (not explicit_socket and _has_spawn_config(o) and o["spawn"] is not False)
        )
        if force_spawn:
            self._spawn_managed_locked(o["socket"])
            assert self._socket_path is not None
            self._dial_locked(self._socket_path)
            return

        target_socket = explicit_socket or DEFAULT_SOCKET
        try:
            self._dial_locked(target_socket)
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
            self._spawn_managed_locked(explicit_socket)
            assert self._socket_path is not None
            self._dial_locked(self._socket_path)

    def _spawn_managed_locked(self, explicit_socket: str | None = None) -> None:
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
                proc = subprocess.Popen(
                    [bin_path, *args],
                    stdin=subprocess.DEVNULL,
                    stdout=log_fd,
                    stderr=log_fd,
                    env=child_env,
                )
            else:
                proc = subprocess.Popen(
                    [bin_path, *args],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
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
            if self._proc is not None and self._proc.poll() is None:
                try:
                    self._proc.terminate()
                except OSError:
                    pass

        self._atexit_cb = _cleanup_on_exit
        atexit.register(_cleanup_on_exit)

        deadline = time.monotonic() + (o["startup_timeout_ms"] / 1000.0)
        while time.monotonic() < deadline:
            rc = proc.poll()
            if rc is not None:
                self._teardown_managed(grace_s=0.5)
                raise MarrowError(-1, f"marrowd exited early during startup (code={rc})")
            if os.path.exists(sock_path) and _probe_unix_socket(sock_path):
                return
            time.sleep(0.015)

        self._teardown_managed(grace_s=1.0)
        raise MarrowError(-1, f"Timed out waiting for marrowd socket at {sock_path}")

    def _dial_remote_locked(self, cfg: dict[str, Any]) -> None:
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
        raw_sock: socket.socket | None = None
        tls_sock: ssl.SSLSocket | None = None
        try:
            raw_sock = socket.create_connection((host, port), timeout=10.0)
            try:
                raw_sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except OSError:
                pass
            tls_sock = ctx.wrap_socket(raw_sock, server_hostname=server_hostname)
            tls_sock.settimeout(10.0)
        except (OSError, ssl.SSLError) as exc:
            if tls_sock is not None:
                try:
                    tls_sock.close()
                except OSError:
                    pass
            elif raw_sock is not None:
                try:
                    raw_sock.close()
                except OSError:
                    pass
            raise MarrowError(
                ErrorCode.NETWORK_ERROR,
                f"TLS connection to {cfg['remote']} failed: {exc}",
                {"remote": cfg["remote"]},
            ) from exc

        leftover = bytearray()
        if cfg["auth_token"]:
            auth_id = self._next_req_id()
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
                tls_sock.sendall(auth_wire)
                while True:
                    nl = leftover.find(0x0A)
                    if nl >= 0:
                        raw_line = bytes(leftover[:nl])
                        del leftover[: nl + 1]
                        break
                    chunk = tls_sock.recv(16384)
                    if not chunk:
                        raise MarrowError(ErrorCode.UNAUTHORIZED, "marrowd closed connection during auth.bearer")
                    leftover.extend(chunk)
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
                try:
                    tls_sock.close()
                except OSError:
                    pass
                raise
            except (OSError, ssl.SSLError, UnicodeDecodeError, json.JSONDecodeError) as exc:
                try:
                    tls_sock.close()
                except OSError:
                    pass
                raise MarrowError(ErrorCode.NETWORK_ERROR, f"TLS auth handshake failed: {exc}") from exc

        wake_r, wake_w = socket.socketpair()
        wake_r.setblocking(False)
        wake_w.setblocking(False)
        tls_sock.setblocking(False)

        self._sock = tls_sock
        self._is_tls_sock = True
        self._tls_out_buf = bytearray()
        self._tls_wake_r = wake_r
        self._tls_wake_w = wake_w
        self._socket_connect_count += 1
        t = threading.Thread(
            target=self._tls_io_loop,
            args=(tls_sock, wake_r, leftover),
            name="marrow-tls-io",
            daemon=True,
        )
        self._reader_thread = t
        t.start()

    def _wake_tls_loop(self) -> None:
        w = self._tls_wake_w
        if w is not None:
            try:
                w.send(b"\x01")
            except OSError:
                pass

    def _tls_io_loop(
        self,
        sock: ssl.SSLSocket,
        wake_r: socket.socket,
        initial_buf: bytearray,
    ) -> None:
        inp = bytearray(initial_buf)
        want_read = False
        want_write = False
        try:
            while not self._closed:
                # 1. Drain any already-buffered lines.
                while True:
                    nl = inp.find(0x0A)
                    if nl < 0:
                        break
                    raw_line = bytes(inp[:nl])
                    del inp[: nl + 1]
                    if raw_line:
                        self._dispatch_line(raw_line)

                # 2. Flush queued outbound TLS bytes on this exclusive I/O thread.
                want_read = False
                want_write = False
                while True:
                    with self._write_lock:
                        if not self._tls_out_buf:
                            break
                        chunk = bytes(self._tls_out_buf[:65536])
                    try:
                        sent = sock.send(chunk)
                    except ssl.SSLWantReadError:
                        want_read = True
                        break
                    except ssl.SSLWantWriteError:
                        want_write = True
                        break
                    if sent <= 0:
                        return
                    with self._write_lock:
                        del self._tls_out_buf[:sent]

                # 3. Drain available inbound TLS bytes (including ssl.pending() records).
                while True:
                    try:
                        data = sock.recv(65536)
                    except ssl.SSLWantReadError:
                        break
                    except ssl.SSLWantWriteError:
                        want_write = True
                        break
                    if not data:
                        return
                    inp.extend(data)
                    while True:
                        nl = inp.find(0x0A)
                        if nl < 0:
                            break
                        raw_line = bytes(inp[:nl])
                        del inp[: nl + 1]
                        if raw_line:
                            self._dispatch_line(raw_line)

                with self._write_lock:
                    has_out = len(self._tls_out_buf) > 0
                if has_out and not want_write and not want_read:
                    continue

                rlist = [wake_r, sock]
                wlist = [sock] if (has_out or want_write) else []
                try:
                    rd, _, _ = select.select(rlist, wlist, [], 0.25)
                except (OSError, ValueError):
                    break
                if wake_r in rd:
                    try:
                        while wake_r.recv(1024):
                            pass
                    except OSError:
                        pass
        except (OSError, ssl.SSLError):
            pass
        finally:
            if self._sock is sock:
                self._sock = None
                self._is_tls_sock = False
            try:
                sock.close()
            except OSError:
                pass
            for ws in (self._tls_wake_r, self._tls_wake_w):
                if ws is not None:
                    try:
                        ws.close()
                    except OSError:
                        pass
            self._tls_wake_r = None
            self._tls_wake_w = None
            self._fail_all_pending(MarrowError(-1, "Marrow remote TLS socket closed"))

    def _dial_locked(self, socket_path: str) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.connect(socket_path)
        except OSError:
            sock.close()
            raise
        self._sock = sock
        self._is_tls_sock = False
        self._socket_connect_count += 1
        t = threading.Thread(target=self._reader_loop, args=(sock,), name="marrow-rpc-reader", daemon=True)
        self._reader_thread = t
        t.start()

    def _reader_loop(self, sock: socket.socket) -> None:
        buf = bytearray()
        try:
            while True:
                chunk = sock.recv(65536)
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
        except OSError:
            pass
        finally:
            if self._sock is sock:
                self._sock = None
            try:
                sock.close()
            except OSError:
                pass
            self._fail_all_pending(MarrowError(-1, "Marrow daemon socket closed"))

    def _dispatch_line(self, raw_line: bytes) -> None:
        try:
            msg = json.loads(raw_line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return
        if not isinstance(msg, dict) or "id" not in msg:
            return
        req_id = msg["id"]
        with self._pending_lock:
            entry = self._pending.pop(req_id, None)
        if entry is None:
            return
        err: MarrowError | None = None
        result: Any = None
        if "error" in msg and msg["error"] is not None:
            e = msg["error"]
            err = MarrowError(
                int(e.get("code", -1)),
                str(e.get("message", "Marrow RPC error")),
                e.get("data"),
                entry.method,
            )
        else:
            result = msg.get("result")

        if entry.callback is not None:
            entry.callback(result, err)
        if entry.event is not None:
            entry.result = result
            entry.error = err
            entry.event.set()

    def _fail_all_pending(self, err: MarrowError) -> None:
        with self._pending_lock:
            items = list(self._pending.values())
            self._pending.clear()
        for entry in items:
            if entry.callback is not None:
                entry.callback(None, err)
            if entry.event is not None:
                entry.error = err
                entry.event.set()

    def _next_req_id(self) -> int:
        with self._pending_lock:
            rid = self._next_id
            self._next_id += 1
            return rid

    def _send_cancel_frame(self, target_id: int) -> None:
        sock = self._sock
        if sock is None:
            return
        cancel_id = self._next_req_id()
        payload = (
            json.dumps(
                {"jsonrpc": "2.0", "id": cancel_id, "method": "cancel", "params": {"id": target_id}},
                separators=(",", ":"),
            )
            + "\n"
        ).encode("utf-8")
        try:
            if self._is_tls_sock:
                with self._write_lock:
                    self._tls_out_buf.extend(payload)
                self._wake_tls_loop()
            else:
                with self._write_lock:
                    sock.sendall(payload)
        except OSError:
            pass

    def _submit_raw(
        self,
        method: str,
        params: dict[str, Any] | None,
        *,
        event: threading.Event | None = None,
        callback: Callable[[Any, MarrowError | None], None] | None = None,
    ) -> tuple[int, _PendingCall]:
        self.connect()
        sock = self._sock
        if sock is None:
            raise MarrowError(-1, "Marrow socket is not connected", None, method)

        entry = _PendingCall(method=method, event=event, callback=callback)
        with self._pending_lock:
            req_id = self._next_id
            self._next_id += 1
            self._pending[req_id] = entry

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

        try:
            if self._is_tls_sock:
                with self._write_lock:
                    self._tls_out_buf.extend(wire)
                self._wake_tls_loop()
            else:
                with self._write_lock:
                    sock.sendall(wire)
        except OSError as exc:
            with self._pending_lock:
                self._pending.pop(req_id, None)
            raise MarrowError(-1, f"Failed writing to marrowd socket: {exc}", None, method) from exc
        return req_id, entry

    def call(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        timeout_ms: int | None = None,
    ) -> Any:
        """Send one JSON-RPC call over the persistent multiplexed Unix socket."""
        ev = threading.Event()
        req_id, entry = self._submit_raw(method, params, event=ev)
        timeout_s = (timeout_ms / 1000.0) if (timeout_ms is not None and timeout_ms > 0) else None
        if not ev.wait(timeout_s):
            self._send_cancel_frame(req_id)
            if not ev.wait(0.4):
                with self._pending_lock:
                    self._pending.pop(req_id, None)
                raise MarrowError(
                    ErrorCode.CANCELLED,
                    f"request timed out after {timeout_ms}ms",
                    {"cancelled": True, "timeout_ms": timeout_ms},
                    method,
                )
        if entry.error is not None:
            raise entry.error
        return entry.result

    # ---- Profiles & Daemon Operations ----

    def create_profiles(
        self,
        count: int = 1,
        *,
        proxies: list[str] | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"count": count}
        if proxies:
            params["proxies"] = list(proxies)
        return self.call("profile.create", params, timeout_ms=timeout_ms)

    def get_profile(self, profile: str | int, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.call("profile.get", {"profile": str(profile)}, timeout_ms=timeout_ms)

    def export_profile(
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
        res = self.call("profile.export", params, timeout_ms=timeout_ms)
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

    def import_profile(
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
        return self.call("profile.import", params, timeout_ms=timeout_ms)

    def stats(self, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.call("stats", {}, timeout_ms=timeout_ms)

    def doctor(self, *, strict: bool = False, timeout_ms: int = 15000) -> dict[str, Any]:
        """Run `marrow [--socket PATH | --remote HOST:PORT ...] doctor --json` read-only without auto-spawning marrowd."""
        env = dict(self._opts["env"] if self._opts["env"] is not None else os.environ)
        cli_bin = resolve_cli_binary(self._opts["marrow_bin"], env)
        rc = _resolve_remote_config(self._opts)
        if rc is not None:
            args = [cli_bin, "--remote", rc["remote"]]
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
            args = [cli_bin, "--socket", self.socket_path, "doctor", "--json"]
        if strict:
            args.append("--strict")
        try:
            cp = subprocess.run(
                args,
                capture_output=True,
                text=True,
                env=env,
                timeout=(timeout_ms / 1000.0) if timeout_ms > 0 else None,
            )
        except subprocess.TimeoutExpired as exc:
            raise MarrowError(
                ErrorCode.CANCELLED,
                f"marrow doctor timed out after {timeout_ms}ms",
                {"cancelled": True},
                "doctor",
            ) from exc
        except OSError as exc:
            raise MarrowError(-1, f"Failed to run {cli_bin} doctor: {exc}", None, "doctor") from exc
        return _parse_doctor_output(cp.returncode, cp.stdout, cp.stderr)

    # ---- Sessions & Leases ----

    def session(self, profile: str | int, *, lease_token: str | None = None) -> Session:
        return Session(self, profile, lease_token=lease_token)

    def acquire_lease(
        self,
        *,
        pool: str | None = None,
        profile: str | int | None = None,
        owner: str | None = None,
        ttl_ms: int | None = None,
        auto_create: bool | None = None,
        timeout_ms: int | None = None,
    ) -> LeaseSession:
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
        res = self.call("lease.acquire", params, timeout_ms=timeout_ms)
        return LeaseSession(self, res)

    def renew_lease(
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
        return self.call("lease.renew", params, timeout_ms=timeout_ms)

    def release_lease(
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
        return self.call("lease.release", params, timeout_ms=timeout_ms)

    def list_leases(self, *, pool: str | None = None, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if pool is not None:
            params["pool"] = pool
        return self.call("lease.list", params, timeout_ms=timeout_ms)

    # ---- Checkpoints & Speculative Branches ----

    def list_checkpoints(self, profile: str | int | None = None, *, timeout_ms: int | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if profile is not None:
            params["profile"] = str(profile)
        return self.call("checkpoint.list", params, timeout_ms=timeout_ms)

    def delete_checkpoint(self, checkpoint_id: str, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.call("checkpoint.delete", {"checkpoint_id": checkpoint_id}, timeout_ms=timeout_ms)

    def promote_branch(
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
        return self.call("checkpoint.promote", params, timeout_ms=timeout_ms)

    def discard_branch(
        self,
        branch_profile: str,
        *,
        lease_token: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"profile": str(branch_profile)}
        if lease_token:
            params["lease_token"] = lease_token
        return self.call("checkpoint.discard", params, timeout_ms=timeout_ms)

    def discard_all_branches(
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
        return self.call("checkpoint.discard_all", params, timeout_ms=timeout_ms)

    # ---- Global Policies ----

    def policy_set(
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
        return self.call("policy.set", params, timeout_ms=timeout_ms)

    def policy_get(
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
        return self.call("policy.get", params, timeout_ms=timeout_ms)

    def policy_clear(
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
        return self.call("policy.clear", params, timeout_ms=timeout_ms)

    # ---- Pipelined Multiplexed Batch ----

    def batch_stream(
        self,
        commands: Iterable[dict[str, Any]],
        *,
        max_inflight: int = 32,
        ordered: bool = False,
        stop_on_error: bool = False,
        timeout_ms: int = 0,
    ) -> Iterator[dict[str, Any]]:
        """Stream concurrent pipelined batch commands over the single persistent Unix socket."""
        cap = max(1, min(1024, int(max_inflight)))
        items: list[dict[str, Any]] = []
        for seq, raw in enumerate(commands, start=1):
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

        self.connect()

        done_q: queue.Queue[tuple[int, str, dict[str, Any]]] = queue.Queue()
        completed_status: dict[str, str] = {}
        pending_queue = list(items)
        inflight_req_ids: set[int] = set()
        timers: dict[int, threading.Timer] = {}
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
            for rid in list(inflight_req_ids):
                self._send_cancel_frame(rid)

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

            started = time.monotonic()
            holder: dict[str, int] = {}

            def on_done(res: Any, err: MarrowError | None) -> None:
                elapsed = max(0, int(round((time.monotonic() - started) * 1000)))
                rid = holder.get("req_id", 0)
                t = timers.pop(rid, None)
                if t is not None:
                    t.cancel()
                if err is not None:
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
                else:
                    status = "ok"
                    row = {
                        "id": item["id"],
                        "seq": item["seq"],
                        "ok": True,
                        "status": "ok",
                        "elapsed_ms": elapsed,
                        "result": res,
                    }
                done_q.put((rid, item["id_key"], row))

            req_id, _ = self._submit_raw(method, item["params"], callback=on_done)
            holder["req_id"] = req_id
            inflight_req_ids.add(req_id)

            item_timeout = item["timeout_ms"]
            if item_timeout > 0:
                def on_timeout(r: int = req_id, ms: int = item_timeout, m: str = method) -> None:
                    self._send_cancel_frame(r)
                    time.sleep(0.4)
                    with self._pending_lock:
                        pending_entry = self._pending.pop(r, None)
                    if pending_entry is not None and pending_entry.callback is not None:
                        pending_entry.callback(
                            None,
                            MarrowError(
                                ErrorCode.CANCELLED,
                                f"request timed out after {ms}ms",
                                {"cancelled": True, "timeout_ms": ms},
                                m,
                            ),
                        )

                timer = threading.Timer(item_timeout / 1000.0, on_timeout)
                timer.daemon = True
                timers[req_id] = timer
                timer.start()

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

                    if len(inflight_req_ids) >= cap:
                        break

                    pending_queue.pop(idx)
                    launch(item)
                    progressed = True

                if not inflight_req_ids and pending_queue and not progressed:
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
                rid, id_key, row = done_q.get()
                inflight_req_ids.discard(rid)
                if id_key:
                    completed_status[id_key] = row["status"]
                if not row["ok"] and stop_on_error and not halting:
                    halt_all(f"stopped on error in command {row['id']}")
                enqueue_emit(row)
                pump()
        finally:
            for t in list(timers.values()):
                t.cancel()
            timers.clear()
            if inflight_req_ids:
                halt_all("batch stream closed early")

    def batch(
        self,
        commands: Iterable[dict[str, Any]],
        *,
        max_inflight: int = 32,
        ordered: bool = False,
        stop_on_error: bool = False,
        timeout_ms: int = 0,
    ) -> list[dict[str, Any]]:
        """Execute a batch concurrently over the persistent socket and return all structured results."""
        return list(
            self.batch_stream(
                commands,
                max_inflight=max_inflight,
                ordered=ordered,
                stop_on_error=stop_on_error,
                timeout_ms=timeout_ms,
            )
        )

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

    def execute_tool(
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
        return self.call(method, params, timeout_ms=timeout_ms)

    # ---- Teardown ----

    def _teardown_managed(self, grace_s: float = 3.0) -> None:
        if self._atexit_cb is not None:
            try:
                atexit.unregister(self._atexit_cb)
            except Exception:
                pass
            self._atexit_cb = None

        proc = self._proc
        self._proc = None
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=grace_s)
            except subprocess.TimeoutExpired:
                try:
                    proc.kill()
                    proc.wait(timeout=2.0)
                except OSError:
                    pass
            except OSError:
                pass

        owned_dir = self._owned_dir
        self._owned_dir = None
        if owned_dir and not self._opts.get("keep_temp_dir"):
            shutil.rmtree(owned_dir, ignore_errors=True)

    def close(self, *, grace_ms: int = 3000) -> None:
        self._closed = True
        self._wake_tls_loop()
        sock = self._sock
        self._sock = None
        if sock is not None and not self._is_tls_sock:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
            except OSError:
                pass
        reader = self._reader_thread
        self._reader_thread = None
        if reader is not None and reader.is_alive() and reader is not threading.current_thread():
            reader.join(timeout=2.0)
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass
        self._fail_all_pending(MarrowError(ErrorCode.CANCELLED, "Marrow client closed", {"cancelled": True}))
        self._teardown_managed(grace_s=grace_ms / 1000.0)

    def __repr__(self) -> str:
        return (
            f"Marrow(socket_path={self.socket_path!r}, connected={self.connected!r}, "
            f"managed={self.managed!r})"
        )

"""Zero-dependency native Python SDK (sync + async) for Marrow."""

from __future__ import annotations

from .async_client import AsyncMarrow
from .client import (
    DEFAULT_SOCKET,
    Marrow,
    resolve_cli_binary,
    resolve_daemon_binary,
    resolve_socket_path,
)
from .errors import ErrorCode, MarrowError
from .session import (
    AsyncCheckpoint,
    AsyncLeaseSession,
    AsyncSession,
    Checkpoint,
    LeaseSession,
    Session,
)
from .tools import (
    TOOL_CATALOG,
    TOOL_PROFILES,
    as_anthropic_tools,
    as_openai_tools,
    prepare_tool_call,
)

__version__ = "0.5.0"

__all__ = [
    "__version__",
    "DEFAULT_SOCKET",
    "ErrorCode",
    "MarrowError",
    "Marrow",
    "AsyncMarrow",
    "Session",
    "AsyncSession",
    "LeaseSession",
    "AsyncLeaseSession",
    "Checkpoint",
    "AsyncCheckpoint",
    "TOOL_CATALOG",
    "TOOL_PROFILES",
    "as_openai_tools",
    "as_anthropic_tools",
    "prepare_tool_call",
    "resolve_socket_path",
    "resolve_daemon_binary",
    "resolve_cli_binary",
]

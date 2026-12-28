"""Structured error types and JSON-RPC error codes for Marrow."""

from __future__ import annotations

from enum import IntEnum
from typing import Any


class ErrorCode(IntEnum):
    """Canonical Marrow JSON-RPC 2.0 error codes."""

    PARSE_ERROR = -32700
    INVALID_REQUEST = -32600
    METHOD_NOT_FOUND = -32601
    INVALID_PARAMS = -32602
    INTERNAL_ERROR = -32603
    VAULT_ERROR = -32001
    REPLAY_LOCKED = -32005
    IDEMPOTENCY_CONFLICT = -32009
    NETWORK_ERROR = -32010
    ELEMENT_NOT_FOUND = -32011
    ELEMENT_NOT_INTERACTABLE = -32012
    SCRIPT_ERROR = -32013
    SPECULATIVE_LIMIT = -32014
    SPECULATIVE_BLOCKED = -32015
    POLICY_BLOCKED = -32016
    APPROVAL_REQUIRED = -32017
    PROFILE_LEASED = -32018
    UNAUTHORIZED = -32019
    TIER3_ERROR = -32020
    AUTH_MINT_TIMEOUT = -32022
    CANCELLED = -32800


class MarrowError(Exception):
    """Structured error preserving JSON-RPC `code`, `message`, and `data`."""

    def __init__(
        self,
        code: int,
        message: str,
        data: Any = None,
        method: str | None = None,
    ) -> None:
        super().__init__(message or "Marrow RPC error")
        self.code: int = int(code)
        self.message: str = message or "Marrow RPC error"
        self.data: Any = data
        self.method: str | None = method

    @property
    def reason(self) -> str | None:
        if isinstance(self.data, dict):
            val = self.data.get("reason")
            return val if isinstance(val, str) else None
        return None

    @property
    def approval_token(self) -> str | None:
        if isinstance(self.data, dict):
            val = self.data.get("approval_token")
            return val if isinstance(val, str) else None
        return None

    @property
    def is_cancelled(self) -> bool:
        return self.code == ErrorCode.CANCELLED

    @property
    def is_idempotency_conflict(self) -> bool:
        return self.code == ErrorCode.IDEMPOTENCY_CONFLICT

    @property
    def is_speculative_blocked(self) -> bool:
        return self.code == ErrorCode.SPECULATIVE_BLOCKED

    @property
    def is_policy_blocked(self) -> bool:
        return self.code == ErrorCode.POLICY_BLOCKED

    @property
    def is_approval_required(self) -> bool:
        return self.code == ErrorCode.APPROVAL_REQUIRED

    @property
    def is_profile_leased(self) -> bool:
        return self.code == ErrorCode.PROFILE_LEASED

    @property
    def is_unauthorized(self) -> bool:
        return self.code == ErrorCode.UNAUTHORIZED

    def __repr__(self) -> str:
        return (
            f"MarrowError(code={self.code!r}, message={self.message!r}, "
            f"method={self.method!r})"
        )

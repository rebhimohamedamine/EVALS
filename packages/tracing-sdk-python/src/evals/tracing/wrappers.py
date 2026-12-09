from __future__ import annotations

import contextvars
import time
from datetime import datetime, timezone
from typing import Any, Callable, Optional, TypeVar

from .client import TokenUsage, TraceSession

_T = TypeVar("_T")
_current_session: contextvars.ContextVar[Optional[TraceSession]] = contextvars.ContextVar(
    "qwery_trace_session", default=None
)


def get_current_session() -> Optional[TraceSession]:
    return _current_session.get()


def require_current_session() -> TraceSession:
    session = get_current_session()
    if session is None:
        raise RuntimeError(
            "No active TraceSession. Pass session or use run_with_session(...)."
        )
    return session


def run_with_session(session: TraceSession, fn: Callable[[], _T]) -> _T:
    token = _current_session.set(session)
    try:
        return fn()
    finally:
        _current_session.reset(token)


def _resolve_session(session: Optional[TraceSession]) -> TraceSession:
    if session is not None:
        return session
    return require_current_session()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def traced_llm(
    llm_fn: Callable[..., Any],
    session: Optional[TraceSession] = None,
    *,
    name: str = "llm_call",
    extract_token_usage: Optional[Callable[[Any], Optional[TokenUsage]]] = None,
    extract_output: Optional[Callable[[Any], Any]] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> Callable[..., Any]:
    """Wrap an LLM callable so each invocation becomes an llm_call step."""

    def wrapper(*args: Any, **kwargs: Any) -> Any:
        active = _resolve_session(session)
        started = _now()
        start = time.perf_counter()
        try:
            result = llm_fn(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001
            active.add_llm_step(
                name=name,
                input={"args": args, "kwargs": kwargs},
                output=None,
                error=str(exc),
                latency_ms=0,
                started_at=started,
                ended_at=_now(),
                metadata=metadata,
            )
            raise
        ended = _now()
        latency_ms = int((time.perf_counter() - start) * 1000)
        active.add_llm_step(
            name=name,
            input={"args": args, "kwargs": kwargs} if kwargs else (args[0] if len(args) == 1 else args),
            output=extract_output(result) if extract_output else result,
            token_usage=extract_token_usage(result) if extract_token_usage else None,
            latency_ms=latency_ms,
            started_at=started,
            ended_at=ended,
            metadata=metadata,
        )
        return result

    return wrapper


def traced_retriever(
    retriever_fn: Callable[..., Any],
    session: Optional[TraceSession] = None,
    *,
    name: str = "retrieval",
    metadata: Optional[dict[str, Any]] = None,
) -> Callable[..., Any]:
    """Wrap a retriever callable so each invocation becomes a retrieval step."""

    def wrapper(*args: Any, **kwargs: Any) -> Any:
        active = _resolve_session(session)
        started = _now()
        start = time.perf_counter()
        try:
            result = retriever_fn(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001
            active.add_retrieval_step(
                name=name,
                input={"args": args, "kwargs": kwargs},
                output=None,
                error=str(exc),
                latency_ms=0,
                started_at=started,
                ended_at=_now(),
                metadata=metadata,
            )
            raise
        ended = _now()
        latency_ms = int((time.perf_counter() - start) * 1000)
        active.add_retrieval_step(
            name=name,
            input={"args": args, "kwargs": kwargs} if kwargs else (args[0] if len(args) == 1 else args),
            output=result,
            latency_ms=latency_ms,
            started_at=started,
            ended_at=ended,
            metadata=metadata,
        )
        return result

    return wrapper


def traced_tool(
    tool_fn: Callable[..., Any],
    session: Optional[TraceSession] = None,
    *,
    name: str,
    metadata: Optional[dict[str, Any]] = None,
) -> Callable[..., Any]:
    """Wrap a tool callable so each invocation becomes a tool_call step."""

    def wrapper(*args: Any, **kwargs: Any) -> Any:
        active = _resolve_session(session)
        started = _now()
        start = time.perf_counter()
        try:
            result = tool_fn(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001
            active.add_tool_step(
                name=name,
                input={"args": args, "kwargs": kwargs},
                output=None,
                error=str(exc),
                latency_ms=0,
                started_at=started,
                ended_at=_now(),
                metadata=metadata,
            )
            raise
        ended = _now()
        latency_ms = int((time.perf_counter() - start) * 1000)
        active.add_tool_step(
            name=name,
            input={"args": args, "kwargs": kwargs} if kwargs else (args[0] if len(args) == 1 else args),
            output=result,
            latency_ms=latency_ms,
            started_at=started,
            ended_at=ended,
            metadata=metadata,
        )
        return result

    return wrapper

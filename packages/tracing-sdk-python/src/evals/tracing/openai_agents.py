"""OpenAI Agents SDK adapter — TracingProcessor forwarder."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any, Optional

from .client import TraceSession
from .adapters_shared import resolve_session, safe_json


def instrument_openai_agents(
    session: Optional[TraceSession] = None,
    **metadata: Any,
) -> Any:
    """
    Register an OpenAI Agents ``TracingProcessor`` that mirrors spans onto
    the active evals TraceSession.

    Requires ``openai-agents`` (or ``agents``) to be installed.

    Example::

        from evals.tracing import instrument_openai_agents, run_with_session
        instrument_openai_agents()
        # then Runner.run(...) inside run_with_session(session, ...)
    """
    try:
        from agents.tracing import add_trace_processor
    except ImportError as exc:  # pragma: no cover
        raise ImportError(
            "instrument_openai_agents requires the OpenAI Agents SDK "
            "(`pip install openai-agents`)."
        ) from exc

    processor = _EvalsAgentsProcessor(session=session, metadata=metadata)
    add_trace_processor(processor)
    return processor


class _EvalsAgentsProcessor:
    """Duck-typed TracingProcessor — methods match Agents SDK processor API."""

    def __init__(
        self,
        *,
        session: Optional[TraceSession],
        metadata: dict[str, Any],
    ) -> None:
        self._session = session
        self._metadata = metadata
        self._spans: dict[str, dict[str, Any]] = {}

    def on_trace_start(self, trace: Any) -> None:
        return None

    def on_trace_end(self, trace: Any) -> None:
        return None

    def on_span_start(self, span: Any) -> None:
        span_id = str(getattr(span, "span_id", id(span)))
        self._spans[span_id] = {
            "started": datetime.now(timezone.utc),
            "start": time.perf_counter(),
            "span": span,
        }

    def on_span_end(self, span: Any) -> None:
        span_id = str(getattr(span, "span_id", id(span)))
        state = self._spans.pop(span_id, None)
        started = state["started"] if state else datetime.now(timezone.utc)
        start = state["start"] if state else time.perf_counter()
        latency_ms = int((time.perf_counter() - start) * 1000)
        span_data = getattr(span, "span_data", None) or span
        kind = _span_kind(span_data)
        name = (
            getattr(span_data, "name", None)
            or getattr(span_data, "model", None)
            or getattr(span, "name", None)
            or kind
        )
        error = getattr(span, "error", None)
        error_msg = str(error) if error else None
        try:
            session = resolve_session(self._session)
        except RuntimeError:
            return

        meta = {**self._metadata, "provider": "openai-agents", "span_kind": kind}
        if kind == "tool":
            session.add_tool_step(
                name=str(name),
                input=safe_json(getattr(span_data, "input", None)),
                output=safe_json(getattr(span_data, "output", None)),
                error=error_msg,
                latency_ms=latency_ms,
                started_at=started,
                ended_at=datetime.now(timezone.utc),
                metadata=meta,
            )
        else:
            session.add_llm_step(
                name=str(name),
                input=safe_json(
                    getattr(span_data, "input", None)
                    or getattr(span_data, "messages", None)
                ),
                output=safe_json(
                    getattr(span_data, "output", None)
                    or getattr(span_data, "response", None)
                ),
                error=error_msg,
                latency_ms=latency_ms,
                started_at=started,
                ended_at=datetime.now(timezone.utc),
                metadata=meta,
            )

    def force_flush(self) -> None:
        return None

    def shutdown(self) -> None:
        self._spans.clear()


def _span_kind(span_data: Any) -> str:
    type_name = type(span_data).__name__.lower()
    if "tool" in type_name or "function" in type_name:
        return "tool"
    if "generation" in type_name or "response" in type_name or "llm" in type_name:
        return "llm"
    explicit = getattr(span_data, "type", None) or getattr(span_data, "kind", None)
    if explicit:
        return str(explicit)
    return "llm"

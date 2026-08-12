"""LangChain / LangGraph callback handler for evals tracing."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID

from .client import TraceSession
from .adapters_shared import resolve_session, safe_json, token_usage_from_openai

try:
    from langchain_core.callbacks import BaseCallbackHandler
except ImportError:  # pragma: no cover
    class BaseCallbackHandler:  # type: ignore[no-redef]
        """Fallback when langchain-core is not installed."""

        pass


class EvalsCallbackHandler(BaseCallbackHandler):
    """
    One handler for LangChain and LangGraph (same callback protocol).

    Example::

        from evals.tracing import EvalsCallbackHandler
        handler = EvalsCallbackHandler(session=session)
        chain.invoke(inputs, config={"callbacks": [handler]})
    """

    def __init__(
        self,
        session: Optional[TraceSession] = None,
        **metadata: Any,
    ) -> None:
        super().__init__()
        self._session = session
        self._metadata = metadata
        self._runs: dict[str, dict[str, Any]] = {}

    @property
    def session(self) -> TraceSession:
        return resolve_session(self._session)

    def on_chat_model_start(
        self,
        serialized: dict[str, Any],
        messages: list[Any],
        *,
        run_id: UUID,
        **kwargs: Any,
    ) -> None:
        name = (
            kwargs.get("name")
            or (serialized or {}).get("name")
            or "chat_model"
        )
        self._runs[str(run_id)] = {
            "kind": "llm",
            "name": str(name),
            "input": safe_json(messages),
            "started": datetime.now(timezone.utc),
            "start": time.perf_counter(),
        }

    def on_llm_start(
        self,
        serialized: dict[str, Any],
        prompts: list[str],
        *,
        run_id: UUID,
        **kwargs: Any,
    ) -> None:
        name = kwargs.get("name") or (serialized or {}).get("name") or "llm"
        self._runs[str(run_id)] = {
            "kind": "llm",
            "name": str(name),
            "input": safe_json(prompts),
            "started": datetime.now(timezone.utc),
            "start": time.perf_counter(),
        }

    def on_llm_end(self, response: Any, *, run_id: UUID, **kwargs: Any) -> None:
        state = self._runs.pop(str(run_id), None)
        if not state or state["kind"] != "llm":
            return
        llm_output = getattr(response, "llm_output", None) or {}
        token_usage = llm_output.get("token_usage") or llm_output.get("usage")
        generations = getattr(response, "generations", None)
        self.session.add_llm_step(
            name=state["name"],
            input=state["input"],
            output=safe_json(generations if generations is not None else response),
            token_usage=token_usage_from_openai(token_usage)
            or _lc_token_usage(token_usage),
            latency_ms=int((time.perf_counter() - state["start"]) * 1000),
            started_at=state["started"],
            ended_at=datetime.now(timezone.utc),
            metadata={**self._metadata, "provider": "langchain"},
        )

    def on_llm_error(self, error: BaseException, *, run_id: UUID, **kwargs: Any) -> None:
        state = self._runs.pop(str(run_id), None)
        if not state or state["kind"] != "llm":
            return
        self.session.add_llm_step(
            name=state["name"],
            input=state["input"],
            output=None,
            error=str(error),
            latency_ms=int((time.perf_counter() - state["start"]) * 1000),
            started_at=state["started"],
            ended_at=datetime.now(timezone.utc),
            metadata={**self._metadata, "provider": "langchain"},
        )

    def on_tool_start(
        self,
        serialized: dict[str, Any],
        input_str: str,
        *,
        run_id: UUID,
        **kwargs: Any,
    ) -> None:
        name = kwargs.get("name") or (serialized or {}).get("name") or "tool"
        try:
            parsed: Any = json.loads(input_str)
        except Exception:  # noqa: BLE001
            parsed = input_str
        self._runs[str(run_id)] = {
            "kind": "tool",
            "name": str(name),
            "input": safe_json(parsed),
            "started": datetime.now(timezone.utc),
            "start": time.perf_counter(),
        }

    def on_tool_end(self, output: Any, *, run_id: UUID, **kwargs: Any) -> None:
        state = self._runs.pop(str(run_id), None)
        if not state or state["kind"] != "tool":
            return
        self.session.add_tool_step(
            name=state["name"],
            input=state["input"],
            output=safe_json(output),
            latency_ms=int((time.perf_counter() - state["start"]) * 1000),
            started_at=state["started"],
            ended_at=datetime.now(timezone.utc),
            metadata={**self._metadata, "provider": "langchain"},
        )

    def on_tool_error(self, error: BaseException, *, run_id: UUID, **kwargs: Any) -> None:
        state = self._runs.pop(str(run_id), None)
        if not state or state["kind"] != "tool":
            return
        self.session.add_tool_step(
            name=state["name"],
            input=state["input"],
            output=None,
            error=str(error),
            latency_ms=int((time.perf_counter() - state["start"]) * 1000),
            started_at=state["started"],
            ended_at=datetime.now(timezone.utc),
            metadata={**self._metadata, "provider": "langchain"},
        )


# LangGraph uses the same callback protocol.
EvalsLangGraphCallbackHandler = EvalsCallbackHandler


def _lc_token_usage(usage: Any):
    if not isinstance(usage, dict):
        return None
    prompt = usage.get("promptTokens") or usage.get("prompt_tokens") or 0
    completion = usage.get("completionTokens") or usage.get("completion_tokens") or 0
    total = usage.get("totalTokens") or usage.get("total_tokens") or (prompt + completion)
    if not prompt and not completion and not total:
        return None
    return {
        "promptTokens": int(prompt),
        "completionTokens": int(completion),
        "totalTokens": int(total),
    }

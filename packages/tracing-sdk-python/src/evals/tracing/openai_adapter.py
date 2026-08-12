"""OpenAI SDK adapter — explicit wrap, no monkeypatch."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any, Optional

from .client import TraceSession
from .adapters_shared import (
    extract_chat_text,
    resolve_session,
    safe_json,
    token_usage_from_openai,
)


def wrap_openai(client: Any, session: Optional[TraceSession] = None, **metadata: Any) -> Any:
    """
    Wrap an ``openai.OpenAI`` (or Azure) client so chat/completions/responses
    create calls become ``llm_call`` steps on the active TraceSession.

    Example::

        from openai import OpenAI
        from evals.tracing import wrap_openai, run_with_session

        client = wrap_openai(OpenAI())
        run_with_session(session, lambda: client.chat.completions.create(
            model="gpt-4o-mini", messages=[...]
        ))
    """

    return _OpenAIProxy(client, session=session, metadata=metadata)


class _OpenAIProxy:
    def __init__(
        self,
        target: Any,
        *,
        session: Optional[TraceSession],
        metadata: dict[str, Any],
        path: tuple[str, ...] = (),
    ) -> None:
        object.__setattr__(self, "_target", target)
        object.__setattr__(self, "_session", session)
        object.__setattr__(self, "_metadata", metadata)
        object.__setattr__(self, "_path", path)

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._target, name)
        next_path = self._path + (name,)
        if callable(value) and name == "create" and _is_create_path(next_path):
            return _wrap_create(
                value,
                session=self._session,
                metadata=self._metadata,
                path=next_path,
            )
        if _is_namespace(value):
            return _OpenAIProxy(
                value,
                session=self._session,
                metadata=self._metadata,
                path=next_path,
            )
        return value


def _is_namespace(value: Any) -> bool:
    if callable(value) or value is None:
        return False
    return any(
        hasattr(value, attr)
        for attr in ("create", "completions", "chat", "responses", "embeddings")
    )


def _is_create_path(path: tuple[str, ...]) -> bool:
    joined = ".".join(path)
    return joined.endswith(
        (
            "chat.completions.create",
            "completions.create",
            "responses.create",
        )
    )


def _wrap_create(
    original: Any,
    *,
    session: Optional[TraceSession],
    metadata: dict[str, Any],
    path: tuple[str, ...],
):
    def traced_create(*args: Any, **kwargs: Any) -> Any:
        active = resolve_session(session)
        model = kwargs.get("model") or metadata.get("name") or "openai"
        stream = bool(kwargs.get("stream"))
        started = datetime.now(timezone.utc)
        start = time.perf_counter()
        step_meta = {
            **metadata,
            "provider": "openai",
            "api": ".".join(path),
            "model": model,
            "stream": stream,
        }
        try:
            result = original(*args, **kwargs)
        except Exception as exc:  # noqa: BLE001
            active.add_llm_step(
                name=str(model),
                input=safe_json(kwargs or (args[0] if args else {})),
                output=None,
                error=str(exc),
                latency_ms=int((time.perf_counter() - start) * 1000),
                started_at=started,
                ended_at=datetime.now(timezone.utc),
                metadata=step_meta,
            )
            raise

        if stream:
            return _StreamWrapper(
                result,
                session=active,
                name=str(model),
                input_payload=safe_json(kwargs),
                started=started,
                start=start,
                metadata=step_meta,
            )

        usage = getattr(result, "usage", None)
        if usage is None and isinstance(result, dict):
            usage = result.get("usage")
        active.add_llm_step(
            name=str(model),
            input=safe_json(kwargs),
            output=extract_chat_text(result),
            token_usage=token_usage_from_openai(usage),
            latency_ms=int((time.perf_counter() - start) * 1000),
            started_at=started,
            ended_at=datetime.now(timezone.utc),
            metadata=step_meta,
        )
        return result

    return traced_create


class _StreamWrapper:
    def __init__(
        self,
        stream: Any,
        *,
        session: TraceSession,
        name: str,
        input_payload: Any,
        started: datetime,
        start: float,
        metadata: dict[str, Any],
    ) -> None:
        self._stream = stream
        self._session = session
        self._name = name
        self._input = input_payload
        self._started = started
        self._start = start
        self._metadata = metadata
        self._chunks: list[Any] = []
        self._usage: Any = None
        self._recorded = False

    def __iter__(self):
        try:
            for chunk in self._stream:
                self._ingest(chunk)
                yield chunk
            self._record()
        except Exception as exc:  # noqa: BLE001
            self._record(error=str(exc))
            raise

    def __aiter__(self):
        return self._aiter()

    async def _aiter(self):
        try:
            async for chunk in self._stream:
                self._ingest(chunk)
                yield chunk
            self._record()
        except Exception as exc:  # noqa: BLE001
            self._record(error=str(exc))
            raise

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)

    def _ingest(self, chunk: Any) -> None:
        usage = getattr(chunk, "usage", None)
        if usage is None and isinstance(chunk, dict):
            usage = chunk.get("usage")
        if usage is not None:
            self._usage = usage
        choices = getattr(chunk, "choices", None)
        if choices is None and isinstance(chunk, dict):
            choices = chunk.get("choices")
        if choices:
            first = choices[0]
            delta = getattr(first, "delta", None)
            if delta is None and isinstance(first, dict):
                delta = first.get("delta")
            content = getattr(delta, "content", None) if delta is not None else None
            if content is None and isinstance(delta, dict):
                content = delta.get("content")
            if content:
                self._chunks.append(content)

    def _record(self, error: Optional[str] = None) -> None:
        if self._recorded:
            return
        self._recorded = True
        self._session.add_llm_step(
            name=self._name,
            input=self._input,
            output=None if error else ("".join(self._chunks) if self._chunks else None),
            error=error,
            token_usage=token_usage_from_openai(self._usage),
            latency_ms=int((time.perf_counter() - self._start) * 1000),
            started_at=self._started,
            ended_at=datetime.now(timezone.utc),
            metadata=self._metadata,
        )

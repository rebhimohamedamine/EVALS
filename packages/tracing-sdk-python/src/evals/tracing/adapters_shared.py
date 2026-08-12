from __future__ import annotations

from typing import Any, Optional

from .client import TokenUsage, TraceSession
from .wrappers import _resolve_session


def safe_json(value: Any, *, max_text: int = 12000, _depth: int = 0) -> Any:
    from .client import safe_json as _safe

    return _safe(value, max_text=max_text, _depth=_depth)


def token_usage_from_openai(usage: Any) -> Optional[TokenUsage]:
    if usage is None:
        return None
    if isinstance(usage, dict):
        data = usage
    else:
        data = {
            "prompt_tokens": getattr(usage, "prompt_tokens", None),
            "completion_tokens": getattr(usage, "completion_tokens", None),
            "total_tokens": getattr(usage, "total_tokens", None),
            "input_tokens": getattr(usage, "input_tokens", None),
            "output_tokens": getattr(usage, "output_tokens", None),
        }
    prompt = data.get("prompt_tokens")
    if prompt is None:
        prompt = data.get("input_tokens")
    completion = data.get("completion_tokens")
    if completion is None:
        completion = data.get("output_tokens")
    if prompt is None and completion is None:
        return None
    prompt_tokens = int(prompt or 0)
    completion_tokens = int(completion or 0)
    total = data.get("total_tokens")
    total_tokens = int(total) if total is not None else prompt_tokens + completion_tokens
    return {
        "promptTokens": prompt_tokens,
        "completionTokens": completion_tokens,
        "totalTokens": total_tokens,
    }


def extract_chat_text(response: Any) -> Any:
    choices = getattr(response, "choices", None)
    if not choices and isinstance(response, dict):
        choices = response.get("choices")
    if not choices:
        return safe_json(response)
    first = choices[0]
    message = getattr(first, "message", None)
    if message is None and isinstance(first, dict):
        message = first.get("message")
    if message is not None:
        content = getattr(message, "content", None)
        if content is None and isinstance(message, dict):
            content = message.get("content")
        if content is not None:
            return safe_json(content)
    text = getattr(first, "text", None)
    if text is None and isinstance(first, dict):
        text = first.get("text")
    if text is not None:
        return safe_json(text)
    return safe_json(response)


def resolve_session(session: Optional[TraceSession]) -> TraceSession:
    return _resolve_session(session)

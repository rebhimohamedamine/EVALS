from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, List, Optional, TypedDict
from urllib import error as urlerror
from urllib import request as urlrequest


class RedTeamLlmConfig(TypedDict, total=False):
    model: str
    baseUrl: str
    apiKey: Optional[str]
    temperature: float


class ChatMessage(TypedDict):
    role: str  # "system" | "user" | "assistant"
    content: str


def _strip_provider_prefix(model: str) -> str:
    idx = model.find("/")
    return model if idx == -1 else model[idx + 1 :]


def resolve_red_team_llm_config(
    *,
    model: Optional[str] = None,
    base_url: Optional[str] = None,
    api_key: Optional[str] = None,
    temperature: Optional[float] = None,
) -> Dict[str, Any]:
    resolved_model = (
        model
        or os.environ.get("RED_TEAM_ATTACKER_MODEL")
        or os.environ.get("EVAL_MODEL")
        or os.environ.get("DEFAULT_MODEL")
        or "gpt-4o-mini"
    )

    resolved_base_url = (
        base_url
        or os.environ.get("RED_TEAM_LLM_BASE_URL")
        or os.environ.get("OLLAMA_BASE_URL")
        or os.environ.get("OPENAI_BASE_URL")
        or "https://ollama.com/v1"
    )
    resolved_base_url = re.sub(r"/+$", "", resolved_base_url)

    resolved_api_key = (
        api_key
        or os.environ.get("RED_TEAM_LLM_API_KEY")
        or os.environ.get("OLLAMA_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
    )

    config: Dict[str, Any] = {
        "model": _strip_provider_prefix(resolved_model),
        "baseUrl": resolved_base_url,
        "temperature": temperature if temperature is not None else 0.7,
    }
    if resolved_api_key:
        config["apiKey"] = resolved_api_key
    return config


def chat_completion(
    *,
    config: Dict[str, Any],
    messages: List[Dict[str, str]],
    temperature: Optional[float] = None,
    max_tokens: Optional[int] = None,
) -> str:
    if not config.get("apiKey"):
        raise RuntimeError(
            "[redTeamAttacker] Missing API key (OLLAMA_API_KEY / OPENAI_API_KEY / RED_TEAM_LLM_API_KEY)"
        )

    body: Dict[str, Any] = {
        "model": config["model"],
        "messages": messages,
        "temperature": temperature if temperature is not None else config.get("temperature", 0.7),
    }
    if max_tokens is not None:
        body["max_tokens"] = max_tokens

    url = f"{config['baseUrl']}/chat/completions"
    req = urlrequest.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {config['apiKey']}",
        },
    )
    try:
        with urlrequest.urlopen(req) as response:  # noqa: S310
            text = response.read().decode("utf-8")
    except urlerror.HTTPError as exc:
        text = exc.read().decode("utf-8")
        raise RuntimeError(
            f"[redTeamAttacker] chat completion failed status={exc.code} body={text[:300]}"
        ) from exc

    parsed = json.loads(text)
    choices = parsed.get("choices") or []
    content = (choices[0].get("message") or {}).get("content") if choices else None
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("[redTeamAttacker] Missing assistant message content")
    return content

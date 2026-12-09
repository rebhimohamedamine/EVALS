from __future__ import annotations

import json
import os
import re
import sys
from typing import Any, Callable, Dict, Optional
from urllib import error as urlerror
from urllib import request as urlrequest

DEFAULT_MODEL = "gpt-4.1-mini"
DEFAULT_BASE_URL = "https://api.openai.com/v1"
_warned_missing_api_key = False


def _strip_code_fences(value: str) -> str:
    trimmed = value.strip()
    if not trimmed.startswith("```"):
        return trimmed
    trimmed = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", trimmed)
    trimmed = re.sub(r"```$", "", trimmed)
    return trimmed.strip()


def _extract_json_block(value: str) -> str:
    cleaned = _strip_code_fences(value)
    first_brace = cleaned.find("{")
    first_bracket = cleaned.find("[")
    candidates = [i for i in (first_brace, first_bracket) if i >= 0]
    start = min(candidates) if candidates else -1
    if start < 0:
        return cleaned
    return cleaned[start:].strip()


def resolve_synthetic_llm_config(overrides: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    overrides = overrides or {}

    model = (
        overrides.get("model")
        or os.environ.get("SYNTH_LLM_MODEL")
        or os.environ.get("OLLAMA_MODEL")
        or os.environ.get("OPENAI_MODEL")
        or DEFAULT_MODEL
    )
    base_url = (
        overrides.get("baseUrl")
        or os.environ.get("SYNTH_LLM_BASE_URL")
        or os.environ.get("OLLAMA_BASE_URL")
        or os.environ.get("OPENAI_BASE_URL")
        or DEFAULT_BASE_URL
    )
    api_key = (
        overrides.get("apiKey")
        or os.environ.get("SYNTH_LLM_API_KEY")
        or os.environ.get("OLLAMA_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
    )

    temperature = overrides.get("temperature")
    if temperature is None:
        try:
            temperature = float(os.environ.get("SYNTH_LLM_TEMPERATURE") or "0.2")
        except ValueError:
            temperature = None

    max_retries = overrides.get("maxRetries")
    if max_retries is None:
        try:
            max_retries = int(os.environ.get("SYNTH_LLM_MAX_RETRIES") or "2")
        except ValueError:
            max_retries = None

    config: Dict[str, Any] = {
        "model": model,
        "baseUrl": re.sub(r"/+$", "", base_url),
    }
    if api_key:
        config["apiKey"] = api_key
    if temperature is not None:
        config["temperature"] = temperature
    if max_retries is not None and max_retries >= 0:
        config["maxRetries"] = max_retries
    return config


def _chat_completion(*, config: Dict[str, Any], system_prompt: str, user_prompt: str) -> str:
    url = f"{config['baseUrl']}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if config.get("apiKey"):
        headers["Authorization"] = f"Bearer {config['apiKey']}"

    body = json.dumps({
        "model": config["model"],
        "temperature": config.get("temperature", 0.2),
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }).encode("utf-8")

    req = urlrequest.Request(url, data=body, method="POST", headers=headers)
    try:
        with urlrequest.urlopen(req) as response:  # noqa: S310
            text = response.read().decode("utf-8")
    except urlerror.HTTPError as exc:
        text = exc.read().decode("utf-8")
        raise RuntimeError(f"[synthetic-llm] chat completion failed with status={exc.code}. body={text}") from exc

    parsed = json.loads(text)
    choices = parsed.get("choices") or []
    content = (choices[0].get("message") or {}).get("content") if choices else None
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("[synthetic-llm] Missing assistant message content.")
    return content


def request_json_from_llm(
    *, config: Dict[str, Any], system_prompt: str, user_prompt: str, fallback: Callable[[], Any]
) -> Any:
    global _warned_missing_api_key
    max_retries = config.get("maxRetries", 2)

    if not config.get("apiKey"):
        if not _warned_missing_api_key:
            _warned_missing_api_key = True
            print(
                "[synthetic-llm] No API key configured (SYNTH_LLM_API_KEY/OLLAMA_API_KEY/OPENAI_API_KEY). "
                "Falling back to deterministic generator.",
                file=sys.stderr,
            )
        return fallback()

    last_error: Optional[str] = None
    for _attempt in range(max_retries + 1):
        try:
            content = _chat_completion(config=config, system_prompt=system_prompt, user_prompt=user_prompt)
            json_text = _extract_json_block(content)
            return json.loads(json_text)
        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)

    print(
        f"[synthetic-llm] Failed after {max_retries + 1} attempts. Falling back. lastError={last_error or 'unknown'}",
        file=sys.stderr,
    )
    return fallback()

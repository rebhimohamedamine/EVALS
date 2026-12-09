from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
import queue
import re
import threading
import time
from typing import Any, Callable, Dict, List, Literal, Optional, TypedDict
from urllib import error as urlerror
from urllib import parse, request

StepType = Literal["llm_call", "tool_call", "retrieval", "reasoning", "custom"]
ArtifactType = Literal["table", "chart", "image", "sql", "text"]
ArtifactEncoding = Literal["utf8", "base64"]

_SECRET_RE = re.compile(r"(api[_-]?key|authorization|token|password|secret)", re.I)
_MAX_TEXT = 12000


class TokenUsage(TypedDict):
    promptTokens: int
    completionTokens: int
    totalTokens: int


class TraceArtifact(TypedDict):
    name: str
    type: ArtifactType
    mimeType: str
    data: str
    encoding: ArtifactEncoding


class AddStepPayload(TypedDict, total=False):
    id: str
    parentId: Optional[str]
    type: StepType
    name: str
    input: Any
    output: Any
    error: Optional[str]
    latencyMs: int
    tokenUsage: Optional[TokenUsage]
    metadata: Dict[str, Any]
    artifacts: List[TraceArtifact]
    startedAt: datetime
    endedAt: datetime


@dataclass(frozen=True)
class TracingSdkConfig:
    base_url: str
    api_key: str
    project_id: Optional[str] = None
    max_queue_size: int = 50
    flush_interval_ms: int = 2000
    max_retries: int = 3
    retry_base_delay_ms: int = 200
    fail_silently: bool = True


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def to_iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def safe_json(value: Any, *, max_text: int = _MAX_TEXT, _depth: int = 0) -> Any:
    if _depth > 8:
        return "<truncated: max depth>"
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, str):
        if len(value) > max_text:
            return value[:max_text] + f"... <truncated {len(value) - max_text} chars>"
        return value
    if isinstance(value, datetime):
        return to_iso(value)
    if isinstance(value, dict):
        out: Dict[str, Any] = {}
        for key, item in value.items():
            key_s = str(key)
            out[key_s] = "<redacted>" if _SECRET_RE.search(key_s) else safe_json(
                item, max_text=max_text, _depth=_depth + 1
            )
        return out
    if isinstance(value, (list, tuple, set)):
        return [safe_json(item, max_text=max_text, _depth=_depth + 1) for item in list(value)[:200]]
    try:
        return str(value)
    except Exception:  # noqa: BLE001
        return f"<unserializable {type(value).__name__}>"


class _FlushWorker:
    def __init__(self, *, max_queue_size: int, flush_interval_ms: int,
                 max_retries: int, retry_base_delay_ms: int, fail_silently: bool):
        self._queue: "queue.Queue[Callable[[], None]]" = queue.Queue(maxsize=max_queue_size)
        self._max_retries = max_retries
        self._retry_base_delay_ms = retry_base_delay_ms
        self._fail_silently = fail_silently
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._flush_interval_s = flush_interval_ms / 1000
        self._started = False

    def start(self) -> None:
        if not self._started:
            self._started = True
            self._thread.start()

    def enqueue(self, op: Callable[[], None]) -> None:
        try:
            self._queue.put_nowait(op)
        except queue.Full:
            if not self._fail_silently:
                raise
        self._wake.set()

    def flush(self) -> None:
        self._queue.join()

    def shutdown(self) -> None:
        self.flush()
        self._stop.set()
        self._wake.set()
        if self._started:
            self._thread.join(timeout=2)

    def _run(self) -> None:
        while not self._stop.is_set() or not self._queue.empty():
            self._wake.wait(self._flush_interval_s)
            self._wake.clear()
            while True:
                try:
                    op = self._queue.get_nowait()
                except queue.Empty:
                    break
                try:
                    self._run_with_retry(op)
                finally:
                    self._queue.task_done()

    def _run_with_retry(self, op: Callable[[], None]) -> None:
        last_error: Optional[BaseException] = None
        for attempt in range(self._max_retries + 1):
            try:
                op()
                return
            except BaseException as exc:  # noqa: BLE001
                last_error = exc
                if attempt >= self._max_retries:
                    break
                time.sleep((self._retry_base_delay_ms / 1000) * (2 ** attempt))
        if last_error and not self._fail_silently:
            raise last_error


class QweryTracingClient:
    def __init__(self, base_url: str, api_key: str, project_id: Optional[str] = None,
                 fail_silently: bool = True):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.project_id = project_id
        self.fail_silently = fail_silently

    def create_trace(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._post("/traces", payload)

    def add_step(self, trace_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._post(f"/traces/{trace_id}/steps", payload)

    def complete_trace(self, trace_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._post(f"/traces/{trace_id}/complete", payload)

    def fail_trace(self, trace_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._post(f"/traces/{trace_id}/fail", payload)

    def start_trace(self, input: Any, *, project_id: Optional[str] = None,
                    agent_version: str = "python-agent",
                    model_name: str = "unknown",
                    conversation_id: Optional[str] = None,
                    metadata: Optional[Dict[str, Any]] = None) -> "TraceSession":
        trace_project_id = project_id or self.project_id
        if not trace_project_id:
            raise ValueError("project_id is required")
        payload = {
            "projectId": trace_project_id,
            "agentVersion": agent_version,
            "modelName": model_name,
            "input": safe_json(input),
            "metadata": safe_json(metadata or {}),
        }
        if conversation_id:
            payload["conversationId"] = conversation_id
        trace = self.create_trace(payload)
        trace_id = trace.get("id") if isinstance(trace, dict) else None
        return TraceSession(client=self, trace_id=str(trace_id) if trace_id else "noop")

    def list_traces(
        self,
        *,
        limit: Optional[int] = None,
        project_id: Optional[str] = None,
        conversation_id: Optional[str] = None,
        status: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        params: Dict[str, str] = {}
        if limit:
            params["limit"] = str(limit)
        if project_id:
            params["projectId"] = project_id
        if conversation_id:
            params["conversationId"] = conversation_id
        if status:
            params["status"] = status
        query = f"?{parse.urlencode(params)}" if params else ""
        return self._get(f"/traces{query}")

    def flush(self) -> None:
        return None

    def shutdown(self) -> None:
        return None

    def _get(self, path: str) -> Any:
        url = f"{self.base_url}{path}"
        req = request.Request(
            url,
            method="GET",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Accept": "application/json",
            },
        )
        with request.urlopen(req, timeout=10) as response:  # noqa: S310 - user supplied URL
            raw = response.read().decode("utf-8") or "null"
            return json.loads(raw)

    def _post(self, path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        body = json.dumps(_serialize_payload(payload), separators=(",", ":")).encode("utf-8")
        req = request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        try:
            with request.urlopen(req, timeout=10) as response:  # noqa: S310 - user supplied URL
                raw = response.read().decode("utf-8") or "{}"
                return json.loads(raw)
        except (OSError, urlerror.URLError, urlerror.HTTPError, json.JSONDecodeError):
            if self.fail_silently:
                return {}
            raise


class TraceSession:
    def __init__(self, *, client: QweryTracingClient, trace_id: str,
                 worker: Optional[_FlushWorker] = None):
        self._client = client
        self._trace_id = trace_id
        self._worker = worker

    @property
    def id(self) -> str:
        return self._trace_id

    def add_step(self, payload: AddStepPayload) -> None:
        started_at = payload.get("startedAt") or utc_now()
        ended_at = payload.get("endedAt") or utc_now()
        latency_ms = int(payload.get("latencyMs", max(0, (ended_at - started_at).total_seconds() * 1000)))
        body = {
            "parentId": payload.get("parentId"),
            "type": payload["type"],
            "name": payload["name"],
            "input": safe_json(payload.get("input")),
            "output": safe_json(payload.get("output")),
            "error": payload.get("error"),
            "latencyMs": latency_ms,
            "tokenUsage": payload.get("tokenUsage"),
            "metadata": safe_json(payload.get("metadata") or {}),
            "artifacts": safe_json(payload.get("artifacts") or []),
            "startedAt": started_at,
            "endedAt": ended_at,
        }
        if "id" in payload:
            body["id"] = payload["id"]
        self._enqueue(lambda: self._client.add_step(self._trace_id, body))

    def add_llm_step(self, *, name: str, input: Any, output: Any,
                     latency_ms: Optional[int] = None,
                     started_at: Optional[datetime] = None,
                     ended_at: Optional[datetime] = None,
                     token_usage: Optional[TokenUsage] = None,
                     error: Optional[str] = None,
                     metadata: Optional[Dict[str, Any]] = None) -> None:
        self._add_typed_step("llm_call", name, input, output, latency_ms,
                             started_at, ended_at, error, metadata, token_usage)

    def add_tool_step(self, *, name: str, input: Any = None, output: Any = None,
                      latency_ms: Optional[int] = None,
                      started_at: Optional[datetime] = None,
                      ended_at: Optional[datetime] = None,
                      error: Optional[str] = None,
                      metadata: Optional[Dict[str, Any]] = None,
                      artifacts: Optional[List[TraceArtifact]] = None,
                      id: Optional[str] = None,
                      parent_id: Optional[str] = None) -> None:
        payload: AddStepPayload = {
            "type": "tool_call",
            "name": name,
            "input": input,
            "output": output,
            "error": error,
            "startedAt": started_at or utc_now(),
            "endedAt": ended_at or utc_now(),
            "metadata": metadata or {},
            "artifacts": artifacts or [],
            "parentId": parent_id,
        }
        if latency_ms is not None:
            payload["latencyMs"] = latency_ms
        if id is not None:
            payload["id"] = id
        self.add_step(payload)

    def add_retrieval_step(self, *, name: str, input: Any = None, output: Any = None,
                           latency_ms: Optional[int] = None,
                           started_at: Optional[datetime] = None,
                           ended_at: Optional[datetime] = None,
                           error: Optional[str] = None,
                           metadata: Optional[Dict[str, Any]] = None) -> None:
        self._add_typed_step("retrieval", name, input, output, latency_ms,
                             started_at, ended_at, error, metadata)

    def complete(self, output: Any = None, metadata: Optional[Dict[str, Any]] = None) -> None:
        self._enqueue(lambda: self._client.complete_trace(
            self._trace_id,
            {"output": safe_json(output), "metadata": safe_json(metadata or {})},
        ))

    def fail(self, error: str, metadata: Optional[Dict[str, Any]] = None) -> None:
        self._enqueue(lambda: self._client.fail_trace(
            self._trace_id,
            {"error": str(error), "metadata": safe_json(metadata or {})},
        ))

    def flush(self) -> None:
        if self._worker:
            self._worker.flush()

    def shutdown(self) -> None:
        if self._worker:
            self._worker.shutdown()

    def _add_typed_step(self, step_type: StepType, name: str, input: Any, output: Any,
                        latency_ms: Optional[int], started_at: Optional[datetime],
                        ended_at: Optional[datetime], error: Optional[str],
                        metadata: Optional[Dict[str, Any]],
                        token_usage: Optional[TokenUsage] = None,
                        id: Optional[str] = None,
                        parent_id: Optional[str] = None) -> None:
        payload: AddStepPayload = {
            "type": step_type,
            "name": name,
            "input": input,
            "output": output,
            "error": error,
            "tokenUsage": token_usage,
            "startedAt": started_at or utc_now(),
            "endedAt": ended_at or utc_now(),
            "metadata": metadata or {},
            "parentId": parent_id,
        }
        if latency_ms is not None:
            payload["latencyMs"] = latency_ms
        if id is not None:
            payload["id"] = id
        self.add_step(payload)

    def _enqueue(self, op: Callable[[], Any]) -> None:
        if self._trace_id == "noop":
            return
        if self._worker:
            self._worker.enqueue(lambda: op() and None)
        else:
            op()


class TracingSdk:
    def __init__(self, config: TracingSdkConfig):
        self._config = config
        self._client = QweryTracingClient(
            config.base_url,
            config.api_key,
            project_id=config.project_id,
            fail_silently=config.fail_silently,
        )
        self._worker = _FlushWorker(
            max_queue_size=config.max_queue_size,
            flush_interval_ms=config.flush_interval_ms,
            max_retries=config.max_retries,
            retry_base_delay_ms=config.retry_base_delay_ms,
            fail_silently=config.fail_silently,
        )
        self._worker.start()

    def start_trace(self, input: Any, *, project_id: Optional[str] = None,
                    agent_version: str = "python-agent",
                    model_name: str = "unknown",
                    conversation_id: Optional[str] = None,
                    metadata: Optional[Dict[str, Any]] = None) -> TraceSession:
        session = self._client.start_trace(
            input,
            project_id=project_id,
            agent_version=agent_version,
            model_name=model_name,
            conversation_id=conversation_id,
            metadata=metadata,
        )
        return TraceSession(client=self._client, trace_id=session.id, worker=self._worker)

    def flush(self) -> None:
        self._worker.flush()

    def shutdown(self) -> None:
        self._worker.shutdown()


def trace_config_from_env() -> Optional[TracingSdkConfig]:
    base_url = os.environ.get("EVAL_BASE_URL") or "http://localhost:4097"
    api_key = (os.environ.get("EVAL_API_KEY") or "").strip()
    project_id = os.environ.get("EVAL_PROJECT_ID")
    if not api_key:
        return None
    return TracingSdkConfig(base_url=base_url, api_key=api_key, project_id=project_id)


def _serialize_payload(payload: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, value in payload.items():
        if isinstance(value, datetime):
            out[key] = to_iso(value)
        elif key == "tokenUsage":
            # Numeric counts, not secrets: safe_json would redact promptTokens & co.
            out[key] = value
        else:
            out[key] = safe_json(value)
    return out

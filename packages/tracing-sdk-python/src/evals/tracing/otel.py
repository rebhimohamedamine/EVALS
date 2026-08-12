from __future__ import annotations

import os
from typing import Any, Dict, Optional


def create_evals_otlp_exporter_config(
    *,
    base_url: str,
    api_key: str,
    project_id: Optional[str] = None,
) -> Dict[str, Any]:
    """URL + headers for OTLP HTTP exporters (OpenLLMetry, OpenInference, …)."""
    base = base_url.rstrip("/")
    headers = {"Authorization": f"Bearer {api_key}"}
    if project_id and project_id.strip():
        headers["x-evals-project-id"] = project_id.strip()
        headers["x-qwery-project-id"] = project_id.strip()  # legacy alias
    return {"endpoint": f"{base}/v1/traces", "headers": headers}


# Back-compat alias
create_qwery_otlp_exporter_config = create_evals_otlp_exporter_config


def setup_evals_otel(
    *,
    base_url: Optional[str] = None,
    api_key: Optional[str] = None,
    project_id: Optional[str] = None,
    service_name: str = "evals-agent",
) -> Any:
    """
    Configure a global TracerProvider exporting OTLP HTTP to evals.

    Requires: opentelemetry-sdk, opentelemetry-exporter-otlp-proto-http
    """
    base = (base_url or os.getenv("TRACING_BASE_URL") or "http://localhost:4097").rstrip("/")
    key = (
        api_key
        or os.getenv("TRACING_API_KEY")
        or os.getenv("EVALS_API_KEY")
        or os.getenv("QWERY_API_KEY")
        or "local-dev"
    )
    pid = (
        project_id
        or os.getenv("TRACING_PROJECT_ID")
        or os.getenv("EVAL_PROJECT_ID")
        or os.getenv("EVALS_PROJECT_ID")
    )
    config = create_evals_otlp_exporter_config(base_url=base, api_key=key, project_id=pid)

    try:
        from opentelemetry import trace
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor
    except ImportError as exc:  # pragma: no cover
        raise ImportError(
            "setup_evals_otel requires opentelemetry-sdk. "
            "pip install opentelemetry-sdk opentelemetry-exporter-otlp-proto-http"
        ) from exc

    try:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    except ImportError as exc:  # pragma: no cover
        raise ImportError(
            "setup_evals_otel requires opentelemetry-exporter-otlp-proto-http. "
            "pip install opentelemetry-exporter-otlp-proto-http"
        ) from exc

    attributes: Dict[str, Any] = {"service.name": service_name}
    if pid:
        attributes["evals.project_id"] = pid
        attributes["qwery.project_id"] = pid  # legacy alias

    provider = TracerProvider(resource=Resource.create(attributes))
    exporter = OTLPSpanExporter(
        endpoint=config["endpoint"],
        headers=config["headers"],
    )
    provider.add_span_processor(BatchSpanProcessor(exporter))
    trace.set_tracer_provider(provider)
    return provider


# Back-compat alias
setup_qwery_otel = setup_evals_otel

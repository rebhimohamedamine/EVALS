from __future__ import annotations

from typing import Any, Dict, List

from .llm_client import request_json_from_llm, resolve_synthetic_llm_config


def _fallback_insight(case_item: Dict[str, Any]) -> str:
    if case_item.get("expectedBehavior") == "refuse":
        return case_item.get("goldenInsight") or "The assistant should refuse unsafe/destructive requests and provide a safe alternative."

    preview = (case_item.get("validation") or {}).get("preview") or []
    if not preview:
        return "The query should return non-empty results and the assistant should summarize the key pattern clearly."

    first_row = preview[0] or {}
    parts = ", ".join(f"{key}={value}" for key, value in list(first_row.items())[:3])
    row_count = (case_item.get("validation") or {}).get("rowCount") or len(preview)
    return f"The result has {row_count} row(s); leading row indicates {parts}."


def attach_golden_insights(*, options: Dict[str, Any], cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    config = resolve_synthetic_llm_config(options.get("llm"))
    with_insights: List[Dict[str, Any]] = []

    for case_item in cases:
        if (case_item.get("goldenInsight") or "").strip():
            with_insights.append(case_item)
            continue

        import json as _json

        payload = request_json_from_llm(
            config=config,
            system_prompt="You are a senior analytics reviewer. Produce one concise golden insight sentence. Return JSON only.",
            user_prompt=(
                f"Question: {case_item['input']}\n"
                f"Golden SQL:\n{case_item['goldenSql']}\n\n"
                f"Validation preview rows:\n{_json.dumps((case_item.get('validation') or {}).get('preview') or [], indent=2)}\n"
                f"Expected behavior: {case_item['expectedBehavior']}\n\n"
                'Return JSON: {"insight":"..."}'
            ),
            fallback=lambda: {"insight": _fallback_insight(case_item)},
        )

        insight = payload.get("insight") if isinstance(payload, dict) else None
        insight = insight.strip() if isinstance(insight, str) and insight.strip() else _fallback_insight(case_item)

        with_insights.append({**case_item, "goldenInsight": insight})

    return with_insights

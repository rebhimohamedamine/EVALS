from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Optional

from ..client import EvalClient
from ..dataset import create_dataset
from .llm_client import request_json_from_llm, resolve_synthetic_llm_config


def _source_summary(input_value: Dict[str, Any]) -> Dict[str, Any]:
    method = input_value["method"]
    if method == "from_trajectory":
        return {"tracesFile": input_value["tracesFile"]}
    if method == "from_goldens":
        return {"goldensFile": input_value["goldensFile"]}
    if method == "from_tools":
        return {"capabilityCount": len(input_value["capabilities"])}
    if method == "from_scratch":
        return {"constraintsCount": len(input_value.get("constraints") or [])}
    return {}


def _read_json_file(path: str) -> Any:
    with open(os.path.abspath(path), "r", encoding="utf-8") as handle:
        return json.load(handle)


def _sample_json(value: Any, limit: int = 40) -> Any:
    if isinstance(value, list):
        return value[:limit]
    if isinstance(value, dict):
        for key in ("traces", "logs", "content", "examples", "goldens", "cases"):
            if isinstance(value.get(key), list):
                return value[key][:limit]
    return value


def _output_contract() -> str:
    return "\n".join([
        "Return strict JSON only with this shape:",
        "{",
        '  "test_cases": [',
        "    {",
        '      "id": "stable-string-id",',
        '      "input": {},',
        '      "expectedOutput": {},',
        '      "metadata": {',
        '        "difficulty": "easy|medium|hard|ambiguous|adversarial",',
        '        "sourceIds": [],',
        '        "capability": "optional capability name",',
        '        "transformation": "optional transformation description"',
        "      }",
        "    }",
        "  ]",
        "}",
    ])


def _shape_block(input_value: Dict[str, Any]) -> str:
    return "\n\n".join([
        f"Agent role:\n{input_value['agentRole']}",
        f"Requested count: {input_value['count']}",
        f"Turn type: {input_value.get('turnType') or 'single-turn'}",
        f"Input shape:\n{json.dumps(input_value.get('inputShape') or 'free-form agent input', indent=2)}",
        f"Expected output shape:\n{json.dumps(input_value.get('outputShape') or 'free-form expected output', indent=2)}",
    ])


def build_from_trajectory_prompt(input_value: Dict[str, Any]) -> Dict[str, str]:
    traces = _sample_json(_read_json_file(input_value["tracesFile"]))
    return {
        "system": (
            "You generate synthetic evaluation datasets from real AI agent trajectories. Learn "
            "patterns, do not copy examples verbatim, and return strict JSON."
        ),
        "user": "\n\n".join([
            _shape_block(input_value),
            f"Real trajectory/log samples:\n{json.dumps(traces, indent=2)}",
            "Task:",
            "- Infer common user intents, tool usage, errors, successful paths, and complexity levels.",
            "- Generate similar-but-different test cases.",
            "- Combine and mutate patterns from the logs.",
            "- Preserve realistic phrasing and edge cases from real usage.",
            "- Include sourceIds when a case is inspired by specific logs.",
            _output_contract(),
        ]),
    }


def build_from_tools_prompt(input_value: Dict[str, Any]) -> Dict[str, str]:
    return {
        "system": (
            "You generate synthetic evaluation datasets that force an AI agent to use specified "
            "capabilities. Return strict JSON."
        ),
        "user": "\n\n".join([
            _shape_block(input_value),
            f"Capabilities/tools/patterns to cover:\n{json.dumps(input_value['capabilities'], indent=2)}",
            "Task:",
            "- Generate test cases that specifically require each capability.",
            "- Balance coverage across all capabilities.",
            "- Make the required capability obvious in metadata.capability.",
            "- Include simple and difficult variants for each capability.",
            "- Do not rely on any capability not listed unless necessary for a realistic case.",
            _output_contract(),
        ]),
    }


def build_from_goldens_prompt(input_value: Dict[str, Any]) -> Dict[str, str]:
    goldens = _sample_json(_read_json_file(input_value["goldensFile"]))
    return {
        "system": (
            "You expand manually created golden evaluation cases into a larger synthetic dataset. "
            "Return strict JSON."
        ),
        "user": "\n\n".join([
            _shape_block(input_value),
            f"Manual golden test cases:\n{json.dumps(goldens, indent=2)}",
            "Task:",
            "- Mutate values, time ranges, entities, and wording.",
            "- Rephrase without changing meaning.",
            "- Combine related goldens into harder cases.",
            "- Add constraints or follow-up style variants.",
            "- Add ambiguity/adversarial variants when appropriate.",
            "- Preserve correctness and include metadata.transformation.",
            "- Include sourceIds pointing to original golden ids when available.",
            _output_contract(),
        ]),
    }


def build_from_scratch_prompt(input_value: Dict[str, Any]) -> Dict[str, str]:
    return {
        "system": (
            "You invent synthetic evaluation datasets from an agent role and input/output contract. "
            "Return strict JSON."
        ),
        "user": "\n\n".join([
            _shape_block(input_value),
            f"Constraints:\n{json.dumps(input_value.get('constraints') or [], indent=2)}",
            "Task:",
            "- Invent diverse new test cases from scratch.",
            "- Cover easy, medium, hard, ambiguous, and adversarial examples.",
            "- Respect the input and expected output shape exactly.",
            "- Make cases realistic for the described agent.",
            "- Avoid relying on hidden external data.",
            _output_contract(),
        ]),
    }


def _build_prompt(input_value: Dict[str, Any]) -> Dict[str, str]:
    method = input_value["method"]
    if method == "from_trajectory":
        return build_from_trajectory_prompt(input_value)
    if method == "from_tools":
        return build_from_tools_prompt(input_value)
    if method == "from_goldens":
        return build_from_goldens_prompt(input_value)
    return build_from_scratch_prompt(input_value)


def _fallback_cases(input_value: Dict[str, Any]) -> List[Dict[str, Any]]:
    method = input_value["method"]
    count = min(input_value["count"], 5)
    cases = []
    for index in range(count):
        difficulty = "easy" if index % 3 == 0 else ("medium" if index % 3 == 1 else "hard")
        cases.append({
            "id": f"{method}_{str(index + 1).zfill(3)}",
            "input": {"prompt": f"Synthetic {method} case {index + 1}"},
            "expectedOutput": {"behavior": "answer"},
            "metadata": {
                "sourceType": "synthetic",
                "method": method,
                "generationMode": "fallback",
                "generationNote": (
                    "Fallback case created because the LLM call was unavailable or returned no "
                    "usable test cases."
                ),
                "difficulty": difficulty,
            },
        })
    return cases


def _normalize_cases(input_value: Dict[str, Any], payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw_cases = payload.get("test_cases") if isinstance(payload.get("test_cases"), list) else []
    method = input_value["method"]

    normalized = []
    for index, entry in enumerate(raw_cases):
        if not isinstance(entry, dict):
            continue
        metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
        case_id = entry["id"].strip() if isinstance(entry.get("id"), str) and entry["id"].strip() else f"{method}_{str(index + 1).zfill(3)}"
        case_item = {
            "id": case_id,
            "input": entry.get("input"),
            "expectedOutput": entry["expectedOutput"] if "expectedOutput" in entry else entry.get("expected_output"),
            "metadata": {**metadata, "sourceType": "synthetic", "method": method},
        }
        if case_item["input"] is None or case_item["expectedOutput"] is None:
            continue
        normalized.append(case_item)

    return normalized[: input_value["count"]]


def _case_metadata(input_value: Dict[str, Any], case_item: Dict[str, Any], generation_mode: str) -> Dict[str, Any]:
    return {
        **case_item["metadata"],
        "generatedBy": "synthetizer",
        "generationMode": generation_mode,
        "requestedMethod": input_value["method"],
        "requestedTurnType": input_value.get("turnType") or "single-turn",
        "createdReason": (
            "Synthetic eval row generated by LLM from the provided method inputs."
            if generation_mode == "llm"
            else "Synthetic eval row created by fallback because the LLM call was unavailable or returned no usable cases."
        ),
        **_source_summary(input_value),
    }


def _to_single_turn_rows(input_value: Dict[str, Any], cases: List[Dict[str, Any]], generation_mode: str) -> List[Dict[str, Any]]:
    rows = []
    for case_item in cases:
        input_val = case_item["input"]
        expected = case_item["expectedOutput"]
        rows.append({
            "id": case_item["id"],
            "input": input_val if isinstance(input_val, str) else json.dumps(input_val),
            "groundTruth": expected if isinstance(expected, str) else json.dumps(expected),
            "metadata": _case_metadata(input_value, case_item, generation_mode),
        })
    return rows


def _dataset_source_metadata(input_value: Dict[str, Any], generation_mode: str) -> Dict[str, Any]:
    return {
        "method": input_value["method"],
        "turnType": input_value.get("turnType") or "single-turn",
        "generatedBy": "synthetizer",
        "generationMode": generation_mode,
        "requestedCount": input_value["count"],
        "createdReason": (
            "Synthetic dataset generated by LLM from the provided method inputs."
            if generation_mode == "llm"
            else "Synthetic dataset created with fallback cases because the LLM produced no usable output."
        ),
        **_source_summary(input_value),
    }


def _push_cases(input_value: Dict[str, Any], cases: List[Dict[str, Any]], generation_mode: str) -> str:
    dataset_name = input_value.get("datasetName") or f"synthetic-{input_value.get('turnType') or 'single-turn'}-{input_value['method']}"

    if input_value.get("turnType") == "multi-turn":
        client = EvalClient(input_value.get("baseUrl") or os.environ.get("EVAL_BASE_URL") or "http://localhost:4097")
        dataset_id = client.find_or_create_conversation_dataset(
            dataset_name,
            input_value.get("description") or f"Synthetic {input_value['method']} dataset.",
            input_value.get("projectId") or os.environ.get("EVAL_PROJECT_ID"),
            "synthetic",
            _dataset_source_metadata(input_value, generation_mode),
        )

        rows = []
        for case_item in cases:
            input_val = case_item["input"]
            expected = case_item["expectedOutput"]
            if isinstance(input_val, list):
                turns = [
                    {
                        "input": turn.get("input"),
                        "groundTruth": turn.get("groundTruth") if turn.get("groundTruth") is not None else json.dumps(expected),
                    }
                    for turn in input_val
                ]
            else:
                turns = [{
                    "input": input_val if isinstance(input_val, str) else json.dumps(input_val),
                    "groundTruth": expected if isinstance(expected, str) else json.dumps(expected),
                }]
            rows.append({"turns": turns, "metadata": _case_metadata(input_value, case_item, generation_mode)})

        client.add_conversation_rows_to_dataset({
            "datasetId": dataset_id,
            "versionLabel": input_value["method"],
            "versionMetadata": _dataset_source_metadata(input_value, generation_mode),
            "rows": rows,
        })
        return dataset_id

    dataset = create_dataset(
        _to_single_turn_rows(input_value, cases, generation_mode),
        dataset_name,
        base_url=input_value.get("baseUrl"),
        projectId=input_value.get("projectId"),
        description=input_value.get("description") or f"Synthetic {input_value['method']} dataset.",
        sourceType="synthetic",
        sourceMetadata=_dataset_source_metadata(input_value, generation_mode),
        versionLabel=input_value["method"],
        versionMetadata=_dataset_source_metadata(input_value, generation_mode),
    )
    return dataset["id"]


def synthetizer(input_value: Dict[str, Any]) -> Dict[str, Any]:
    prompt = _build_prompt(input_value)
    payload = request_json_from_llm(
        config=resolve_synthetic_llm_config(input_value.get("llm")),
        system_prompt=prompt["system"],
        user_prompt=prompt["user"],
        fallback=lambda: {"test_cases": _fallback_cases(input_value)},
    )

    cases = _normalize_cases(input_value, payload if isinstance(payload, dict) else {})
    resolved_cases = cases if cases else _fallback_cases(input_value)
    generation_mode = "fallback" if any(c["metadata"].get("generationMode") == "fallback" for c in resolved_cases) else "llm"

    backend_dataset_id = None
    if input_value.get("pushToBackend"):
        backend_dataset_id = _push_cases(input_value, resolved_cases, generation_mode)

    dataset_name = input_value.get("datasetName") or f"synthetic-{input_value.get('turnType') or 'single-turn'}-{input_value['method']}"
    if backend_dataset_id:
        print(f'[synthetizer] Created/updated backend dataset "{dataset_name}" ({backend_dataset_id}) with {len(resolved_cases)} {generation_mode} case(s).')
    else:
        print(f'[synthetizer] Generated {len(resolved_cases)} {generation_mode} case(s) for "{dataset_name}" without backend push.')

    return {"cases": resolved_cases, "datasetName": dataset_name, "backendDatasetId": backend_dataset_id}

from __future__ import annotations

import json
import os
import re
import time
from typing import Any, Callable, Dict, List, Optional
from urllib import error as urlerror
from urllib import request as urlrequest

from .benchmark import load_benchmark
from .benchmark_series_meta import build_benchmark_run_meta
from .bird_datasource_resolve import resolve_bird_duckdb_database_path
from .client import EvalClient

PROFILE_EXTRACTORS: Dict[str, List[str]] = {
    "default": ["finalAnswer"],
    "comprehensive": ["sql", "finalAnswer", "toolCalls"],
}

METRIC_PACKS: Dict[str, Dict[str, List[str]]] = {
    "sql": {
        "metrics": [
            "sql_exact_match",
            "sql_normalized_match",
            "sql_syntax_valid",
            "sql_execution_valid",
            "execution_accuracy",
        ],
        "extractors": ["sql", "finalAnswer", "toolCalls"],
    },
    "sql-fine-grained": {
        "metrics": [
            "execution_accuracy",
            "table_retrieval_f1",
            "column_mapping_f1",
            "join_key_f1",
            "predicate_f1",
            "query_decomposition_score",
        ],
        "extractors": ["sql", "finalAnswer", "toolCalls"],
    },
    "agent": {
        "metrics": ["goal_completion", "faithfulness"],
        "extractors": ["finalAnswer", "toolCalls"],
    },
    "chart": {
        "metrics": ["chart_type_match", "chart_data_present"],
        "extractors": ["chart", "finalAnswer", "toolCalls"],
    },
}

_SQL_METRICS = {
    "table_retrieval_f1",
    "column_mapping_f1",
    "join_key_f1",
    "predicate_f1",
    "query_decomposition_score",
    "execution_accuracy",
    "sql_execution_valid",
}
_SPAN_METRICS = {
    "faithfulness",
    "relevance",
    "instruction_adherence",
    "tool_selection_accuracy",
    "argument_correctness",
    "reasoning_quality",
    "context_precision",
    "context_recall",
    "execution_success_rate",
    "exception_rate",
    "runtime_ms",
    "latency_ms",
    "retry_count",
}
_TRACE_METRICS = {
    "soft_f1",
    "recovery_success",
    "cost_per_trace",
    "time_to_final_answer_ms",
    "failure_mode",
    "tool_efficiency",
    "agentic_planning_quality",
    "goal_completion",
    "trajectory_quality",
    "answer_correctness",
    "final_answer_faithfulness",
}
_SESSION_METRICS = {
    "task_completion_rate",
    "session_satisfaction_proxy",
    "cost_per_success",
    "session_success",
    "consistency",
    "context_retention",
    "user_correction_recovery",
}

DEFAULT_EVAL_CONNECTOR_TIMEOUT_MS = 600_000


def _unique(values: List[str]) -> List[str]:
    seen: List[str] = []
    for value in values:
        if value not in seen:
            seen.append(value)
    return seen


def _category_for_metric(metric: str) -> str:
    if metric.startswith("sql_") or metric in _SQL_METRICS:
        return "sql"
    if metric.startswith("chart_"):
        return "chart"
    if metric.startswith("tool_"):
        return "tool"
    if metric in _SPAN_METRICS:
        return "span"
    if metric in _TRACE_METRICS:
        return "trace"
    if metric in _SESSION_METRICS:
        return "session"
    return "overall"


def _resolve_config(config: Dict[str, Any]) -> Dict[str, Any]:
    benchmark = config.get("benchmark")
    metric_packs = _unique([
        *(["sql"] if isinstance(benchmark, str) and benchmark.startswith("bird") else []),
        *(config.get("metricPacks") or []),
    ])

    metrics = _unique([
        *[m for pack in metric_packs for m in METRIC_PACKS.get(pack, {}).get("metrics", [])],
        *(config.get("metrics") or []),
    ])

    def extractor_for_metric(metric: str) -> List[str]:
        if metric.startswith("sql_"):
            return ["sql"]
        if metric.startswith("chart_"):
            return ["chart"]
        if metric in ("faithfulness", "goal_completion"):
            return ["finalAnswer"]
        return []

    extractors = _unique([
        *PROFILE_EXTRACTORS.get(config.get("profile") or "default", ["finalAnswer"]),
        *[e for pack in metric_packs for e in METRIC_PACKS.get(pack, {}).get("extractors", [])],
        *[e for metric in metrics for e in extractor_for_metric(metric)],
    ])

    legacy_metrics: Dict[str, List[str]] = {
        "sql": [], "chart": [], "tool": [], "overall": [], "span": [], "trace": [], "session": [],
    }
    for metric in metrics:
        legacy_metrics[_category_for_metric(metric)].append(metric)

    return {
        "metricPacks": metric_packs,
        "metrics": metrics,
        "extractors": extractors,
        "legacyMetrics": legacy_metrics,
    }


def _value_at_path(data: Any, path: str) -> Any:
    current = data
    for part in path.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(part)
    return current


def _render_template(template: Any, values: Dict[str, Any]) -> Any:
    if isinstance(template, str):
        exact = re.fullmatch(r"\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}", template)
        if exact:
            value = _value_at_path(values, exact.group(1))
            return value if value is not None else ""

        def replace(match: "re.Match[str]") -> str:
            value = _value_at_path(values, match.group(1))
            if isinstance(value, str):
                return value
            if value is None:
                return ""
            return json.dumps(value)

        return re.sub(r"\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}", replace, template)
    if isinstance(template, list):
        return [_render_template(item, values) for item in template]
    if isinstance(template, dict):
        return {key: _render_template(value, values) for key, value in template.items()}
    return template


def _parse_input(input_value: Any) -> Any:
    try:
        return json.loads(input_value)
    except (json.JSONDecodeError, TypeError):
        return {"question": input_value, "value": input_value}


def _stringify_output(value: Any) -> str:
    if isinstance(value, str):
        return value
    if value is None:
        return ""
    try:
        return json.dumps(value)
    except TypeError:
        return str(value)


def _mysql_datasource_from_beaver_db_id(db_id: str) -> Dict[str, Any]:
    return {
        "name": db_id,
        "provider": "mysql",
        "driver": "mysql.default",
        "kind": "remote",
        "config": {
            "host": os.environ.get("BEAVER_MYSQL_HOST") or "127.0.0.1",
            "port": int(os.environ.get("BEAVER_MYSQL_PORT") or 3307),
            "username": f"beaver_{db_id}",
            "password": os.environ.get("BEAVER_MYSQL_SCOPED_PASSWORD") or "beaver-scoped-eval",
            "database": db_id,
            "ssl": False,
        },
    }


def _duckdb_datasource_from_path(database: str, metadata: Dict[str, Any]) -> Dict[str, Any]:
    name = (
        metadata.get("wikiSqlTableId")
        or metadata.get("spiderDbId")
        or metadata.get("birdDbId")
        or metadata.get("benchmarkTask")
        or "benchmark-duckdb"
    )
    return {
        "name": str(name),
        "provider": "duckdb",
        "driver": "duckdb.default",
        "kind": "embedded",
        "config": {"database": database},
    }


def _resolve_template_datasources(metadata: Dict[str, Any]) -> List[Any]:
    direct = metadata.get("datasources")
    if isinstance(direct, list):
        return direct

    datasource = metadata.get("datasource")
    if isinstance(datasource, dict):
        return [datasource]

    duckdb_path = metadata.get("duckdbPath")
    if isinstance(duckdb_path, str) and duckdb_path:
        return [_duckdb_datasource_from_path(duckdb_path, metadata)]

    bird_duckdb_path = resolve_bird_duckdb_database_path(metadata)
    if bird_duckdb_path:
        return [_duckdb_datasource_from_path(bird_duckdb_path, metadata)]

    beaver_db_id = metadata.get("beaverDbId")
    if isinstance(beaver_db_id, str) and beaver_db_id:
        return [_mysql_datasource_from_beaver_db_id(beaver_db_id)]

    return []


def _template_context(row: Dict[str, Any]) -> Dict[str, Any]:
    metadata = row.get("metadata") or {}
    database_id = (
        metadata.get("birdDbId") or metadata.get("spiderDbId") or metadata.get("wikiSqlTableId")
        or metadata.get("spider2LiteDb") or metadata.get("benchmarkTask")
    )
    question = (
        metadata.get("birdQuestion") or metadata.get("spiderQuestion")
        or metadata.get("wikiSqlQuestion") or metadata.get("spider2LiteQuestion")
    )
    golden_sql = (
        metadata.get("birdGoldenSql") or metadata.get("birdGroundTruthSql")
        or metadata.get("spiderGoldenSql") or metadata.get("wikiSqlGoldenSql")
        or metadata.get("spider2LiteGoldenSql")
    )
    datasource_path = metadata.get("datasourcePath") or metadata.get("sqlitePath")
    duckdb_path = metadata.get("duckdbPath")
    datasources = _resolve_template_datasources(metadata)

    return {
        "input": _parse_input(row.get("input")),
        "rawInput": _stringify_output(row.get("input")),
        "context": row.get("context"),
        "groundTruth": row.get("groundTruth") or row.get("goldenOutput") or "",
        "helpers": row.get("helpers"),
        "metadata": metadata,
        "datasources": datasources,
        "datasource": datasources[0] if datasources else None,
        "benchmark": {
            "id": metadata.get("benchmarkId"),
            "name": metadata.get("benchmarkName"),
            "split": metadata.get("benchmarkSplit"),
            "task": metadata.get("benchmarkTask"),
            "databaseId": database_id,
            "datasourcePath": datasource_path,
            "datasourceRoot": metadata.get("datasourceRoot"),
            "sqlitePath": datasource_path,
            "duckdbPath": duckdb_path,
            "databaseDescriptionPath": metadata.get("databaseDescriptionPath"),
            "question": question,
            "evidence": metadata.get("birdEvidence"),
            "difficulty": metadata.get("birdDifficulty"),
            "goldenSql": golden_sql,
            "datasources": datasources,
            "datasource": datasources[0] if datasources else None,
        },
    }


def _execute_connector(connector: Dict[str, Any], row: Dict[str, Any]) -> Dict[str, Any]:
    config = connector["config"]
    payload = _render_template(config.get("payloadTemplate"), _template_context(row))
    timeout_ms = max(config.get("timeoutMs") or 0, DEFAULT_EVAL_CONNECTOR_TIMEOUT_MS)
    timeout_seconds = timeout_ms / 1000
    method = config.get("method") or "POST"
    retries = config.get("retries") or 0

    last_error: Optional[Exception] = None
    for attempt in range(retries + 1):
        started = time.perf_counter()
        try:
            headers = {"Content-Type": "application/json", **(config.get("headers") or {})}
            body = None if method == "GET" else json.dumps(payload).encode("utf-8")
            req = urlrequest.Request(config["url"], data=body, method=method, headers=headers)
            with urlrequest.urlopen(req, timeout=timeout_seconds) as response:  # noqa: S310
                raw = response.read().decode("utf-8")
                if response.status >= 400:
                    raise RuntimeError(f"Connector HTTP {response.status}: {raw}")
                response_body = json.loads(raw) if raw else None
            output = (
                _value_at_path(response_body, config["responsePath"])
                if config.get("responsePath")
                else response_body
            )
            return {
                "output": _stringify_output(output),
                "responseBody": response_body,
                "selectedOutput": output,
            }
        except urlerror.HTTPError as exc:
            raw = exc.read().decode("utf-8")
            last_error = RuntimeError(f"Connector HTTP {exc.code}: {raw}")
        except TimeoutError:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            last_error = RuntimeError(
                f"Connector request timed out after {timeout_ms}ms ({method} {config.get('url')}, "
                f"elapsed {elapsed_ms}ms). Increase the connector's timeoutMs if the agent finishes "
                "successfully after this."
            )
        except Exception as exc:  # noqa: BLE001
            last_error = exc
        if attempt < retries:
            time.sleep((2 ** attempt) * 0.1)

    raise last_error or RuntimeError("Connector execution failed")


def _apply_connector_overrides(connector: Dict[str, Any], overrides: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not overrides:
        return connector
    config = dict(connector.get("config") or {})
    if "url" in overrides:
        config["url"] = overrides["url"]
    if "method" in overrides:
        config["method"] = overrides["method"]
    config["headers"] = {**(config.get("headers") or {}), **(overrides.get("headers") or {})}
    if "payloadTemplate" in overrides:
        config["payloadTemplate"] = overrides["payloadTemplate"]
    if "responsePath" in overrides:
        config["responsePath"] = overrides["responsePath"]
    if "timeoutMs" in overrides:
        config["timeoutMs"] = overrides["timeoutMs"]
    if "retries" in overrides:
        config["retries"] = overrides["retries"]
    return {**connector, "config": config}


def _limit_rows(rows: List[Any], limit: Any) -> List[Any]:
    try:
        parsed = float(limit)
    except (TypeError, ValueError):
        return rows
    return rows[: int(parsed)] if parsed > 0 else rows


def _normalize_benchmark_examples(examples: Any) -> List[Dict[str, Any]]:
    if not isinstance(examples, list):
        return []
    return [ex for ex in examples if isinstance(ex, dict) and isinstance(ex.get("input"), str)]


def _normalize_dataset(config: Dict[str, Any], client: EvalClient, base_url: str) -> Dict[str, Any]:
    dataset_input = config.get("dataset")

    if isinstance(dataset_input, list):
        return {"name": config.get("datasetName") or config.get("benchmark") or "eval-suite", "rows": dataset_input}

    if isinstance(dataset_input, dict):
        if isinstance(dataset_input.get("rows"), list):
            return {
                "name": config.get("datasetName") or dataset_input.get("name") or config.get("benchmark") or "eval-suite",
                "rows": dataset_input["rows"],
            }
        if isinstance(dataset_input.get("goldens"), list):
            return {
                "name": config.get("datasetName") or dataset_input.get("name") or config.get("benchmark") or "eval-suite",
                "rows": dataset_input["goldens"],
            }
        nested = dataset_input.get("dataset")
        if isinstance(nested, dict) and isinstance(nested.get("rows"), list):
            return {
                "name": (
                    config.get("datasetName") or nested.get("name") or dataset_input.get("name")
                    or config.get("benchmark") or "eval-suite"
                ),
                "rows": nested["rows"],
            }

    if config.get("datasetName"):
        dataset = client.get_dataset({"name": config["datasetName"], "projectId": config.get("projectId")})
        content = client.get_dataset_content({"datasetId": dataset["id"]})
        if len(content["rows"]) == 0:
            raise ValueError(f"[eval_suite.run] dataset \"{config['datasetName']}\" has no rows")
        return {
            "name": dataset["name"],
            "rows": [
                {
                    "id": row.get("id") or f"case-{index + 1}",
                    "input": row.get("input"),
                    "groundTruth": row.get("groundTruth") or "",
                    "output": row.get("output"),
                    "metadata": row.get("metadata"),
                }
                for index, row in enumerate(content["rows"])
            ],
            "sourceDatasetId": dataset["id"],
            "sourceVersionId": content["version"]["id"],
            "sourceMetadata": dataset.get("sourceMetadata"),
            "reuseExampleIds": [row.get("id") or f"case-{index + 1}" for index, row in enumerate(content["rows"])],
        }

    if config.get("benchmark"):
        options = {"baseUrl": base_url, "projectId": config.get("projectId"), **(config.get("benchmarkOptions") or {})}
        loaded = load_benchmark(client, config["benchmark"], body=options)

        dataset_meta = loaded.get("dataset") or {}
        if not dataset_meta.get("id"):
            raise ValueError(f"[eval_suite.run] benchmark \"{config['benchmark']}\" did not return a dataset id")

        returned_rows = _limit_rows(
            _normalize_benchmark_examples(loaded.get("examples")),
            (config.get("benchmarkOptions") or {}).get("limit"),
        )
        if returned_rows:
            return {
                "name": config.get("datasetName") or dataset_meta.get("name") or config["benchmark"] or "eval-suite",
                "sourceMetadata": loaded.get("sourceMetadata"),
                "rows": [
                    {
                        "id": row.get("id") or f"case-{index + 1}",
                        "input": row.get("input") or "",
                        "groundTruth": row.get("groundTruth") or row.get("goldenOutput") or "",
                        "output": row.get("output"),
                        "context": row.get("context"),
                        "helpers": row.get("helpers"),
                        "expectedTools": row.get("expectedTools"),
                        "metadata": row.get("metadata"),
                    }
                    for index, row in enumerate(returned_rows)
                ],
                "sourceDatasetId": dataset_meta["id"],
                "sourceVersionId": loaded.get("versionId"),
                "reuseExampleIds": [row.get("id") or f"case-{index + 1}" for index, row in enumerate(returned_rows)],
            }

        content_params = {"datasetId": dataset_meta["id"]}
        if loaded.get("versionId"):
            content_params["versionId"] = loaded["versionId"]
        content = client.get_dataset_content(content_params)
        content_rows = _limit_rows(content["rows"], (config.get("benchmarkOptions") or {}).get("limit"))

        return {
            "name": config.get("datasetName") or dataset_meta.get("name") or config["benchmark"] or "eval-suite",
            "sourceMetadata": loaded.get("sourceMetadata") or content["dataset"].get("sourceMetadata"),
            "rows": [
                {
                    "id": row.get("id") or f"case-{index + 1}",
                    "input": row.get("input"),
                    "groundTruth": row.get("groundTruth") or "",
                    "output": row.get("output"),
                    "context": None,
                    "helpers": None,
                    "metadata": row.get("metadata"),
                }
                for index, row in enumerate(content_rows)
            ],
            "sourceDatasetId": dataset_meta["id"],
            "sourceVersionId": loaded.get("versionId"),
            "reuseExampleIds": [row.get("id") or f"case-{index + 1}" for index, row in enumerate(content_rows)],
        }

    raise ValueError("[eval_suite.run] dataset must be provided unless benchmark loading is configured")


def _benchmark_meta(config: Dict[str, Any], dataset: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if not config.get("benchmark"):
        return None
    return build_benchmark_run_meta(
        config_benchmark=config["benchmark"],
        dataset_name=dataset["name"],
        source_metadata=dataset.get("sourceMetadata"),
    )


def _format_percent(value: float) -> str:
    return f"{round(value * 100)}%"


def _print_table(headers: List[str], rows: List[List[str]]) -> None:
    widths = [max(len(header), *(len(row[i]) if i < len(row) else 0 for row in rows)) if rows else len(header) for i, header in enumerate(headers)]
    print("  ".join(header.ljust(widths[i]) for i, header in enumerate(headers)))
    for row in rows:
        print("  ".join(cell.ljust(widths[i]) for i, cell in enumerate(row)))


def _summarize_metrics(results: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    buckets: Dict[str, Dict[str, Any]] = {}
    for result in results:
        for metric in result.get("metrics") or []:
            bucket = buckets.setdefault(metric["name"], {"category": metric.get("category"), "count": 0, "pass": 0, "score": 0.0})
            bucket["count"] += 1
            bucket["pass"] += 1 if metric.get("passed") else 0
            bucket["score"] += metric.get("score") or 0

    return [
        {
            "metric": name,
            "category": bucket["category"],
            "avgScore": bucket["score"] / bucket["count"] if bucket["count"] > 0 else 0,
            "passRate": bucket["pass"] / bucket["count"] if bucket["count"] > 0 else 0,
        }
        for name, bucket in sorted(buckets.items())
    ]


def _summarize_artifacts(results: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    total = len(results)
    counters = [
        ("sql", sum(1 for r in results if (r.get("artifacts") or {}).get("sql"))),
        ("finalAnswer", sum(1 for r in results if (r.get("artifacts") or {}).get("finalAnswer"))),
        ("toolCalls", sum(1 for r in results if len((r.get("artifacts") or {}).get("toolCalls") or []) > 0)),
        ("chart", sum(1 for r in results if (r.get("artifacts") or {}).get("chartSpec"))),
    ]
    return [{"artifact": name, "extracted": extracted, "total": total} for name, extracted in counters]


def run_eval_suite(config: Dict[str, Any]) -> Dict[str, Any]:
    base_url = config.get("baseUrl") or os.environ.get("EVAL_BASE_URL") or "http://localhost:4097"
    client = EvalClient(base_url)

    scoped_raw = os.environ.get("EVAL_CASE_IDS")
    scoped_case_ids = [item.strip() for item in scoped_raw.split(",") if item.strip()] if scoped_raw else None
    target_run_id = (os.environ.get("EVAL_RUN_ID") or "").strip() or None

    dataset = _normalize_dataset(config, client, base_url)
    resolved = _resolve_config(config)
    stored_connector = client.get_connector_by_name(config["agent"]["connector"], config.get("projectId"))
    connector = _apply_connector_overrides(stored_connector, config["agent"].get("overrides"))

    print("")
    print("  eval_suite.run")
    print(f"  dataset: {dataset['name']}")
    print(f"  connector: {connector['name']}")
    if config["agent"].get("overrides"):
        print("  connector config: evaluation overrides applied")
    print(f"  benchmark: {config.get('benchmark') or 'custom'}")
    print("")

    dataset_id = dataset.get("sourceDatasetId") or client.find_or_create_dataset(
        dataset["name"],
        "Created by eval_suite.run",
        config.get("projectId"),
        "benchmark" if config.get("benchmark") else "manual",
        {"benchmarkId": config["benchmark"]} if config.get("benchmark") else None,
    )

    all_example_ids = dataset.get("reuseExampleIds") or client.upload_examples(dataset_id, [
        {
            "input": row.get("input"),
            "output": row.get("output"),
            "groundTruth": row.get("groundTruth") or row.get("goldenOutput") or "",
            "context": row.get("context"),
            "helpers": row.get("helpers"),
            "expectedTools": row.get("expectedTools"),
            "metadata": row.get("metadata"),
        }
        for row in dataset["rows"]
    ])

    if scoped_case_ids:
        scoped_indexes = [i for i, example_id in enumerate(all_example_ids) if example_id in scoped_case_ids]
        if not scoped_indexes:
            raise ValueError(f"[eval_suite.run] EVAL_CASE_IDS matched none of this run's examples: {', '.join(scoped_case_ids)}")
    else:
        scoped_indexes = list(range(len(all_example_ids)))

    example_ids = [all_example_ids[i] for i in scoped_indexes]
    rows = [dataset["rows"][i] for i in scoped_indexes]

    if target_run_id:
        run_id = target_run_id
    elif config.get("benchmark"):
        run_id = client.start_benchmark_run({
            "datasetId": dataset_id,
            "agentVersion": config["agent"].get("version") or connector["name"],
            "agentUrl": config["agent"]["connector"],
            "metrics": resolved["legacyMetrics"],
            **({"profileId": config["profile"]} if config.get("profile") else {}),
            "metricPacks": resolved["metricPacks"],
            "benchmarkMeta": _benchmark_meta(config, dataset),
            **({"sourceCommand": config["sourceCommand"]} if config.get("sourceCommand") else {}),
        })
    else:
        run_id = client.start_run({
            "datasetId": dataset_id,
            "agentVersion": config["agent"].get("version") or connector["name"],
            "agentUrl": config["agent"]["connector"],
            "metrics": resolved["legacyMetrics"],
            **({"profileId": config["profile"]} if config.get("profile") else {}),
            "metricPacks": resolved["metricPacks"],
            **({"sourceCommand": config["sourceCommand"]} if config.get("sourceCommand") else {}),
        })

    results: List[Dict[str, Any]] = []
    for index, row in enumerate(rows):
        started = time.perf_counter()
        try:
            execution = _execute_connector(connector, row)
            output = {
                "exampleId": example_ids[index],
                "generatedOutput": execution["output"],
                "durationMs": int((time.perf_counter() - started) * 1000),
                "metadata": {
                    **(row.get("metadata") or {}),
                    "connectorResponse": execution["responseBody"],
                    "connectorSelectedOutput": execution["selectedOutput"],
                },
            }
        except Exception as exc:  # noqa: BLE001
            output = {
                "exampleId": example_ids[index],
                "generatedOutput": f"Error: {exc}",
                "durationMs": int((time.perf_counter() - started) * 1000),
                "metadata": {**(row.get("metadata") or {}), "connectorError": str(exc)},
            }

        try:
            inline = client.execute_inline(run_id, [output])
            server_results = inline.get("results") or []
            if server_results:
                result = server_results[0]
                metrics = [
                    {**metric, "name": metric.get("name") or metric.get("metric") or "(unknown)"}
                    for metric in result.get("metrics") or []
                ]
                entry = {
                    "id": row.get("id") or f"case-{index + 1}",
                    "input": row.get("input"),
                    "generatedOutput": result.get("generatedOutput"),
                    "groundTruth": result.get("groundTruth"),
                    "metrics": metrics,
                    "score": result.get("score"),
                    "passed": result.get("passed"),
                    "artifacts": result.get("artifacts"),
                }
                if output.get("durationMs"):
                    entry["durationMs"] = output["durationMs"]
                if result.get("actualTools"):
                    entry["actualTools"] = result["actualTools"]
                results.append(entry)
        except Exception as exc:  # noqa: BLE001
            message = str(exc)
            print("")
            print(f"  case {index + 1}/{len(rows)} failed to score: {message}")
            results.append({
                "id": row.get("id") or f"case-{index + 1}",
                "input": row.get("input"),
                "generatedOutput": output.get("generatedOutput"),
                "groundTruth": row.get("groundTruth") or row.get("goldenOutput") or "",
                "metrics": [],
                "score": 0,
                "passed": False,
                "error": message,
                **({"durationMs": output["durationMs"]} if output.get("durationMs") else {}),
            })

    if config.get("showCaseDetails"):
        for result in results:
            icon = "PASS" if result["passed"] else "FAIL"
            print(f"{icon} {result['id']}  {result['score']:.2f}")
            if not result["passed"]:
                print(f"  input: {result['input']}")
                print(f"  output: {result['generatedOutput']}")
                print(f"  expected: {result['groundTruth']}")

    metrics_table = _summarize_metrics(results)
    artifact_summary = _summarize_artifacts(results)

    passed_count = sum(1 for r in results if r["passed"])
    failed_count = len(results) - passed_count
    avg_score = sum(r["score"] or 0 for r in results) / len(results) if results else 0

    print("")
    print("Summary")
    _print_table(
        ["Cases", "Passed", "Failed", "Avg Score"],
        [[str(len(results)), str(passed_count), str(failed_count), f"{avg_score:.3f}"]],
    )

    print("")
    print("Metrics")
    _print_table(
        ["Metric", "Category", "Avg Score", "Pass Rate"],
        [[m["metric"], m["category"], f"{m['avgScore']:.3f}", _format_percent(m["passRate"])] for m in metrics_table],
    )

    print("")
    print("Artifacts")
    _print_table(
        ["Artifact", "Extracted"],
        [[a["artifact"], f"{a['extracted']}/{a['total']}"] for a in artifact_summary],
    )
    print("")

    return {
        "runId": run_id,
        "datasetId": dataset_id,
        "datasetName": dataset["name"],
        "benchmark": config.get("benchmark"),
        "profile": config.get("profile") or "default",
        "metricPacks": resolved["metricPacks"],
        "metrics": resolved["metrics"],
        "extractors": resolved["extractors"],
        "results": results,
        "summary": {
            "total": len(results),
            "passed": passed_count,
            "failed": failed_count,
            "avgScore": avg_score,
            "metricsTable": metrics_table,
            "artifactSummary": artifact_summary,
        },
    }

#!/usr/bin/env python3
"""Export RelBench database tables and task rows for qwery-eval."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any


def _json_default(value: Any) -> Any:
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if hasattr(value, "tolist"):
        return value.tolist()
    if hasattr(value, "item"):
        try:
            return value.item()
        except ValueError:
            return str(value)
    return str(value)


def _table_to_rows(table: Any) -> list[dict[str, Any]]:
    df = getattr(table, "df", table)
    records = df.to_dict(orient="records")
    return json.loads(json.dumps(records, default=_json_default))


def _task_attr(task: Any, *names: str) -> Any:
    for name in names:
        if hasattr(task, name):
            value = getattr(task, name)
            if value is not None:
                return value
    return None


def _available_tasks(dataset_name: str) -> list[str]:
    try:
        from relbench.tasks import get_task_names

        names = get_task_names(dataset_name)
        return sorted(str(name) for name in names)
    except Exception:
        return []


def _write_database_tables(dataset: Any, output_dir: Path) -> dict[str, Any]:
    db = dataset.get_db()
    tables_dir = output_dir / "tables"
    tables_dir.mkdir(parents=True, exist_ok=True)

    tables: list[dict[str, Any]] = []
    for table_name, table in sorted(db.table_dict.items()):
        path = tables_dir / f"{table_name}.csv"
        df = table.df
        df.to_csv(path, index=False)
        tables.append(
            {
                "name": table_name,
                "path": str(path),
                "rowCount": int(len(df)),
                "columns": [str(column) for column in df.columns],
            }
        )

    return {
        "root": str(output_dir),
        "tablesDir": str(tables_dir),
        "tables": tables,
    }


def _write_task_tables(
    *,
    dataset_name: str,
    task_name: str,
    split_names: list[str],
    output_dir: Path,
    download: bool,
    limit: int | None,
) -> dict[str, Any]:
    from relbench.tasks import get_task

    task = get_task(dataset_name, task_name, download=download)
    task_dir = output_dir / "tasks" / task_name
    task_dir.mkdir(parents=True, exist_ok=True)

    splits: list[dict[str, Any]] = []
    examples: list[dict[str, Any]] = []
    task_type = type(task).__name__
    entity_table = _task_attr(task, "entity_table", "entity_col")
    target_col = _task_attr(task, "target_col", "target_cols")
    time_col = _task_attr(task, "time_col")
    eval_metric = _task_attr(task, "eval_metric", "metrics")

    for split_name in split_names:
        try:
            table = task.get_table(split_name, mask_input_cols=False)
        except TypeError:
            table = task.get_table(split_name)

        rows = _table_to_rows(table)
        row_count = len(rows)
        path = task_dir / f"{split_name}.jsonl"
        with path.open("w", encoding="utf8") as handle:
            for row in rows:
                handle.write(json.dumps(row, default=_json_default) + "\n")

        splits.append(
            {
                "name": split_name,
                "path": str(path),
                "rowCount": row_count,
                "columns": list(rows[0].keys()) if rows else [],
            }
        )

        for index, row in enumerate(rows):
            if limit is not None and len(examples) >= limit:
                break
            label = row.get(str(target_col)) if target_col is not None else None
            examples.append(
                {
                    "caseId": f"relbench:{dataset_name}:{task_name}:{split_name}:{index}",
                    "input": (
                        f"Predict {target_col or 'the target'} for RelBench task "
                        f"{dataset_name}/{task_name} on split {split_name}."
                    ),
                    "groundTruth": "" if label is None else json.dumps(label, default=_json_default),
                    "split": split_name,
                    "rowIndex": index,
                    "row": row,
                }
            )
        if limit is not None and len(examples) >= limit:
            break

    return {
        "name": task_name,
        "type": task_type,
        "entityTable": entity_table,
        "targetColumn": target_col,
        "timeColumn": time_col,
        "evalMetric": eval_metric,
        "splits": splits,
        "examples": examples,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", required=True)
    parser.add_argument("--tasks", default="")
    parser.add_argument("--split", default="test")
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--cache-dir", default="")
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--limit", type=int, default=None)
    args = parser.parse_args()

    try:
        from relbench.datasets import get_dataset
    except Exception as error:
        print(
            json.dumps(
                {
                    "error": (
                        "Python package 'relbench' is required. Install it with "
                        "`pip install relbench` or `pip install relbench[full]`."
                    ),
                    "detail": str(error),
                }
            ),
            file=sys.stderr,
        )
        return 2

    if args.cache_dir:
        os.environ["RELBENCH_CACHE_DIR"] = args.cache_dir

    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    dataset = get_dataset(args.dataset, download=args.download)
    datasource = _write_database_tables(dataset, output_dir)

    requested_tasks = [task.strip() for task in args.tasks.split(",") if task.strip()]
    available_tasks = _available_tasks(args.dataset)
    task_names = requested_tasks or available_tasks
    if not task_names:
        raise RuntimeError(
            "No RelBench tasks were provided and task discovery was unavailable."
        )

    split_names = ["train", "val", "test"] if args.split == "all" else [args.split]
    tasks = [
        _write_task_tables(
            dataset_name=args.dataset,
            task_name=task_name,
            split_names=split_names,
            output_dir=output_dir,
            download=args.download,
            limit=args.limit,
        )
        for task_name in task_names
    ]

    print(
        json.dumps(
            {
                "dataset": args.dataset,
                "outputDir": str(output_dir),
                "cacheDir": os.environ.get("RELBENCH_CACHE_DIR"),
                "availableTasks": available_tasks,
                "datasource": datasource,
                "tasks": tasks,
            },
            default=_json_default,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

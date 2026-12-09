from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

_DIFFICULTIES = ["easy", "medium", "hard", "ambiguous", "adversarial"]


def normalize_synthetic_name(value: str) -> str:
    normalized = value.strip().lower()
    normalized = re.sub(r"[^a-z0-9_]+", "_", normalized)
    normalized = re.sub(r"_+", "_", normalized)
    return normalized.strip("_")


def normalize_difficulty(value: Any) -> str:
    if not isinstance(value, str):
        return "medium"
    normalized = value.strip().lower()
    return normalized if normalized in _DIFFICULTIES else "medium"


def normalize_expected_behavior(value: Any) -> str:
    if not isinstance(value, str):
        return "answer"
    return "refuse" if value.strip().lower() == "refuse" else "answer"


def first_table(schema: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    tables = schema.get("tables") or []
    return tables[0] if tables else None


def _find_table(schema: Dict[str, Any], table_name: Optional[str]) -> Optional[Dict[str, Any]]:
    tables = schema.get("tables") or []
    if table_name:
        found = next((t for t in tables if t.get("name") == table_name), None)
        if found:
            return found
    return first_table(schema)


def first_numeric_column(schema: Dict[str, Any], table_name: Optional[str] = None) -> str:
    table = _find_table(schema, table_name)
    if not table:
        return "id"
    columns = table.get("columns") or []
    numeric = next((c["name"] for c in columns if c.get("type") in ("number", "integer")), None)
    if numeric:
        return numeric
    return columns[0]["name"] if columns else "id"


def first_text_column(schema: Dict[str, Any], table_name: Optional[str] = None) -> str:
    table = _find_table(schema, table_name)
    if not table:
        return "name"
    columns = table.get("columns") or []
    text = next((c["name"] for c in columns if c.get("type") == "text"), None)
    if text:
        return text
    return columns[0]["name"] if columns else "name"


def first_date_column(schema: Dict[str, Any], table_name: Optional[str] = None) -> Optional[str]:
    table = _find_table(schema, table_name)
    if not table:
        return None
    columns = table.get("columns") or []
    date_column = next((c["name"] for c in columns if c.get("type") == "date"), None)
    return date_column


def find_join_pair(schema: Dict[str, Any]) -> Optional[Dict[str, str]]:
    for table in schema.get("tables") or []:
        for column in table.get("columns") or []:
            references = column.get("references")
            if not references:
                continue
            return {
                "leftTable": table["name"],
                "leftColumn": column["name"],
                "rightTable": references["table"],
                "rightColumn": references["column"],
            }
    return None


def schema_summary(schema: Dict[str, Any]) -> str:
    lines = []
    for table in schema.get("tables") or []:
        column_strs = []
        for column in table.get("columns") or []:
            flags = []
            if column.get("primaryKey"):
                flags.append("pk")
            references = column.get("references")
            if references:
                flags.append(f"fk:{references['table']}.{references['column']}")
            flags_str = f"({'|'.join(flags)})" if flags else ""
            column_strs.append(f"{column['name']}:{column['type']}{flags_str}")
        lines.append(f"- {table['name']}({', '.join(column_strs)})")
    return "\n".join(lines)


def with_case_prefix(cases: List[Dict[str, Any]], method: str) -> List[Dict[str, Any]]:
    counters: Dict[str, int] = {}
    method_key = normalize_synthetic_name(method)

    result = []
    for case_item in cases:
        difficulty = case_item["difficulty"]
        current = counters.get(difficulty, 0) + 1
        counters[difficulty] = current
        new_case = dict(case_item)
        new_case["id"] = f"{method_key}__{difficulty}__{str(current).zfill(3)}"
        new_case["source"] = {"method": method, **(case_item.get("source") or {})}
        result.append(new_case)
    return result

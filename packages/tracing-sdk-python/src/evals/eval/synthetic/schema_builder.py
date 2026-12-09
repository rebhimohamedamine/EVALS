from __future__ import annotations

import os
import re
import sqlite3
from typing import Any, Dict, List, Optional

from .llm_client import request_json_from_llm, resolve_synthetic_llm_config


class SeededRandom:
    """Bit-for-bit port of schema-builder.ts's SeededRandom (a simple LCG:
    state = (1664525*state + 1013904223) mod 2**32)."""

    def __init__(self, seed: int):
        self.state = seed & 0xFFFFFFFF

    def next(self) -> float:
        self.state = (1664525 * self.state + 1013904223) & 0xFFFFFFFF
        return self.state / 0x100000000

    def int(self, min_value: int, max_value: int) -> int:
        import math

        return math.floor(self.next() * (max_value - min_value + 1)) + min_value

    def pick(self, values: List[Any]) -> Any:
        index = self.int(0, max(0, len(values) - 1))
        return values[index]


def _normalize_name(value: str) -> str:
    normalized = value.strip().lower()
    normalized = re.sub(r"[^a-z0-9_]+", "_", normalized)
    normalized = re.sub(r"_+", "_", normalized)
    return normalized.strip("_")


def _normalize_table_name(value: str, fallback: str) -> str:
    normalized = _normalize_name(value)
    return normalized if normalized else fallback


def _normalize_column_name(value: str, fallback: str) -> str:
    normalized = _normalize_name(value)
    return normalized if normalized else fallback


def _map_column_type(value: Any) -> str:
    if not isinstance(value, str):
        return "text"
    normalized = value.strip().lower()
    if normalized in ("integer", "int", "bigint", "id"):
        return "integer"
    if normalized in ("number", "double", "float", "decimal"):
        return "number"
    if normalized in ("date", "datetime", "timestamp"):
        return "date"
    if normalized in ("bool", "boolean"):
        return "boolean"
    return "text"


def _quote_identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def _default_schema_spec(domain: str) -> Dict[str, Any]:
    return {
        "domain": domain,
        "description": f"Synthetic relational schema for {domain.replace('_', ' ')} analytics.",
        "tables": [
            {
                "name": "customers",
                "description": "Customer accounts and segmentation.",
                "rowCount": 48,
                "columns": [
                    {"name": "customer_id", "type": "integer", "primaryKey": True},
                    {"name": "customer_name", "type": "text"},
                    {"name": "segment", "type": "text"},
                    {"name": "region", "type": "text"},
                    {"name": "country", "type": "text"},
                ],
            },
            {
                "name": "products",
                "description": "Product catalog.",
                "rowCount": 36,
                "columns": [
                    {"name": "product_id", "type": "integer", "primaryKey": True},
                    {"name": "product_name", "type": "text"},
                    {"name": "category", "type": "text"},
                    {"name": "unit_price", "type": "number"},
                ],
            },
            {
                "name": "orders",
                "description": "Order lines linked to customers and products.",
                "rowCount": 420,
                "columns": [
                    {"name": "order_id", "type": "integer", "primaryKey": True},
                    {"name": "customer_id", "type": "integer", "references": {"table": "customers", "column": "customer_id"}},
                    {"name": "product_id", "type": "integer", "references": {"table": "products", "column": "product_id"}},
                    {"name": "order_date", "type": "date"},
                    {"name": "quantity", "type": "integer"},
                    {"name": "discount_pct", "type": "number"},
                    {"name": "total_amount", "type": "number"},
                ],
            },
        ],
    }


def _validate_tables(domain: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    fallback = _default_schema_spec(domain)
    raw_tables = payload.get("tables") if isinstance(payload.get("tables"), list) else []
    if not raw_tables:
        return fallback

    tables: List[Dict[str, Any]] = []
    for table_index, raw in enumerate(raw_tables):
        if not isinstance(raw, dict):
            continue
        table_name = _normalize_table_name(raw.get("name") if isinstance(raw.get("name"), str) else "", f"table_{table_index + 1}")
        row_count_raw = raw.get("rowCount")
        row_count_raw = int(row_count_raw) if isinstance(row_count_raw, (int, float)) and not isinstance(row_count_raw, bool) else 30
        row_count = max(12, min(600, row_count_raw))
        raw_columns = raw.get("columns") if isinstance(raw.get("columns"), list) else []
        columns: List[Dict[str, Any]] = []

        for column_index, column_raw in enumerate(raw_columns):
            if not isinstance(column_raw, dict):
                continue
            column_name = _normalize_column_name(
                column_raw.get("name") if isinstance(column_raw.get("name"), str) else "",
                f"{table_name}_field_{column_index + 1}",
            )
            column_type = _map_column_type(column_raw.get("type"))
            is_primary_key = column_raw.get("primaryKey") is True
            nullable = column_raw.get("nullable") is True
            references_raw = column_raw.get("references") if isinstance(column_raw.get("references"), dict) else None
            references = None
            if references_raw and isinstance(references_raw.get("table"), str) and isinstance(references_raw.get("column"), str):
                ref_table = _normalize_table_name(references_raw["table"], "")
                ref_column = _normalize_column_name(references_raw["column"], "")
                if ref_table and ref_column:
                    references = {"table": ref_table, "column": ref_column}

            column: Dict[str, Any] = {"name": column_name, "type": column_type}
            if nullable:
                column["nullable"] = True
            if is_primary_key:
                column["primaryKey"] = True
            if references:
                column["references"] = references
            columns.append(column)

        if not columns:
            continue

        has_pk = any(c.get("primaryKey") for c in columns)
        if not has_pk:
            columns.insert(0, {"name": f"{table_name}_id", "type": "integer", "primaryKey": True})

        table: Dict[str, Any] = {"name": table_name, "rowCount": row_count, "columns": columns}
        description = raw.get("description")
        if isinstance(description, str) and description.strip():
            table["description"] = description.strip()
        tables.append(table)

    if not tables:
        return fallback

    description = payload.get("description")
    return {
        "domain": domain,
        "description": description.strip() if isinstance(description, str) and description.strip() else fallback["description"],
        "tables": tables,
    }


def _generate_schema_with_llm(*, domain: str, options: Dict[str, Any]) -> Dict[str, Any]:
    config = resolve_synthetic_llm_config(options.get("llm"))

    payload = request_json_from_llm(
        config=config,
        system_prompt="You design realistic relational analytics schemas. Return JSON only. Keep schema concise and executable.",
        user_prompt=(
            f'Create a realistic relational schema for domain "{domain}". '
            "Return JSON object with keys: description, tables. "
            "Each table needs: name, description, rowCount, columns. "
            "Each column needs: name, type (integer|number|text|date|boolean), nullable(optional), "
            "primaryKey(optional), references(optional {table,column}). "
            "Use at most 5 tables and include useful foreign keys."
        ),
        fallback=lambda: _default_schema_spec(domain),
    )

    return _validate_tables(domain, payload if isinstance(payload, dict) else {})


def _generate_date_from_seed(index: int) -> str:
    day = 1 + (index % 28)
    month = 1 + (index // 28) % 12
    year = 2024 + (index // 365) % 2
    return f"{year}-{str(month).zfill(2)}-{str(day).zfill(2)}"


def _keyword_values(column_name: str) -> Optional[List[str]]:
    name = column_name.lower()
    if "region" in name:
        return ["North America", "Europe", "Asia Pacific", "Africa", "South America"]
    if "country" in name:
        return ["United States", "Germany", "Tunisia", "Japan", "Brazil", "United Kingdom"]
    if "segment" in name:
        return ["Enterprise", "Mid-Market", "SMB"]
    if "category" in name:
        return ["Electronics", "Furniture", "Software", "Services", "Accessories"]
    if "status" in name:
        return ["Pending", "Completed", "Cancelled", "Processing"]
    if "channel" in name:
        return ["Online", "Retail", "Partner"]
    if "city" in name:
        return ["Tunis", "Berlin", "Toronto", "Singapore", "Chicago"]
    return None


def _create_text_value(*, table_name: str, column_name: str, row_index: int, rng: SeededRandom) -> str:
    values = _keyword_values(column_name)
    if values:
        return values[(row_index + rng.int(0, len(values) - 1)) % len(values)]
    normalized_table = table_name.replace("_", " ")
    normalized_column = column_name.replace("_", " ")
    return f"{normalized_table} {normalized_column} {row_index + 1}"


def _create_numeric_value(*, column_name: str, row_index: int, rng: SeededRandom, is_integer: bool) -> float:
    lower_name = column_name.lower()

    if "price" in lower_name or "amount" in lower_name or "revenue" in lower_name:
        base = 40 + rng.int(0, 900)
        with_spread = base + (row_index % 17) * 3
        return round(with_spread) if is_integer else round(with_spread * 100) / 100

    if "discount" in lower_name or "ratio" in lower_name or "pct" in lower_name or "percent" in lower_name:
        value = rng.int(0, 35)
        return value if is_integer else round(value * 10) / 10

    if "quantity" in lower_name or "count" in lower_name:
        return rng.int(1, 12)

    generic = 10 + rng.int(0, 500) + (row_index % 11)
    return generic if is_integer else round(generic * 100) / 100


def _create_rows_from_schema(*, schema: Dict[str, Any], seed: int) -> Dict[str, List[Dict[str, Any]]]:
    rng = SeededRandom(seed)
    rows_by_table: Dict[str, List[Dict[str, Any]]] = {}

    primary_key_by_table: Dict[str, str] = {}
    for table in schema["tables"]:
        pk = next((c["name"] for c in table["columns"] if c.get("primaryKey")), None)
        if pk:
            primary_key_by_table[table["name"]] = pk

    for table in schema["tables"]:
        table_rows: List[Dict[str, Any]] = []
        primary_key = primary_key_by_table.get(table["name"])

        for row_index in range(table["rowCount"]):
            row: Dict[str, Any] = {}

            for column in table["columns"]:
                if column.get("primaryKey"):
                    row[column["name"]] = row_index + 1
                    continue

                references = column.get("references")
                if references:
                    referenced_rows = rows_by_table.get(references["table"])
                    referenced_pk = primary_key_by_table.get(references["table"])
                    if referenced_rows and referenced_pk:
                        pick = referenced_rows[rng.int(0, len(referenced_rows) - 1)]
                        row[column["name"]] = pick.get(referenced_pk)
                        continue

                if column.get("nullable") and rng.next() < 0.05:
                    row[column["name"]] = None
                    continue

                column_type = column["type"]
                if column_type == "integer":
                    row[column["name"]] = _create_numeric_value(column_name=column["name"], row_index=row_index, rng=rng, is_integer=True)
                elif column_type == "number":
                    row[column["name"]] = _create_numeric_value(column_name=column["name"], row_index=row_index, rng=rng, is_integer=False)
                elif column_type == "boolean":
                    row[column["name"]] = (row_index + rng.int(0, 1)) % 2 == 0
                elif column_type == "date":
                    row[column["name"]] = _generate_date_from_seed(row_index + rng.int(0, 180))
                else:
                    row[column["name"]] = _create_text_value(table_name=table["name"], column_name=column["name"], row_index=row_index, rng=rng)

            if primary_key and row.get(primary_key) is None:
                row[primary_key] = row_index + 1
            table_rows.append(row)

        rows_by_table[table["name"]] = table_rows

    return rows_by_table


def _sql_type_for_column(column_type: str) -> str:
    if column_type == "integer":
        return "INTEGER"
    if column_type == "number":
        return "REAL"
    if column_type == "boolean":
        return "INTEGER"
    if column_type == "date":
        return "TEXT"
    return "TEXT"


def _write_sqlite(*, sqlite_path: str, schema: Dict[str, Any], rows_by_table: Dict[str, List[Dict[str, Any]]]) -> None:
    os.makedirs(os.path.dirname(sqlite_path), exist_ok=True)
    if os.path.exists(sqlite_path):
        os.remove(sqlite_path)

    conn = sqlite3.connect(sqlite_path)
    try:
        for table in schema["tables"]:
            column_defs = []
            for column in table["columns"]:
                parts = [f'{_quote_identifier(column["name"])} {_sql_type_for_column(column["type"])}']
                if column.get("primaryKey"):
                    parts.append("PRIMARY KEY")
                if not column.get("nullable") and not column.get("primaryKey"):
                    parts.append("NOT NULL")
                column_defs.append(" ".join(parts))
            conn.execute(f'CREATE TABLE {_quote_identifier(table["name"])} ({", ".join(column_defs)})')

            rows = rows_by_table.get(table["name"]) or []
            if not rows:
                continue
            column_names = [c["name"] for c in table["columns"]]
            placeholders = ", ".join("?" for _ in column_names)
            columns_sql = ", ".join(_quote_identifier(c) for c in column_names)
            values = [tuple(row.get(name) for name in column_names) for row in rows]
            conn.executemany(
                f'INSERT INTO {_quote_identifier(table["name"])} ({columns_sql}) VALUES ({placeholders})',
                values,
            )
        conn.commit()
    finally:
        conn.close()


def build_synthetic_schema_and_sqlite(
    *, options: Dict[str, Any], sqlite_path: str, schema: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    domain = _normalize_name(options["domain"])
    resolved_schema = schema if schema is not None else _generate_schema_with_llm(domain=domain, options=options)
    rows_by_table = _create_rows_from_schema(schema=resolved_schema, seed=options.get("seed") if options.get("seed") is not None else 42)
    _write_sqlite(sqlite_path=sqlite_path, schema=resolved_schema, rows_by_table=rows_by_table)
    return resolved_schema

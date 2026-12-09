from __future__ import annotations

import re
from typing import List

from ...runner import _extract_sql_from_text

SQL_KEYWORDS = [
    "JOIN",
    "LEFT JOIN",
    "RIGHT JOIN",
    "INNER JOIN",
    "OUTER JOIN",
    "GROUP BY",
    "HAVING",
    "ORDER BY",
    "LIMIT",
    "DISTINCT",
    "COUNT",
    "SUM",
    "AVG",
    "MAX",
    "MIN",
    "LIKE",
    "IN",
    "EXISTS",
    "UNION",
    "INTERSECT",
    "EXCEPT",
    "WHERE",
    "CASE",
    "ON",
    "BETWEEN",
]


def _dedupe(items: List[str]) -> List[str]:
    seen: List[str] = []
    for item in items:
        if item not in seen:
            seen.append(item)
    return seen


def extract_sql_from_agent_output(output: str) -> str:
    return _extract_sql_from_text(output or "").strip()


def normalize_sql(sql: str) -> str:
    text = extract_sql_from_agent_output(sql)
    text = re.sub(r"--.*$", "", text, flags=re.MULTILINE)
    text = re.sub(r"/\*[\s\S]*?\*/", " ", text)
    text = re.sub(r";+\s*$", "", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip().lower()


def extract_select_columns(sql: str) -> List[str]:
    normalized = re.sub(r"\s+", " ", extract_sql_from_agent_output(sql)).strip()
    match = re.match(r"^\s*(?:with\b[\s\S]+?\)\s*)?select\s+(.+?)\s+from\b", normalized, re.IGNORECASE)
    if not match or not match.group(1):
        return []

    raw_columns = []
    for part in match.group(1).split(","):
        part = re.sub(r"\bas\s+[a-z_][a-z0-9_]*$", "", part, flags=re.IGNORECASE)
        part = re.sub(r"[\"'`]", "", part).strip().lower()
        if part:
            raw_columns.append(part)

    return _dedupe(raw_columns)


def extract_sql_keywords(sql: str) -> List[str]:
    upper = extract_sql_from_agent_output(sql).upper()
    return [keyword for keyword in SQL_KEYWORDS if keyword in upper]


def bird_keyword_coverage(generated_output: str, golden_sql: str) -> float:
    golden_keywords = extract_sql_keywords(golden_sql)
    if not golden_keywords:
        return 1.0

    agent_keywords = set(extract_sql_keywords(generated_output))
    matched = sum(1 for keyword in golden_keywords if keyword in agent_keywords)
    return matched / len(golden_keywords)

#!/usr/bin/env python3
"""Download the gated BEAVER text-to-SQL benchmark from Hugging Face.

BEAVER (https://beaverbench.github.io/) is a gated dataset hosted at
- https://huggingface.co/datasets/beaverbench/beaver-query
- https://huggingface.co/datasets/beaverbench/beaver-table

You must first authenticate with the Hub:
    huggingface-cli login

This script mirrors the contract of the upstream
beaverbench/beaver `data/download_hf.py`: for each requested dataset
(dw, dw_real, neutron, nova) it produces `dev.json` (all questions),
`dev_tables.json` (all tables), and `dev_sampled.json` (a subset of
size `--sample`) under `<output-dir>/<dataset>/`.

In addition to the question/schema metadata, this script also downloads
the underlying database content so benchmark SQL can actually be executed
and graded, not just read. The `beaverbench/beaver-table` repo hosts a
single gated archive, `beaver_db.zip`, containing an anonymized MySQL
dump of every BEAVER database. Since the archive's internal layout isn't
part of any documented contract, this script discovers database
boundaries by scanning dump files for `CREATE DATABASE` / `USE`
statements rather than assuming a fixed structure, and reorganizes the
result into `<output-dir>/datasources/<db_id>/`, one folder per logical
database, alongside a `datasources/manifest.json` index. Use
`--skip-databases` to opt out of this (metadata-only, much faster), or
`--force-databases` to redo the extraction/organization step.

It prints a single JSON line on stdout describing the produced files so
the qwery-eval backend can locate them.

Usage:
    python download-beaver.py --dataset dw --sample 100 \\
        --output-dir ./out [--cache-dir ~/.cache/hf]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import zipfile
from pathlib import Path
from typing import Any

try:
    from huggingface_hub import hf_hub_download
except ImportError as exc:  # pragma: no cover
    sys.stderr.write(
        "huggingface_hub is required. Install with: pip install huggingface_hub\n"
    )
    raise exc

try:
    import pyarrow.parquet as pq
except ImportError as exc:  # pragma: no cover
    sys.stderr.write(
        "pyarrow is required. read the parquet BEAVER files. "
        "Install with: pip install pyarrow\n"
    )
    raise exc

QUERY_REPO = "beaverbench/beaver-query"
TABLE_REPO = "beaverbench/beaver-table"
DATASETS = ["dw", "dw_real", "neutron", "nova"]

# Datasets without a dedicated table parquet in beaverbench/beaver-table.
TABLE_MISSING = {"dw_real"}

# `dw_real` is a second, harder question set evaluated against the SAME
# underlying database as `dw` (the upstream beaver_db.zip archive ships no
# `dw_real.sql` dump — only dw.sql/neutron.sql/nova.sql exist). Map it so
# downstream code (row db_id, MySQL loading) resolves to the database that
# actually exists instead of a nonexistent "dw_real" one.
DATASET_DB_ALIAS = {"dw_real": "dw"}

# Single gated archive in beaverbench/beaver-table holding the anonymized
# MySQL dump for every BEAVER database.
DB_ARCHIVE_FILENAME = "beaver_db.zip"

CREATE_DATABASE_RE = re.compile(
    r"CREATE\s+DATABASE\b[^;]*?`?([A-Za-z0-9_]+)`?[^;]*;",
    re.IGNORECASE,
)
USE_DATABASE_RE = re.compile(r"USE\s+`?([A-Za-z0-9_]+)`?\s*;", re.IGNORECASE)
CREATE_TABLE_RE = re.compile(
    r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_]+)`?",
    re.IGNORECASE,
)


def _coerce_json(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def _parquet_filename(dataset: str) -> str:
    return f"data/{dataset}-00000-of-00001.parquet"


def _load_rows(repo: str, dataset: str, cache_dir: str | None) -> list[dict[str, Any]]:
    path = hf_hub_download(
        repo_id=repo,
        filename=_parquet_filename(dataset),
        repo_type="dataset",
        cache_dir=cache_dir,
    )
    table = pq.read_table(path)
    return table.to_pylist()


def _filter_by_dataset(rows: list[dict[str, Any]], dataset: str) -> list[dict[str, Any]]:
    # _load_rows already fetched the partition scoped to this dataset
    # (data/<dataset>-...parquet), so a row with no db-identifying field at
    # all is trusted as belonging to it rather than requiring the dataset
    # name to literally appear in the question text (that heuristic silently
    # dropped every row for datasets like `dw_real`, whose rows carry no such
    # field, or carry the aliased database's id instead of the dataset name).
    alias = DATASET_DB_ALIAS.get(dataset, dataset)
    out: list[dict[str, Any]] = []
    for row in rows:
        db = row.get("db") or row.get("db_source") or row.get("dataset") or row.get("db_id")
        if db is None:
            out.append(row)
            continue
        if db == dataset or db == alias:
            out.append(row)
    return out


def _normalize_query_row(row: dict[str, Any], dataset: str) -> dict[str, Any]:
    # BEAVER's parquet stores array/object columns as JSON strings; the
    # qwery-eval backend reads them as native structures, so decode them.
    decoded = dict(row)
    for key in (
        "tables",
        "join_keys",
        "column_mapping",
        "domain_knowledge",
        "sub_questions",
        "sub_sqls",
    ):
        if key in decoded and isinstance(decoded[key], str):
            decoded[key] = _coerce_json(decoded[key])
    # Rename `db` -> `db_id` so the backend's stringFromFirst(["db_id", ...])
    # resolves the database id instead of falling back to the dataset name.
    if "db" in decoded and "db_id" not in decoded:
        decoded["db_id"] = decoded.pop("db")
    # Datasets aliased to a shared database (e.g. dw_real -> dw) must resolve
    # to the database that actually exists, regardless of what the raw row
    # itself carries (or doesn't) in `db`/`db_id`.
    if dataset in DATASET_DB_ALIAS:
        decoded["db_id"] = DATASET_DB_ALIAS[dataset]
    # The backend reads `subquery_decomposition`; expose the sub-queries/sqls
    # under that name so setting-2 context enrichment works.
    if "subquery_decomposition" not in decoded and (
        "sub_questions" in decoded or "sub_sqls" in decoded
    ):
        decoded["subquery_decomposition"] = {
            "sub_questions": decoded.get("sub_questions"),
            "sub_sqls": decoded.get("sub_sqls"),
        }
    return decoded


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)


def _database_ids_referenced(query_rows: list[dict[str, Any]], dataset: str) -> list[str]:
    ids: set[str] = set()
    for row in query_rows:
        db_id = row.get("db_id") or row.get("db_source") or dataset
        if isinstance(db_id, str) and db_id:
            ids.add(db_id)
    return sorted(ids)


def _download_database_archive(cache_dir: str | None) -> Path:
    try:
        path = hf_hub_download(
            repo_id=TABLE_REPO,
            filename=DB_ARCHIVE_FILENAME,
            repo_type="dataset",
            cache_dir=cache_dir,
        )
    except Exception as exc:  # noqa: BLE001 - surface a precise remediation hint
        raise RuntimeError(
            f"Failed to download {DB_ARCHIVE_FILENAME} from {TABLE_REPO}. "
            "This is a gated file: visit "
            f"https://huggingface.co/datasets/{TABLE_REPO} to accept the "
            "dataset terms, then run `huggingface-cli login`. "
            f"Underlying error: {exc}"
        ) from exc
    return Path(path)


def _extract_archive(archive_path: Path, staging_dir: Path) -> Path:
    marker = staging_dir / ".extracted"
    if marker.exists():
        return staging_dir
    staging_dir.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive_path) as zf:
        zf.extractall(staging_dir)
    marker.write_text(archive_path.name, encoding="utf-8")
    return staging_dir


def _iter_sql_files(root: Path) -> list[Path]:
    # Archives built on macOS carry __MACOSX/ and AppleDouble resource-fork
    # files (e.g. "._dw.sql") alongside the real dumps; both would otherwise
    # be picked up by the "*.sql" glob and mistaken for real database content.
    return sorted(
        p
        for p in root.rglob("*.sql")
        if p.is_file()
        and "__MACOSX" not in p.parts
        and not p.name.startswith("._")
    )


def _split_sql_dump_by_database(text: str) -> dict[str, str]:
    """Split a MySQL dump into per-database chunks.

    mysqldump emits `CREATE DATABASE ...;` / `USE ...;` boundaries when
    dumping multiple databases at once. We discover those boundaries
    dynamically instead of assuming a fixed archive layout, since the
    upstream archive's structure isn't a documented contract.
    """
    boundaries: list[tuple[int, str]] = []
    for match in CREATE_DATABASE_RE.finditer(text):
        boundaries.append((match.start(), match.group(1)))
    for match in USE_DATABASE_RE.finditer(text):
        boundaries.append((match.start(), match.group(1)))
    if not boundaries:
        return {}
    boundaries.sort(key=lambda item: item[0])

    preamble = text[: boundaries[0][0]]
    segments_by_name: dict[str, list[str]] = {}
    for index, (start, name) in enumerate(boundaries):
        end = boundaries[index + 1][0] if index + 1 < len(boundaries) else len(text)
        segments_by_name.setdefault(name, []).append(text[start:end])

    return {name: preamble + "".join(parts) for name, parts in segments_by_name.items()}


def _fallback_database_name(sql_path: Path, staging_dir: Path) -> str:
    parent = sql_path.parent
    if parent != staging_dir:
        return parent.name
    return sql_path.stem


def _organize_databases(staging_dir: Path, databases_dir: Path) -> dict[str, Any]:
    manifest: dict[str, dict[str, Any]] = {}

    for sql_path in _iter_sql_files(staging_dir):
        text = sql_path.read_text(encoding="utf-8", errors="replace")
        chunks = _split_sql_dump_by_database(text)
        if not chunks:
            chunks = {_fallback_database_name(sql_path, staging_dir): text}

        for db_id, chunk_text in chunks.items():
            db_dir = databases_dir / db_id
            db_dir.mkdir(parents=True, exist_ok=True)
            out_path = db_dir / f"{sql_path.stem}.sql"
            out_path.write_text(chunk_text, encoding="utf-8")

            entry = manifest.setdefault(
                db_id,
                {"format": "mysql-dump", "files": [], "tables": [], "sizeBytes": 0},
            )
            entry["files"].append(f"{db_id}/{out_path.name}")
            entry["sizeBytes"] += out_path.stat().st_size
            tables = set(entry["tables"])
            tables.update(CREATE_TABLE_RE.findall(chunk_text))
            entry["tables"] = sorted(tables)

    return {"format": "mysql-dump", "sourceArchive": DB_ARCHIVE_FILENAME, "databases": manifest}


def _ensure_databases(
    output_dir: Path, cache_dir: str | None, force: bool
) -> dict[str, Any]:
    databases_dir = output_dir / "datasources"
    manifest_path = databases_dir / "manifest.json"

    if not force and manifest_path.exists():
        with open(manifest_path, "r", encoding="utf-8") as handle:
            manifest = json.load(handle)
        return {
            "dir": str(databases_dir),
            "manifest": str(manifest_path),
            "count": len(manifest.get("databases", {})),
            "databases": manifest.get("databases", {}),
        }

    archive_path = _download_database_archive(cache_dir)
    staging_dir = output_dir / "_raw" / "beaver_db"
    if force:
        marker = staging_dir / ".extracted"
        if marker.exists():
            marker.unlink()
    extracted_root = _extract_archive(archive_path, staging_dir)

    databases_dir.mkdir(parents=True, exist_ok=True)
    manifest = _organize_databases(extracted_root, databases_dir)
    _write_json(manifest_path, manifest)

    return {
        "dir": str(databases_dir),
        "manifest": str(manifest_path),
        "count": len(manifest["databases"]),
        "databases": manifest["databases"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Download BEAVER from Hugging Face.")
    parser.add_argument(
        "--dataset",
        nargs="*",
        default=DATASETS,
        help="Beaver dataset(s) to download (dw, dw_real, neutron, nova).",
    )
    parser.add_argument(
        "--sample",
        type=int,
        default=None,
        help="Also write dev_sampled.json with this many questions per dataset.",
    )
    parser.add_argument(
        "--output-dir",
        required=True,
        help="Root output directory; per-dataset files go in <output-dir>/<dataset>/.",
    )
    parser.add_argument(
        "--cache-dir",
        default=None,
        help="Optional Hugging Face cache directory.",
    )
    parser.add_argument(
        "--skip-databases",
        action="store_true",
        help="Skip downloading the underlying database content (metadata only).",
    )
    parser.add_argument(
        "--force-databases",
        action="store_true",
        help="Re-download/re-extract/re-organize the database archive even if cached.",
    )
    args = parser.parse_args()

    if os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN"):
        pass

    # The qwery-eval backend joins multiple datasets with commas into a single
    # `--dataset` argument (e.g. "dw,neutron"). `nargs="*"` captures that as one
    # string, so split on commas to normalize.
    requested: list[str] = []
    for part in args.dataset:
        requested.extend(p.strip() for p in part.split(",") if p.strip())
    requested = requested or list(DATASETS)

    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    produced: dict[str, Any] = {
        "datasets": [],
        "outputDir": str(output_dir),
        "cacheDir": args.cache_dir,
    }

    per_dataset_rows: dict[str, list[dict[str, Any]]] = {}

    for dataset in requested:
        ds_dir = output_dir / dataset
        ds_dir.mkdir(parents=True, exist_ok=True)

        query_rows = [
            _normalize_query_row(row, dataset)
            for row in _filter_by_dataset(
                _load_rows(QUERY_REPO, dataset, args.cache_dir), dataset
            )
        ]
        if not query_rows:
            sys.stderr.write(
                f"warning: dataset '{dataset}' produced 0 question rows after "
                "filtering — check _filter_by_dataset / the upstream parquet "
                "schema for this split before trusting downstream row counts\n"
            )
        per_dataset_rows[dataset] = query_rows

        if dataset in TABLE_MISSING:
            table_rows: list[dict[str, Any]] = []
        else:
            table_rows = _filter_by_dataset(
                _load_rows(TABLE_REPO, dataset, args.cache_dir), dataset
            )

        _write_json(ds_dir / "dev.json", query_rows)
        _write_json(ds_dir / "dev_tables.json", table_rows)

        files = {
            "dev": str(ds_dir / "dev.json"),
            "devTables": str(ds_dir / "dev_tables.json"),
        }

        if args.sample is not None and args.sample > 0:
            sampled = query_rows[: args.sample]
            _write_json(ds_dir / "dev_sampled.json", sampled)
            files["devSampled"] = str(ds_dir / "dev_sampled.json")

        produced["datasets"].append(
            {"name": dataset, "rowCount": len(query_rows), "tableCount": len(table_rows), "files": files}
        )

    if not args.skip_databases:
        databases = _ensure_databases(output_dir, args.cache_dir, args.force_databases)
        produced["databases"] = databases

        available_ids = set(databases["databases"].keys())
        for dataset_entry in produced["datasets"]:
            referenced = set(
                _database_ids_referenced(per_dataset_rows[dataset_entry["name"]], dataset_entry["name"])
            )
            dataset_entry["files"]["databaseIds"] = sorted(referenced & available_ids)
            missing = sorted(referenced - available_ids)
            if missing:
                dataset_entry["files"]["missingDatabaseIds"] = missing

    sys.stdout.write(json.dumps(produced) + "\n")


if __name__ == "__main__":
    main()

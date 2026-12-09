from __future__ import annotations

import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from evals.eval.synthetic.dataset_creator import (
    _load_goldens,
    _load_trajectory_logs,
    _maybe_sql,
    _to_schema,
    create_synthetic_multi_turn_dataset_from_input,
    create_synthetic_single_turn_dataset_from_input,
)


class ToSchemaTests(unittest.TestCase):
    def test_string_only_tables_get_default_columns(self):
        schema = _to_schema({"schema": {"name": "shop", "tables": ["customers"]}})
        table = schema["tables"][0]
        self.assertEqual(table["name"], "customers")
        self.assertEqual([c["name"] for c in table["columns"]], ["customer_id", "name", "created_at"])
        self.assertTrue(table["columns"][0]["primaryKey"])

    def test_relationships_wire_foreign_keys(self):
        schema = _to_schema({
            "schema": {
                "name": "shop",
                "tables": ["customers", {"name": "orders", "columns": ["order_id", "customer_id", "total_amount"]}],
                "relationships": ["customers.orders"],
            }
        })
        orders = next(t for t in schema["tables"] if t["name"] == "orders")
        fk_column = next(c for c in orders["columns"] if c["name"] == "customer_id")
        self.assertEqual(fk_column["references"], {"table": "customers", "column": "customer_id"})

    def test_full_schema_passthrough(self):
        full = {"domain": "x", "description": "d", "tables": [{"name": "t", "rowCount": 10, "columns": []}]}
        result = _to_schema({"schema": full})
        self.assertIs(result, full)

    def test_returns_none_when_no_schema_given(self):
        self.assertIsNone(_to_schema({}))


class MaybeSqlTests(unittest.TestCase):
    def test_extracts_direct_select(self):
        self.assertEqual(_maybe_sql("SELECT * FROM t;"), "SELECT * FROM t")

    def test_extracts_from_fenced_block(self):
        self.assertEqual(_maybe_sql("here:\n```sql\nSELECT 1\n```"), "SELECT 1")

    def test_extracts_from_preferred_dict_key(self):
        self.assertEqual(_maybe_sql({"sql": "SELECT 1", "other": "SELECT 2"}), "SELECT 1")

    def test_searches_list_items(self):
        self.assertEqual(_maybe_sql(["not sql", "SELECT 1"]), "SELECT 1")

    def test_returns_none_for_non_sql_text(self):
        self.assertIsNone(_maybe_sql("just some text"))


class LoadTrajectoryLogsTests(unittest.TestCase):
    def test_direct_traces_input_is_normalized(self):
        logs = _load_trajectory_logs({
            "traces": [{"userQuestion": "How many orders?", "agentSql": "SELECT COUNT(*) FROM orders"}],
        })
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]["userQuestion"], "How many orders?")

    def test_content_fallback_when_no_traces(self):
        logs = _load_trajectory_logs({"content": [{"user_question": "hi", "agent_sql": "SELECT 1"}]})
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]["userQuestion"], "hi")

    def test_file_source_loads_from_disk(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as f:
            json.dump({"content": [{"user_question": "from file", "agent_sql": "SELECT 2"}]}, f)
            path = f.name
        try:
            logs = _load_trajectory_logs({"trajectory_logs": path})
            self.assertEqual(len(logs), 1)
            self.assertEqual(logs[0]["userQuestion"], "from file")
        finally:
            os.unlink(path)

    def test_missing_file_falls_back_to_direct_input(self):
        logs = _load_trajectory_logs({
            "traces": [{"userQuestion": "backup", "agentSql": "SELECT 1"}],
            "trajectory_logs": "/does/not/exist.json",
        })
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]["userQuestion"], "backup")


class LoadGoldensTests(unittest.TestCase):
    def test_direct_goldens_normalized(self):
        goldens = _load_goldens({"goldens": [{"id": "g1", "input": "how many?", "goldenSql": "SELECT 1"}]})
        self.assertEqual(len(goldens), 1)
        self.assertEqual(goldens[0]["expectedBehavior"], "answer")

    def test_existing_goldens_fallback(self):
        goldens = _load_goldens({"existing_goldens": [{"id": "g1", "question": "how many?", "expected_sql": "SELECT 1"}]})
        self.assertEqual(len(goldens), 1)
        self.assertEqual(goldens[0]["input"], "how many?")


class DatasetRecordingHandler(BaseHTTPRequestHandler):
    records = []

    def do_GET(self):
        self._json({"datasets": []})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload})
        if self.path in ("/evaluation/datasets", "/evaluation/conversations/datasets"):
            self._json({"id": "ds-1", "name": payload.get("name")})
            return
        if self.path == "/evaluation/datasets/ds-1/examples":
            rows = [{"id": f"ex-{i + 1}"} for i, _ in enumerate(payload["examples"])]
            self._json({"count": len(rows), "examples": rows})
            return
        if self.path == "/evaluation/conversations/datasets/ds-1/examples":
            rows = [{"id": f"ex-{i + 1}"} for i, _ in enumerate(payload["examples"])]
            self._json({"count": len(rows), "examples": rows})
            return
        self._json({})

    def log_message(self, *_args):
        return None

    def _json(self, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class DatasetCreatorEndToEndTests(unittest.TestCase):
    def setUp(self):
        DatasetRecordingHandler.records = []
        self.server = HTTPServer(("127.0.0.1", 0), DatasetRecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        self._cwd = os.getcwd()
        self._tmp = tempfile.mkdtemp()
        os.chdir(self._tmp)

    def tearDown(self):
        os.chdir(self._cwd)
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_create_single_turn_dataset_pushes_generated_rows(self):
        create_synthetic_single_turn_dataset_from_input({
            "method": "from_scratch",
            "schema": {"name": "shop", "tables": ["customers", "orders"]},
            "agent_role": "shop analyst",
            "baseUrl": self.base_url,
        })
        upload = next(r for r in DatasetRecordingHandler.records if r["path"] == "/evaluation/datasets/ds-1/examples")
        self.assertEqual(len(upload["payload"]["examples"]), 13)
        first_example_metadata = upload["payload"]["examples"][0]["metadata"]
        self.assertEqual(first_example_metadata["method"], "from_scratch")

    def test_create_multi_turn_dataset_pushes_conversations(self):
        create_synthetic_multi_turn_dataset_from_input({
            "method": "from_scratch",
            "schema": {"name": "shop", "tables": ["customers", "orders"]},
            "agent_role": "shop analyst",
            "baseUrl": self.base_url,
        })
        upload = next(r for r in DatasetRecordingHandler.records if r["path"] == "/evaluation/conversations/datasets/ds-1/examples")
        self.assertGreater(len(upload["payload"]["examples"]), 0)
        first_turns = upload["payload"]["examples"][0]["turns"]
        self.assertEqual(len(first_turns), 2)


if __name__ == "__main__":
    unittest.main()

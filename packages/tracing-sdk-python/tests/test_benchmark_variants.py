from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

from evals.eval.benchmark import (
    load_bird_benchmark,
    load_bird_dev_benchmark,
    load_bird_mini_benchmark,
    load_bird_train_benchmark,
    load_wiki_sql_benchmark,
)
from evals.eval.client import EvalClient


class BenchmarkRecordingHandler(BaseHTTPRequestHandler):
    records = []

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload})
        self._json({"dataset": {"id": "ds-1"}, "examples": [], "versionId": "v1"})

    def log_message(self, *_args):
        return None

    def _json(self, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class BenchmarkVariantWrapperTests(unittest.TestCase):
    def setUp(self):
        BenchmarkRecordingHandler.records = []
        self.server = HTTPServer(("127.0.0.1", 0), BenchmarkRecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.client = EvalClient(f"http://127.0.0.1:{self.server.server_port}", "key")

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_load_bird_mini_benchmark_fills_defaults(self):
        load_bird_mini_benchmark(self.client)
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["path"], "/datasource/benchmark/bird-mini")
        self.assertEqual(record["payload"]["split"], "mini_dev_sqlite")
        self.assertEqual(record["payload"]["datasetName"], "benchmark-bird-mini-mini_dev_sqlite-all")
        self.assertTrue(record["payload"]["appendBenchmarkFile"])
        self.assertFalse(record["payload"]["forceReimport"])

    def test_load_bird_dev_benchmark_fills_defaults(self):
        load_bird_dev_benchmark(self.client)
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["path"], "/datasource/benchmark/bird-dev")
        self.assertEqual(record["payload"]["split"], "dev_20251106")

    def test_load_bird_train_benchmark_fills_defaults(self):
        load_bird_train_benchmark(self.client)
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["path"], "/datasource/benchmark/bird-train")
        self.assertEqual(record["payload"]["split"], "train")

    def test_load_bird_benchmark_aliases_mini(self):
        load_bird_benchmark(self.client)
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["path"], "/datasource/benchmark/bird-mini")

    def test_load_bird_mini_benchmark_forwards_optional_fields_only_when_present(self):
        load_bird_mini_benchmark(self.client, body={"limit": 10, "tasks": ["financial"]})
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["payload"]["limit"], 10)
        self.assertEqual(record["payload"]["tasks"], ["financial"])
        self.assertNotIn("difficulty", record["payload"])

    def test_load_bird_mini_benchmark_body_overrides_defaults(self):
        load_bird_mini_benchmark(self.client, body={"split": "mini_dev_mysql", "datasetName": "custom-name"})
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["payload"]["split"], "mini_dev_mysql")
        self.assertEqual(record["payload"]["datasetName"], "custom-name")

    def test_load_wiki_sql_benchmark_fills_defaults(self):
        load_wiki_sql_benchmark(self.client)
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["path"], "/datasource/benchmark/wikisql")
        self.assertEqual(record["payload"]["split"], "dev")
        self.assertEqual(record["payload"]["datasetName"], "benchmark-wikisql-dev-all")
        self.assertTrue(record["payload"]["appendBenchmarkFile"])

    def test_load_wiki_sql_benchmark_forwards_table_ids(self):
        load_wiki_sql_benchmark(self.client, body={"tableIds": ["t1", "t2"]})
        record = BenchmarkRecordingHandler.records[0]
        self.assertEqual(record["payload"]["tableIds"], ["t1", "t2"])


if __name__ == "__main__":
    unittest.main()

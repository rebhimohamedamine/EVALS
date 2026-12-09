from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest
from unittest import mock

from urllib import request as urlrequest

from evals.eval.benchmarks.bird import bird_loader
from evals.eval.benchmarks.bird.bird_benchmark import BirdBenchmark

_REAL_URLOPEN = urlrequest.urlopen

ROWS_RESPONSE = {
    "num_rows_total": 1,
    "rows": [
        {
            "row_idx": 0,
            "row": {
                "db_id": "california_schools",
                "question": "How many schools are there?",
                "SQL": "SELECT COUNT(*) FROM schools",
                "evidence": "",
                "difficulty": "simple",
                "question_id": 1,
            },
        },
    ],
}
SPLITS_RESPONSE = {"splits": [{"dataset": "birdsql/bird_mini_dev", "config": "default", "split": "mini_dev_sqlite"}]}


class _FakeResponse:
    def __init__(self, body):
        self._body = json.dumps(body).encode("utf-8")

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def _fake_urlopen(url, *args, **kwargs):
    url_str = url if isinstance(url, str) else url.full_url
    if "datasets-server.huggingface.co" not in url_str:
        # Not a HuggingFace call (e.g. the eval backend test server) — pass through.
        return _REAL_URLOPEN(url, *args, **kwargs)
    if "splits" in url_str:
        return _FakeResponse(SPLITS_RESPONSE)
    if "rows" in url_str:
        if not getattr(_fake_urlopen, "_served", False):
            _fake_urlopen._served = True
            return _FakeResponse(ROWS_RESPONSE)
        return _FakeResponse({"rows": [], "num_rows_total": 1})
    return _FakeResponse({})


class EvalBackendHandler(BaseHTTPRequestHandler):
    records = []

    def do_GET(self):
        self._json({})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload})
        if self.path == "/evaluation/datasets":
            self._json({"id": "ds-1", "name": payload["name"]})
            return
        if self.path == "/evaluation/datasets/ds-1/examples":
            rows = [{"id": f"ex-{i + 1}"} for i, _ in enumerate(payload["examples"])]
            self._json({"count": len(rows), "examples": rows})
            return
        if self.path == "/evaluation/runs":
            self._json({"id": "run-1"})
            return
        if self.path == "/evaluation/runs/run-1/execute-inline":
            results = [
                {
                    "generatedOutput": output["generatedOutput"],
                    "groundTruth": "SELECT COUNT(*) FROM schools",
                    "score": 0.9,
                    "passed": True,
                    "metrics": [{"metric": "sql_normalized_match", "score": 1, "passed": True}],
                }
                for output in payload["outputs"]
            ]
            self._json({"results": results})
            return
        self._json({})

    def do_PATCH(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload, "method": "PATCH"})
        self._json({"ok": True})

    def log_message(self, *_args):
        return None

    def _json(self, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class BirdBenchmarkTests(unittest.TestCase):
    def setUp(self):
        EvalBackendHandler.records = []
        self.server = HTTPServer(("127.0.0.1", 0), EvalBackendHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        _fake_urlopen._served = False

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_evaluate_runs_suite_and_patches_benchmark_meta(self):
        def agent(question: str) -> str:
            return "SELECT COUNT(*) FROM schools"

        with mock.patch.object(bird_loader.urlrequest, "urlopen", side_effect=_fake_urlopen):
            benchmark = BirdBenchmark({"variant": "bird-mini"})
            benchmark.evaluate(agent, {"baseUrl": self.base_url})

        self.assertEqual(benchmark.run_id, "run-1")
        self.assertEqual(len(benchmark.results), 1)
        self.assertEqual(benchmark.results[0]["dbId"], "california_schools")
        self.assertAlmostEqual(benchmark.overall_score, 0.9)
        self.assertIn("california_schools", benchmark.task_scores)
        self.assertAlmostEqual(benchmark.difficulty_breakdown["simple"], 0.9)
        self.assertIsNone(benchmark.difficulty_breakdown["moderate"])

        patch_call = next(r for r in EvalBackendHandler.records if r.get("method") == "PATCH")
        self.assertEqual(patch_call["path"], "/evaluation/runs/run-1/benchmark-meta")
        self.assertEqual(patch_call["payload"]["benchmark_meta"]["benchmarkId"], "bird-mini")

        upload_call = next(r for r in EvalBackendHandler.records if r["path"] == "/evaluation/datasets/ds-1/examples")
        self.assertEqual(upload_call["payload"]["examples"][0]["groundTruth"], "SELECT COUNT(*) FROM schools")

    def test_evaluate_supports_per_db_agent_factory(self):
        seen_db_ids = []

        def agent_factory(db_id: str):
            seen_db_ids.append(db_id)

            def agent(question: str) -> str:
                return "SELECT COUNT(*) FROM schools"

            return agent

        with mock.patch.object(bird_loader.urlrequest, "urlopen", side_effect=_fake_urlopen):
            benchmark = BirdBenchmark({"variant": "bird-mini"})
            benchmark.evaluate(agent_factory, {"baseUrl": self.base_url})

        self.assertIn("california_schools", seen_db_ids)
        self.assertEqual(len(benchmark.results), 1)


if __name__ == "__main__":
    unittest.main()

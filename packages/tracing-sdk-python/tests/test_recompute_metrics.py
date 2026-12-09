from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

from evals.eval import recompute_metrics


class RecomputeHandler(BaseHTTPRequestHandler):
    records = []
    prior_results = []

    def do_GET(self):
        if self.path == "/evaluation/runs/run-1":
            self._json({"id": "run-1", "datasetId": "ds-1", "agentVersion": "1.0.0"})
            return
        if self.path == "/evaluation/runs/run-1/results":
            self._json({"results": self.__class__.prior_results})
            return
        if self.path == "/evaluation/runs/empty-run":
            self._json({"id": "empty-run", "datasetId": "ds-1", "agentVersion": "1.0.0"})
            return
        if self.path == "/evaluation/runs/empty-run/results":
            self._json({"results": []})
            return
        if self.path == "/evaluation/datasets/ds-1":
            self._json({
                "dataset": {"id": "ds-1"},
                "examples": [{"id": "ex-1", "groundTruth": "4"}],
            })
            return
        self._json({})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload})
        if self.path == "/evaluation/runs":
            self._json({"id": "run-2"})
            return
        if self.path == "/evaluation/runs/run-2/execute-inline":
            self._json({"results": []})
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


class RecomputeMetricsTests(unittest.TestCase):
    def setUp(self):
        RecomputeHandler.records = []
        RecomputeHandler.prior_results = [
            {"exampleId": "ex-1", "agentOutput": "4", "metadata": {"caseId": "case-1"}},
        ]
        self.server = HTTPServer(("127.0.0.1", 0), RecomputeHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_starts_new_run_on_same_dataset_and_resubmits_outputs(self):
        result = recompute_metrics({
            "baseUrl": self.base_url,
            "runId": "run-1",
            "metrics": {"overall": ["string_similarity"]},
        })

        self.assertEqual(result, {"runId": "run-2", "datasetId": "ds-1", "total": 1})
        start_run_call = next(r for r in RecomputeHandler.records if r["path"] == "/evaluation/runs")
        self.assertEqual(start_run_call["payload"]["datasetId"], "ds-1")
        self.assertEqual(start_run_call["payload"]["agentVersion"], "1.0.0")
        execute_call = next(r for r in RecomputeHandler.records if r["path"] == "/evaluation/runs/run-2/execute-inline")
        self.assertEqual(execute_call["payload"]["outputs"][0]["generatedOutput"], "4")
        self.assertEqual(execute_call["payload"]["outputs"][0]["exampleId"], "ex-1")

    def test_custom_metrics_are_scored_against_stored_ground_truth(self):
        def exact_match(agent_output, ground_truth):
            return 1.0 if agent_output == ground_truth else 0.0

        recompute_metrics({
            "baseUrl": self.base_url,
            "runId": "run-1",
            "metrics": {},
            "customMetrics": [{"name": "exact_match", "fn": exact_match}],
        })

        execute_call = next(r for r in RecomputeHandler.records if r["path"] == "/evaluation/runs/run-2/execute-inline")
        custom_metrics = execute_call["payload"]["outputs"][0]["customMetrics"]
        self.assertEqual(custom_metrics, [{"name": "exact_match", "score": 1.0, "passed": True}])

    def test_custom_metric_exception_scores_zero(self):
        def throws(_output, _ground_truth):
            raise RuntimeError("boom")

        recompute_metrics({
            "baseUrl": self.base_url,
            "runId": "run-1",
            "metrics": {},
            "customMetrics": [{"name": "flaky", "fn": throws}],
        })

        execute_call = next(r for r in RecomputeHandler.records if r["path"] == "/evaluation/runs/run-2/execute-inline")
        custom_metrics = execute_call["payload"]["outputs"][0]["customMetrics"]
        self.assertEqual(custom_metrics, [{"name": "flaky", "score": 0, "passed": False, "detail": "metric fn threw"}])

    def test_raises_when_prior_run_has_no_results(self):
        with self.assertRaises(ValueError):
            recompute_metrics({
                "baseUrl": self.base_url,
                "runId": "empty-run",
                "metrics": {},
            })


if __name__ == "__main__":
    unittest.main()

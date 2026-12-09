from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

from evals.eval import eval_suite
from evals.eval.suite_runner import run_eval_suite


class ConnectorTargetHandler(BaseHTTPRequestHandler):
    records = []

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append(payload)
        self._json({"answer": "4"})

    def log_message(self, *_args):
        return None

    def _json(self, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class EvalBackendHandler(BaseHTTPRequestHandler):
    records = []
    connector_url = ""

    def do_GET(self):
        if self.path.startswith("/evaluation/connectors"):
            self._json({"connectors": [{
                "name": "my-agent",
                "config": {
                    "url": self.__class__.connector_url,
                    "method": "POST",
                    "headers": {},
                    "payloadTemplate": {"question": "{{input.question}}"},
                    "responsePath": "answer",
                    "timeoutMs": 5000,
                    "retries": 0,
                },
            }]})
            return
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
            output = payload["outputs"][0]
            self._json({"results": [{
                "generatedOutput": output["generatedOutput"],
                "groundTruth": "4",
                "score": 1,
                "passed": True,
                "metrics": [{"metric": "string_similarity", "category": "overall", "score": 1, "passed": True}],
                "artifacts": {"finalAnswer": output["generatedOutput"]},
            }]})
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


class RunEvalSuiteTests(unittest.TestCase):
    def setUp(self):
        ConnectorTargetHandler.records = []
        self.connector_server = HTTPServer(("127.0.0.1", 0), ConnectorTargetHandler)
        self.connector_thread = threading.Thread(target=self.connector_server.serve_forever, daemon=True)
        self.connector_thread.start()
        connector_url = f"http://127.0.0.1:{self.connector_server.server_port}"

        EvalBackendHandler.records = []
        EvalBackendHandler.connector_url = connector_url
        self.backend_server = HTTPServer(("127.0.0.1", 0), EvalBackendHandler)
        self.backend_thread = threading.Thread(target=self.backend_server.serve_forever, daemon=True)
        self.backend_thread.start()
        self.base_url = f"http://127.0.0.1:{self.backend_server.server_port}"

    def tearDown(self):
        self.connector_server.shutdown()
        self.connector_server.server_close()
        self.connector_thread.join(timeout=2)
        self.backend_server.shutdown()
        self.backend_server.server_close()
        self.backend_thread.join(timeout=2)

    def test_connector_driven_run_renders_template_and_scores(self):
        result = run_eval_suite({
            "baseUrl": self.base_url,
            "dataset": [{"id": "case-1", "input": "2+2", "groundTruth": "4"}],
            "agent": {"connector": "my-agent"},
        })

        self.assertEqual(ConnectorTargetHandler.records, [{"question": "2+2"}])
        self.assertEqual(result["results"][0]["passed"], True)
        self.assertEqual(result["results"][0]["score"], 1)
        self.assertEqual(result["summary"]["passed"], 1)
        self.assertEqual(result["runId"], "run-1")
        start_run = next(r for r in EvalBackendHandler.records if r["path"] == "/evaluation/runs")
        self.assertEqual(start_run["payload"]["agentUrl"], "my-agent")

    def test_metric_pack_resolves_into_legacy_metrics(self):
        run_eval_suite({
            "baseUrl": self.base_url,
            "dataset": [{"id": "case-1", "input": "2+2", "groundTruth": "4"}],
            "agent": {"connector": "my-agent"},
            "metricPacks": ["sql"],
        })
        start_run = next(r for r in EvalBackendHandler.records if r["path"] == "/evaluation/runs")
        self.assertIn("sql_exact_match", start_run["payload"]["metrics"]["sql"])
        self.assertEqual(start_run["payload"]["metricPacks"], ["sql"])

    def test_eval_suite_run_attribute_is_wired_to_run_eval_suite(self):
        self.assertIs(eval_suite.run, run_eval_suite)


if __name__ == "__main__":
    unittest.main()

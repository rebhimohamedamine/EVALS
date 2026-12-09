from __future__ import annotations

import json
import os
import tempfile
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading

from evals.eval.synthetic import (
    build_from_goldens_prompt,
    build_from_scratch_prompt,
    build_from_tools_prompt,
    build_from_trajectory_prompt,
    synthetizer,
)


class PromptBuildersTests(unittest.TestCase):
    def test_from_scratch_prompt_includes_shape_and_constraints(self):
        prompt = build_from_scratch_prompt({
            "method": "from_scratch", "agentRole": "SQL agent", "count": 5, "constraints": ["no writes"],
        })
        self.assertIn("SQL agent", prompt["user"])
        self.assertIn("Requested count: 5", prompt["user"])
        self.assertIn("no writes", prompt["user"])
        self.assertIn("test_cases", prompt["user"])

    def test_from_tools_prompt_includes_capabilities(self):
        prompt = build_from_tools_prompt({
            "method": "from_tools", "agentRole": "agent", "count": 3, "capabilities": ["join", "aggregate"],
        })
        self.assertIn("join", prompt["user"])
        self.assertIn("aggregate", prompt["user"])

    def test_from_trajectory_prompt_reads_traces_file(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as f:
            json.dump({"traces": [{"userQuestion": "hi"}]}, f)
            path = f.name
        try:
            prompt = build_from_trajectory_prompt({
                "method": "from_trajectory", "agentRole": "agent", "count": 2, "tracesFile": path,
            })
            self.assertIn("userQuestion", prompt["user"])
        finally:
            os.unlink(path)

    def test_from_goldens_prompt_reads_goldens_file(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as f:
            json.dump({"goldens": [{"id": "g1", "input": "hi"}]}, f)
            path = f.name
        try:
            prompt = build_from_goldens_prompt({
                "method": "from_goldens", "agentRole": "agent", "count": 2, "goldensFile": path,
            })
            self.assertIn('"id": "g1"', prompt["user"])
        finally:
            os.unlink(path)


class SynthetizerFallbackTests(unittest.TestCase):
    """No LLM key in the test environment, so these exercise the deterministic
    fallback path end to end (no backend push)."""

    def test_generates_capped_fallback_cases_without_backend_push(self):
        result = synthetizer({
            "method": "from_scratch", "agentRole": "support agent", "count": 4, "constraints": [],
        })
        self.assertEqual(result["datasetName"], "synthetic-single-turn-from_scratch")
        self.assertIsNone(result["backendDatasetId"])
        self.assertEqual(len(result["cases"]), 4)
        self.assertTrue(all(c["metadata"]["generationMode"] == "fallback" for c in result["cases"]))
        self.assertTrue(all(c["metadata"]["sourceType"] == "synthetic" for c in result["cases"]))

    def test_fallback_case_count_capped_at_five(self):
        result = synthetizer({"method": "from_scratch", "agentRole": "x", "count": 20, "constraints": []})
        self.assertEqual(len(result["cases"]), 5)

    def test_custom_dataset_name_is_respected(self):
        result = synthetizer({
            "method": "from_scratch", "agentRole": "x", "count": 1, "constraints": [], "datasetName": "my-custom-ds",
        })
        self.assertEqual(result["datasetName"], "my-custom-ds")


class SynthetizerBackendPushTests(unittest.TestCase):
    def setUp(self):
        self.records = []

        records = self.records

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/evaluation/datasets/ds-1":
                    self._json({"dataset": {"id": "ds-1", "name": "ds"}})
                    return
                if self.path.startswith("/evaluation/datasets") and "/evaluation/datasets/" not in self.path:
                    self._json({"datasets": []})
                    return
                self._json({})

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length).decode("utf-8")
                payload = json.loads(body) if body else {}
                records.append({"path": self.path, "payload": payload})
                if self.path == "/evaluation/datasets":
                    self._json({"id": "ds-1", "name": payload["name"]})
                    return
                if self.path == "/evaluation/datasets/ds-1/examples":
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

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_pushes_single_turn_fallback_cases_to_backend(self):
        result = synthetizer({
            "method": "from_scratch", "agentRole": "x", "count": 2, "constraints": [],
            "pushToBackend": True, "baseUrl": self.base_url,
        })
        self.assertEqual(result["backendDatasetId"], "ds-1")
        upload = next(r for r in self.records if r["path"] == "/evaluation/datasets/ds-1/examples")
        self.assertEqual(len(upload["payload"]["examples"]), 2)


if __name__ == "__main__":
    unittest.main()

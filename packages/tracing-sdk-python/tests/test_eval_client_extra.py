from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest
from unittest import mock

from evals.eval import EvalClient, EvalClientError, resolve_eval_project_id


class ExtraRecordingHandler(BaseHTTPRequestHandler):
    records = []

    def do_GET(self):
        self.__class__.records.append({"method": "GET", "path": self.path})
        if self.path == "/evaluation/runs/run-1":
            self._json({"id": "run-1", "status": "completed"})
            return
        if self.path == "/evaluation/runs/run-1/results":
            self._json({"results": [{"exampleId": "ex-1", "agentOutput": "4"}]})
            return
        if self.path.startswith("/evaluation/red-team/runs/run-9"):
            self._json({"id": "run-9", "label": "nightly"})
            return
        if self.path.startswith("/evaluation/red-team/runs"):
            self._json({"runs": []})
            return
        if self.path.startswith("/evaluation/prompt-optimizations/opt-1"):
            self._json({"report": {"bestId": "candidate-3"}})
            return
        if self.path.startswith("/evaluation/prompt-optimizations"):
            self._json({"reports": []})
            return
        self._json({})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"method": "POST", "path": self.path, "payload": payload})
        if self.path == "/evaluation/runs":
            self._json({"id": "run-1"})
            return
        if self.path == "/evaluation/conversations/runs/run-2/execute-inline":
            self._json({"results": []})
            return
        if self.path == "/evaluation/prompt-optimizations":
            self._json({"report": payload})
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


class EvalClientExtraTests(unittest.TestCase):
    def setUp(self):
        ExtraRecordingHandler.records = []
        self.server = HTTPServer(("127.0.0.1", 0), ExtraRecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        self.client = EvalClient(self.base_url, "eval-key")

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_get_run_and_list_results(self):
        self.assertEqual(self.client.get_run("run-1")["status"], "completed")
        results = self.client.list_results("run-1")
        self.assertEqual(results[0]["exampleId"], "ex-1")

    def test_start_run_forwards_optional_extras(self):
        self.client.start_run({
            "datasetId": "ds-1",
            "agentVersion": "py",
            "metrics": {"overall": ["string_similarity"]},
            "profileId": "profile-1",
            "metricPacks": ["sql"],
            "sourceCommand": {"command": "pytest"},
        })
        post = next(r for r in ExtraRecordingHandler.records if r["path"] == "/evaluation/runs")
        self.assertEqual(post["payload"]["profileId"], "profile-1")
        self.assertEqual(post["payload"]["metricPacks"], ["sql"])
        self.assertEqual(post["payload"]["sourceCommand"], {"command": "pytest"})

    def test_start_run_omits_extras_when_absent(self):
        self.client.start_run({
            "datasetId": "ds-1",
            "agentVersion": "py",
            "metrics": {"overall": ["string_similarity"]},
        })
        post = next(r for r in ExtraRecordingHandler.records if r["path"] == "/evaluation/runs")
        self.assertNotIn("profileId", post["payload"])
        self.assertNotIn("metricPacks", post["payload"])
        self.assertNotIn("sourceCommand", post["payload"])

    def test_execute_conversation_inline_forwards_full_turn_shape(self):
        self.client.execute_conversation_inline("run-2", [
            {
                "exampleId": "ex-1",
                "turns": [
                    {
                        "generatedOutput": "hi",
                        "durationMs": 10,
                        "messages": [{"role": "user", "content": "hi"}],
                        "toolCalls": [{"name": "search"}],
                        "stateBefore": {"step": 0},
                        "stateAfter": {"step": 1},
                        "goalProgress": 0.5,
                    }
                ],
                "session": {"id": "s-1"},
                "stopReason": "goal_reached",
            }
        ])
        post = next(r for r in ExtraRecordingHandler.records if r["path"] == "/evaluation/conversations/runs/run-2/execute-inline")
        turn = post["payload"]["outputs"][0]["turns"][0]
        self.assertEqual(turn["messages"], [{"role": "user", "content": "hi"}])
        self.assertEqual(turn["toolCalls"], [{"name": "search"}])
        self.assertEqual(turn["stateBefore"], {"step": 0})
        self.assertEqual(turn["stateAfter"], {"step": 1})
        self.assertEqual(turn["goalProgress"], 0.5)
        self.assertEqual(post["payload"]["outputs"][0]["stopReason"], "goal_reached")

    def test_red_team_run_lookups(self):
        self.client.list_red_team_runs("proj-1")
        get_req = next(r for r in ExtraRecordingHandler.records if r["path"].startswith("/evaluation/red-team/runs?"))
        self.assertIn("projectId=proj-1", get_req["path"])
        self.assertEqual(self.client.get_red_team_run("run-9")["label"], "nightly")

    def test_prompt_optimization_round_trip(self):
        self.client.record_prompt_optimization({
            "optimizationId": "opt-1",
            "algorithm": "GEPA",
            "bestId": "candidate-3",
            "acceptedIterations": [],
            "parents": {},
            "scores": {},
            "prompts": {},
        })
        self.assertEqual(self.client.list_prompt_optimizations()["reports"], [])
        self.assertEqual(self.client.get_prompt_optimization("opt-1")["report"]["bestId"], "candidate-3")

    def test_resolve_eval_project_id_requires_value(self):
        with mock.patch.dict("os.environ", {}, clear=False):
            import os

            os.environ.pop("EVAL_PROJECT_ID", None)
            with self.assertRaises(ValueError):
                resolve_eval_project_id(None)
        self.assertEqual(resolve_eval_project_id("  qwery-core  "), "qwery-core")

    def test_client_error_carries_status(self):
        with self.assertRaises(EvalClientError):
            EvalClient("http://127.0.0.1:1", "key").get_run("run-1")


if __name__ == "__main__":
    unittest.main()

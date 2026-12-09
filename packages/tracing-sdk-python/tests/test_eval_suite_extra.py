from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
import threading
import unittest
from unittest import mock

from evals.eval import eval_suite


class SuiteRecordingHandler(BaseHTTPRequestHandler):
    records = []
    datasets = []
    examples = []

    def do_GET(self):
        if self.path.startswith("/evaluation/datasets") and "/evaluation/datasets/" not in self.path:
            self._json({"datasets": self.__class__.datasets})
            return
        self._json({})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload})
        if self.path == "/evaluation/datasets":
            self.__class__.datasets = [{"id": "ds-1", "name": payload["name"]}]
            self._json({"id": "ds-1", "name": payload["name"]})
            return
        if self.path == "/evaluation/datasets/ds-1/examples":
            rows = [
                {"id": f"ex-{i + 1}", "datasetId": "ds-1", "input": ex["input"], "groundTruth": ex["groundTruth"]}
                for i, ex in enumerate(payload["examples"])
            ]
            self.__class__.examples = rows
            self._json({"count": len(rows), "examples": rows})
            return
        if self.path in ("/evaluation/runs", "/evaluation/benchmarks/runs"):
            self._json({"id": "run-1"})
            return
        if self.path.endswith("/execute-inline"):
            results = [
                {
                    "generatedOutput": output["generatedOutput"],
                    "groundTruth": "4",
                    "score": 1,
                    "passed": True,
                    "actualTools": output.get("actualTools"),
                    "metrics": [{"metric": "string_similarity", "score": 1, "passed": True}],
                }
                for output in payload["outputs"]
            ]
            self._json({"results": results})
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


class EvalSuiteExtraTests(unittest.TestCase):
    def setUp(self):
        SuiteRecordingHandler.records = []
        SuiteRecordingHandler.datasets = []
        SuiteRecordingHandler.examples = []
        self.server = HTTPServer(("127.0.0.1", 0), SuiteRecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def _one_case(self, agent):
        return [{"id": "case-1", "input": "2+2", "groundTruth": "4", "agent": agent}]

    def test_datasource_id_stamped_via_option(self):
        eval_suite("Math", {
            "base_url": self.base_url,
            "dataset_name": "quality",
            "datasourceId": "ds-source-1",
            "cases": self._one_case(lambda _i: "4"),
        })
        upload = next(r for r in SuiteRecordingHandler.records if r["path"] == "/evaluation/datasets/ds-1/examples")
        self.assertEqual(upload["payload"]["examples"][0]["metadata"]["datasourceId"], "ds-source-1")

    def test_source_command_forwarded_to_start_run(self):
        eval_suite("Math", {
            "base_url": self.base_url,
            "dataset_name": "quality",
            "sourceCommand": {"command": "pytest suite.py"},
            "cases": self._one_case(lambda _i: "4"),
        })
        start = next(r for r in SuiteRecordingHandler.records if r["path"] == "/evaluation/runs")
        self.assertEqual(start["payload"]["sourceCommand"], {"command": "pytest suite.py"})

    def test_scoped_rerun_filters_cases_and_targets_existing_run(self):
        cases = [
            {"id": "case-1", "input": "2+2", "groundTruth": "4", "agent": lambda _i: "4"},
            {"id": "case-2", "input": "3+3", "groundTruth": "6", "agent": lambda _i: "6"},
        ]
        with mock.patch.dict(os.environ, {"EVAL_CASE_IDS": "case-2", "EVAL_RUN_ID": "existing-run"}):
            result = eval_suite("Math", {"base_url": self.base_url, "dataset_name": "quality", "cases": cases})

        self.assertEqual(result["runId"], "existing-run")
        self.assertFalse(any(r["path"] in ("/evaluation/runs", "/evaluation/benchmarks/runs") for r in SuiteRecordingHandler.records))
        upload = next(r for r in SuiteRecordingHandler.records if r["path"] == "/evaluation/datasets/ds-1/examples")
        self.assertEqual(len(upload["payload"]["examples"]), 1)
        self.assertEqual(upload["payload"]["examples"][0]["groundTruth"], "6")

    def test_scoped_rerun_raises_when_no_case_matches(self):
        with mock.patch.dict(os.environ, {"EVAL_CASE_IDS": "does-not-exist"}):
            with self.assertRaises(ValueError):
                eval_suite("Math", {"base_url": self.base_url, "dataset_name": "quality", "cases": self._one_case(lambda _i: "4")})

    def test_tool_calls_and_token_usage_are_normalized_and_summarized(self):
        def agent(_input):
            return json.dumps({
                "answer": "4",
                "toolCalls": [{"name": "calculator", "arguments": {"expr": "2+2"}}],
                "usage": {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15},
            })

        result = eval_suite("Math", {"base_url": self.base_url, "dataset_name": "quality", "cases": self._one_case(agent)})

        inline_call = next(r for r in SuiteRecordingHandler.records if r["path"] == "/evaluation/runs/run-1/execute-inline")
        output = inline_call["payload"]["outputs"][0]
        self.assertEqual(output["actualTools"], [{"name": "calculator", "arguments": {"expr": "2+2"}}])
        self.assertEqual(output["tokenUsage"], {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15})
        self.assertEqual(result["summary"]["tokenUsage"], {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15})

    def test_sql_extraction_from_fenced_code_block(self):
        def agent(_input):
            return "Here is the query:\n```sql\nSELECT COUNT(*) FROM races\n```"

        case = {"id": "case-1", "input": "how many races?", "groundTruth": "SELECT COUNT(*) FROM races", "agent": agent}
        eval_suite("SQL", {"base_url": self.base_url, "dataset_name": "sql-quality", "cases": [case]})

        inline_call = next(r for r in SuiteRecordingHandler.records if r["path"] == "/evaluation/runs/run-1/execute-inline")
        self.assertEqual(inline_call["payload"]["outputs"][0]["generatedOutput"], "SELECT COUNT(*) FROM races")

    def test_experiment_env_injects_benchmark_meta_and_uses_benchmark_run(self):
        with mock.patch.dict(os.environ, {"EXPERIMENT_ID": "exp-1", "GIT_SHA": "abc123"}):
            eval_suite("Math", {"base_url": self.base_url, "dataset_name": "quality", "cases": self._one_case(lambda _i: "4")})

        start = next(r for r in SuiteRecordingHandler.records if r["path"] == "/evaluation/benchmarks/runs")
        self.assertEqual(start["payload"]["benchmarkMeta"]["experimentId"], "exp-1")
        self.assertEqual(start["payload"]["benchmarkMeta"]["gitSha"], "abc123")
        self.assertEqual(start["payload"]["benchmarkMeta"]["benchmarkId"], "Math")

    def test_concurrency_preserves_result_order(self):
        cases = [
            {"id": f"case-{i}", "input": str(i), "groundTruth": str(i), "agent": (lambda i: (lambda _inp: str(i)))(i)}
            for i in range(5)
        ]
        result = eval_suite("Math", {
            "base_url": self.base_url,
            "dataset_name": "quality",
            "caseConcurrency": 4,
            "cases": cases,
        })
        self.assertEqual([r["id"] for r in result["results"]], [f"case-{i}" for i in range(5)])


if __name__ == "__main__":
    unittest.main()

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

from qwery_eval.eval import EvalClient, EvalDataset, eval_suite


class EvalRecordingHandler(BaseHTTPRequestHandler):
    records = []
    datasets = []
    examples = []

    def do_GET(self):
        if self.path == "/evaluation/datasets":
            self._json({"datasets": self.__class__.datasets})
            return
        if self.path == "/evaluation/datasets/ds-1":
            self._json({"dataset": {"id": "ds-1", "name": "quality"}, "examples": self.__class__.examples})
            return
        if self.path == "/evaluation/conversations/datasets":
            self._json({"datasets": []})
            return
        self._json({})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({
            "path": self.path,
            "auth": self.headers.get("Authorization"),
            "payload": payload,
        })
        if self.path == "/evaluation/datasets":
            self.__class__.datasets = [{"id": "ds-1", "name": payload["name"]}]
            self._json({"id": "ds-1", "name": payload["name"]})
            return
        if self.path == "/evaluation/datasets/ds-1/examples":
            rows = []
            for index, example in enumerate(payload["examples"]):
                row = {
                    "id": f"ex-{index + 1}",
                    "datasetId": "ds-1",
                    "input": example["input"],
                    "groundTruth": example["groundTruth"],
                    "metadata": example.get("metadata") or {},
                    "createdAt": "2026-06-25T00:00:00Z",
                }
                rows.append(row)
            self.__class__.examples = rows
            self._json({"count": len(rows), "examples": rows})
            return
        if self.path == "/evaluation/runs":
            self._json({"id": "run-1"})
            return
        if self.path == "/evaluation/runs/run-1/execute-inline":
            results = [
                {
                    "generatedOutput": output["generatedOutput"],
                    "groundTruth": "4",
                    "score": 1,
                    "passed": True,
                    "metrics": [{"metric": "string_similarity", "score": 1, "passed": True}],
                }
                for output in payload["outputs"]
            ]
            self._json({"results": results})
            return
        self._json({})

    def do_PATCH(self):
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


class EvalClientTests(unittest.TestCase):
    def setUp(self):
        EvalRecordingHandler.records = []
        EvalRecordingHandler.datasets = []
        EvalRecordingHandler.examples = []
        self.server = HTTPServer(("127.0.0.1", 0), EvalRecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_client_dataset_and_run_flow(self):
        client = EvalClient(self.base_url, "eval-key")
        dataset_id = client.find_or_create_dataset("quality")
        example_ids = client.upload_examples(dataset_id, [{"input": "2+2", "groundTruth": "4"}])
        run_id = client.start_run({"datasetId": dataset_id, "agentVersion": "py", "metrics": {"overall": ["string_similarity"]}})
        result = client.execute_inline(run_id, [{"exampleId": example_ids[0], "generatedOutput": "4"}])

        self.assertEqual(dataset_id, "ds-1")
        self.assertEqual(example_ids, ["ex-1"])
        self.assertTrue(result["results"][0]["passed"])
        self.assertTrue(all(record["auth"] == "Bearer eval-key" for record in EvalRecordingHandler.records))

    def test_eval_dataset_push_and_pull(self):
        dataset = EvalDataset(
            name="quality",
            rows=[{"id": "case-1", "input": "2+2", "groundTruth": "4"}],
        )
        dataset.push(base_url=self.base_url)
        pulled = dataset.pull(base_url=self.base_url)

        self.assertEqual(pulled[0]["id"], "case-1")
        self.assertEqual(pulled[0]["groundTruth"], "4")

    def test_eval_suite_posts_inline_outputs(self):
        result = eval_suite("Math", {
            "base_url": self.base_url,
            "dataset_name": "quality",
            "cases": [
                {
                    "id": "case-1",
                    "input": "2+2",
                    "groundTruth": "4",
                    "agent": lambda _input: "4",
                },
            ],
        })

        self.assertEqual(result["summary"]["passed"], 1)
        self.assertEqual(result["runId"], "run-1")


if __name__ == "__main__":
    unittest.main()

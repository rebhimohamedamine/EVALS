from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

from evals.tracing import QweryTracingClient
from evals.tracing.client import safe_json


class RecordingHandler(BaseHTTPRequestHandler):
    records = []

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({
            "path": self.path,
            "auth": self.headers.get("Authorization"),
            "payload": payload,
        })
        response = {"id": "trace-1"} if self.path == "/traces" else {"ok": True}
        raw = json.dumps(response).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *_args):
        return None


class ClientTests(unittest.TestCase):
    def setUp(self):
        RecordingHandler.records = []
        self.server = HTTPServer(("127.0.0.1", 0), RecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_trace_lifecycle_posts_expected_payloads(self):
        client = QweryTracingClient(self.base_url, "secret-key", project_id="proj")
        trace = client.start_trace(
            "hello",
            agent_version="relml-agent",
            model_name="claude",
            metadata={"source": "f1"},
        )
        trace.add_tool_step(
            name="tool.run_sql",
            input={"query": "SELECT 1"},
            output={"rows": [{"x": 1}]},
        )
        trace.complete(output="done")

        self.assertEqual([r["path"] for r in RecordingHandler.records], [
            "/traces",
            "/traces/trace-1/steps",
            "/traces/trace-1/complete",
        ])
        self.assertTrue(all(r["auth"] == "Bearer secret-key" for r in RecordingHandler.records))
        self.assertEqual(RecordingHandler.records[0]["payload"]["projectId"], "proj")
        self.assertNotIn("conversationId", RecordingHandler.records[0]["payload"])
        self.assertEqual(RecordingHandler.records[1]["payload"]["type"], "tool_call")
        self.assertEqual(RecordingHandler.records[1]["payload"]["name"], "tool.run_sql")
        self.assertEqual(RecordingHandler.records[2]["payload"]["output"], "done")

    def test_llm_step_token_usage_is_not_redacted(self):
        client = QweryTracingClient(self.base_url, "secret-key", project_id="proj")
        trace = client.start_trace("hello")
        usage = {"promptTokens": 5, "completionTokens": 1, "totalTokens": 6}
        trace.add_llm_step(name="llm", input="hi", output="yo", latency_ms=1, token_usage=usage)

        self.assertEqual(RecordingHandler.records[1]["payload"]["tokenUsage"], usage)

    def test_fail_silently_returns_noop_trace(self):
        client = QweryTracingClient("http://127.0.0.1:1", "key", project_id="proj")
        trace = client.start_trace("hello")
        self.assertEqual(trace.id, "noop")
        trace.add_tool_step(name="tool.run_sql", input={}, output={})
        trace.complete(output="ignored")

    def test_safe_json_redacts_and_truncates(self):
        payload = safe_json({"api_key": "abc", "nested": {"password": "pw"}, "text": "x" * 13000})
        self.assertEqual(payload["api_key"], "<redacted>")
        self.assertEqual(payload["nested"]["password"], "<redacted>")
        self.assertIn("<truncated", payload["text"])


if __name__ == "__main__":
    unittest.main()

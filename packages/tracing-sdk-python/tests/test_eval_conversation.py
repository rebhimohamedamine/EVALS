from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest

from evals.eval import eval_conversation


class ConversationRecordingHandler(BaseHTTPRequestHandler):
    records = []
    datasets = []

    def do_GET(self):
        if self.path == "/evaluation/conversations/datasets":
            self._json({"datasets": self.__class__.datasets})
            return
        self._json({})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length).decode("utf-8")
        payload = json.loads(body) if body else {}
        self.__class__.records.append({"path": self.path, "payload": payload})
        if self.path == "/evaluation/conversations/datasets":
            self.__class__.datasets = [{"id": "ds-1", "name": payload["name"]}]
            self._json({"id": "ds-1", "name": payload["name"]})
            return
        if self.path == "/evaluation/conversations/datasets/ds-1/examples":
            rows = [{"id": f"ex-{i + 1}"} for i, _ in enumerate(payload["examples"])]
            self._json({"count": len(rows), "examples": rows})
            return
        if self.path == "/evaluation/conversations/runs":
            self._json({"id": "run-1"})
            return
        if self.path == "/evaluation/conversations/runs/run-1/execute-inline":
            results = []
            for output in payload["outputs"]:
                results.append({
                    "turns": [
                        {
                            "turnIndex": i,
                            "input": (turn.get("messages") or [{}])[0].get("content", ""),
                            "generatedOutput": turn.get("agentResponse"),
                            "groundTruth": "ok",
                            "turnMetrics": [{"metric": "string_similarity", "score": 1, "passed": True}],
                            "turnScore": 1,
                            "durationMs": turn.get("durationMs"),
                        }
                        for i, turn in enumerate(output["turns"])
                    ],
                    "conversationMetrics": [],
                    "overallScore": 1,
                    "passed": True,
                })
            self._json({"results": results, "total": len(results), "passed": len(results), "failed": 0, "avgScore": 1.0})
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


class EvalConversationTests(unittest.TestCase):
    def setUp(self):
        ConversationRecordingHandler.records = []
        ConversationRecordingHandler.datasets = []
        self.server = HTTPServer(("127.0.0.1", 0), ConversationRecordingHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_agent_receives_history_input_state_and_stops_on_goal_reached(self):
        seen_calls = []

        def agent(history, user_input, state):
            seen_calls.append((list(history), user_input, dict(state)))
            if user_input == "hello":
                return {"output": "hi there", "state": {"greeted": True}, "goalProgress": 0.5}
            return {"output": "done", "state": {"greeted": True, "finished": True}, "goalProgress": 1}

        case = {
            "id": "case-1",
            "turns": [{"input": "hello", "groundTruth": "hi"}, {"input": "finish", "groundTruth": "done"}],
            "stopWhenGoalReached": True,
            "agent": agent,
        }
        result = eval_conversation("Chat", {"base_url": self.base_url, "dataset_name": "chats", "cases": [case]})

        self.assertEqual(len(seen_calls), 2)
        self.assertEqual(seen_calls[0][1], "hello")
        self.assertEqual(seen_calls[0][2], {})
        self.assertEqual(seen_calls[1][2], {"greeted": True})
        self.assertEqual(result["results"][0]["overallScore"], 1)
        self.assertEqual(result["summary"]["avgTurns"], 2)

    def test_agent_string_return_is_wrapped_as_output(self):
        def agent(_history, user_input, _state):
            return f"echo:{user_input}"

        case = {"id": "case-1", "turns": [{"input": "hi", "groundTruth": "hi"}], "agent": agent}
        eval_conversation("Chat", {"base_url": self.base_url, "dataset_name": "chats", "cases": [case]})

        execute_call = next(r for r in ConversationRecordingHandler.records if r["path"].endswith("execute-inline"))
        turn = execute_call["payload"]["outputs"][0]["turns"][0]
        self.assertEqual(turn["agentResponse"], "echo:hi")

    def test_turn_custom_metric_and_tool_call_message_construction(self):
        def agent(_history, _user_input, _state):
            return {
                "output": "used the tool",
                "toolCalls": [{"name": "search", "result": {"hits": 1}}],
            }

        def turn_metric(generated_output, ground_truth, _history):
            return 1.0 if generated_output == "used the tool" else 0.0

        case = {
            "id": "case-1",
            "turns": [{"input": "search please", "groundTruth": "ok"}],
            "agent": agent,
            "customTurnMetrics": [{"name": "exact", "fn": turn_metric}],
        }
        eval_conversation("Chat", {"base_url": self.base_url, "dataset_name": "chats", "cases": [case]})

        execute_call = next(r for r in ConversationRecordingHandler.records if r["path"].endswith("execute-inline"))
        turn = execute_call["payload"]["outputs"][0]["turns"][0]
        self.assertEqual(turn["customMetrics"], [{"name": "exact", "score": 1.0, "passed": True}])
        self.assertEqual(turn["messages"][-1], {"role": "tool", "name": "search", "content": json.dumps({"hits": 1})})
        self.assertEqual(turn["toolCalls"], [{"name": "search", "result": {"hits": 1}}])

    def test_agent_exception_records_agent_error_stop_reason(self):
        def agent(_history, _user_input, _state):
            raise RuntimeError("kaboom")

        case = {"id": "case-1", "turns": [{"input": "hi", "groundTruth": "hi"}], "agent": agent}
        eval_conversation("Chat", {"base_url": self.base_url, "dataset_name": "chats", "cases": [case]})

        execute_call = next(r for r in ConversationRecordingHandler.records if r["path"].endswith("execute-inline"))
        output = execute_call["payload"]["outputs"][0]
        self.assertEqual(output["stopReason"], "agent_error")
        self.assertEqual(output["turns"][0]["agentResponse"], "")


if __name__ == "__main__":
    unittest.main()

from __future__ import annotations

import unittest

from evals.tracing.wrappers import traced_retriever


class FakeSession:
    def __init__(self):
        self.retrieval_steps = []

    def add_retrieval_step(self, **kwargs):
        self.retrieval_steps.append(kwargs)


class TracedRetrieverTests(unittest.TestCase):
    def test_records_retrieval_step_on_success(self):
        session = FakeSession()

        def vector_search(query):
            return [{"doc": query}]

        retrieve = traced_retriever(vector_search, session, name="vector_db")
        result = retrieve("who won the race?")

        self.assertEqual(result, [{"doc": "who won the race?"}])
        self.assertEqual(len(session.retrieval_steps), 1)
        step = session.retrieval_steps[0]
        self.assertEqual(step["name"], "vector_db")
        self.assertEqual(step["input"], "who won the race?")
        self.assertEqual(step["output"], [{"doc": "who won the race?"}])
        self.assertNotIn("error", step)

    def test_records_error_and_reraises_on_failure(self):
        session = FakeSession()

        def failing_search(query):
            raise ValueError("boom")

        retrieve = traced_retriever(failing_search, session, name="vector_db")

        with self.assertRaises(ValueError):
            retrieve("query")

        self.assertEqual(len(session.retrieval_steps), 1)
        step = session.retrieval_steps[0]
        self.assertEqual(step["name"], "vector_db")
        self.assertEqual(step["output"], None)
        self.assertEqual(step["error"], "boom")
        self.assertEqual(step["latency_ms"], 0)

    def test_default_name_is_retrieval(self):
        session = FakeSession()
        retrieve = traced_retriever(lambda q: q, session)
        retrieve("x")
        self.assertEqual(session.retrieval_steps[0]["name"], "retrieval")

    def test_requires_session_when_none_active(self):
        retrieve = traced_retriever(lambda q: q, None, name="vector_db")
        with self.assertRaises(RuntimeError):
            retrieve("x")


if __name__ == "__main__":
    unittest.main()

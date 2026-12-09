from __future__ import annotations

import json
import unittest
from unittest import mock

from evals.eval.benchmarks.bird import bird_loader
from evals.eval.benchmarks.bird.bird_loader import bird_example_to_dataset_row, load_bird_dataset_rows, load_bird_examples


SPLITS_RESPONSE = {
    "splits": [{"dataset": "birdsql/bird_mini_dev", "config": "default", "split": "mini_dev_sqlite"}],
}

ROWS_RESPONSE = {
    "num_rows_total": 2,
    "rows": [
        {
            "row_idx": 0,
            "row": {
                "db_id": "california_schools",
                "question": "How many schools are there?",
                "SQL": "SELECT COUNT(*) FROM schools",
                "evidence": "schools table has one row per school",
                "difficulty": "simple",
                "question_id": 1,
            },
        },
        {
            "row_idx": 1,
            "row": {
                "db_id": "card_games",
                "question": "How many cards are legendary?",
                "SQL": "SELECT COUNT(*) FROM cards WHERE rarity = 'legendary'",
                "evidence": "",
                "difficulty": "moderate",
                "question_id": 2,
            },
        },
    ],
}


def _fake_urlopen(responses):
    calls = []

    def _urlopen(url, *args, **kwargs):
        calls.append(url)
        if "splits" in url:
            body = SPLITS_RESPONSE
        else:
            body = responses.pop(0) if responses else {"rows": [], "num_rows_total": 0}
        return _FakeResponse(body)

    return _urlopen, calls


class _FakeResponse:
    def __init__(self, body):
        self._body = json.dumps(body).encode("utf-8")

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class BirdLoaderTests(unittest.TestCase):
    def test_load_bird_examples_parses_rows_and_paginates(self):
        responses = [ROWS_RESPONSE, {"rows": [], "num_rows_total": 2}]
        urlopen_fn, calls = _fake_urlopen(responses)

        with mock.patch.object(bird_loader.urlrequest, "urlopen", side_effect=urlopen_fn):
            examples = load_bird_examples({"variant": "bird-mini"})

        self.assertEqual(len(examples), 2)
        self.assertEqual(examples[0]["id"], "california_schools__1")
        self.assertEqual(examples[0]["dbId"], "california_schools")
        self.assertEqual(examples[0]["goldenSql"], "SELECT COUNT(*) FROM schools")
        self.assertEqual(examples[0]["difficulty"], "simple")
        self.assertEqual(examples[1]["evidence"], "")
        self.assertTrue(any("splits" in call for call in calls))
        self.assertTrue(any("rows" in call for call in calls))

    def test_load_bird_examples_filters_by_task_and_difficulty(self):
        responses = [ROWS_RESPONSE, {"rows": [], "num_rows_total": 2}]
        urlopen_fn, _ = _fake_urlopen(responses)

        with mock.patch.object(bird_loader.urlrequest, "urlopen", side_effect=urlopen_fn):
            examples = load_bird_examples({"variant": "bird-mini", "difficulty": ["simple"]})

        self.assertEqual(len(examples), 1)
        self.assertEqual(examples[0]["dbId"], "california_schools")

    def test_load_bird_examples_raises_when_nothing_matches(self):
        responses = [ROWS_RESPONSE, {"rows": [], "num_rows_total": 2}]
        urlopen_fn, _ = _fake_urlopen(responses)

        with mock.patch.object(bird_loader.urlrequest, "urlopen", side_effect=urlopen_fn):
            with self.assertRaises(RuntimeError):
                load_bird_examples({"variant": "bird-mini", "tasks": ["does_not_exist"]})

    def test_bird_example_to_dataset_row_includes_evidence_by_default(self):
        example = {
            "id": "california_schools__1",
            "dbId": "california_schools",
            "question": "How many schools are there?",
            "goldenSql": "SELECT COUNT(*) FROM schools",
            "evidence": "schools table has one row per school",
            "difficulty": "simple",
        }
        row = bird_example_to_dataset_row(example)
        self.assertIn("[Evidence: schools table has one row per school]", row["input"])
        self.assertEqual(row["groundTruth"], "SELECT COUNT(*) FROM schools")
        self.assertEqual(row["metadata"]["birdDbId"], "california_schools")
        self.assertEqual(row["metadata"]["birdDifficulty"], "simple")
        self.assertEqual(len(row["metadata"]["groundTruthAnnotations"]), 2)

    def test_bird_example_to_dataset_row_can_omit_evidence(self):
        example = {
            "id": "x__1", "dbId": "x", "question": "q?", "goldenSql": "SELECT 1", "evidence": "some evidence",
        }
        row = bird_example_to_dataset_row(example, {"includeEvidence": False})
        self.assertEqual(row["input"], "q?")

    def test_load_bird_dataset_rows_end_to_end(self):
        responses = [ROWS_RESPONSE, {"rows": [], "num_rows_total": 2}]
        urlopen_fn, _ = _fake_urlopen(responses)

        with mock.patch.object(bird_loader.urlrequest, "urlopen", side_effect=urlopen_fn):
            rows = load_bird_dataset_rows({"variant": "bird-mini"})

        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["metadata"]["benchmarkId"], "bird-mini")


if __name__ == "__main__":
    unittest.main()

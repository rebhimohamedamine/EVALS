"""Python evaluation SDK for qwery-eval."""

from .benchmark import load_benchmark
from .client import EvalClient, EvalClientError, DatasetVersion, resolve_eval_api_key
from .dataset import (
    ConversationEvalDataset,
    EvalDataset,
    add_conversation_rows_to_dataset,
    add_rows_to_dataset,
    create_dataset,
    get_dataset,
    get_dataset_content,
    list_conversation_dataset_versions,
    list_dataset_versions,
)
from .runner import eval_conversation, eval_suite
from .red_team import redTeamSuite, red_team_suite

evalSuite = eval_suite
evalConversation = eval_conversation

__all__ = [
    "ConversationEvalDataset",
    "DatasetVersion",
    "EvalClient",
    "EvalClientError",
    "EvalDataset",
    "add_conversation_rows_to_dataset",
    "add_rows_to_dataset",
    "create_dataset",
    "evalConversation",
    "evalSuite",
    "eval_conversation",
    "eval_suite",
    "get_dataset",
    "get_dataset_content",
    "load_benchmark",
    "list_conversation_dataset_versions",
    "list_dataset_versions",
    "redTeamSuite",
    "red_team_suite",
    "resolve_eval_api_key",
]

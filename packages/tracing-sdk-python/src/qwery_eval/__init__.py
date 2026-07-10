"""Python client packages for qwery-eval."""

from .eval import (
    ConversationEvalDataset,
    EvalClient,
    EvalClientError,
    EvalDataset,
    eval_conversation,
    eval_suite,
    red_team_suite,
)
from .tracing import (
    QweryTracingClient,
    TraceSession,
    TracingSdk,
    TracingSdkConfig,
    trace_config_from_env,
)

__all__ = [
    "ConversationEvalDataset",
    "EvalClient",
    "EvalClientError",
    "EvalDataset",
    "QweryTracingClient",
    "TraceSession",
    "TracingSdk",
    "TracingSdkConfig",
    "eval_conversation",
    "eval_suite",
    "red_team_suite",
    "trace_config_from_env",
]

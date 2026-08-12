from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from evals.tracing.openai_adapter import wrap_openai


class _FakeSession:
    def __init__(self) -> None:
        self.llm_steps: list[dict[str, Any]] = []

    def add_llm_step(self, **kwargs: Any) -> None:
        self.llm_steps.append(kwargs)


def test_wrap_openai_records_chat_completion() -> None:
    session = _FakeSession()

    def create(**kwargs: Any) -> Any:
        assert kwargs["model"] == "gpt-4o-mini"
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="hi"))],
            usage=SimpleNamespace(prompt_tokens=2, completion_tokens=1, total_tokens=3),
        )

    client = wrap_openai(
        SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))),
        session=session,  # type: ignore[arg-type]
    )
    result = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": "hello"}],
    )
    assert result.choices[0].message.content == "hi"
    assert len(session.llm_steps) == 1
    step = session.llm_steps[0]
    assert step["name"] == "gpt-4o-mini"
    assert step["output"] == "hi"
    assert step["token_usage"]["totalTokens"] == 3


def test_wrap_openai_records_errors() -> None:
    session = _FakeSession()

    def create(**kwargs: Any) -> Any:
        raise RuntimeError("boom")

    client = wrap_openai(
        SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))),
        session=session,  # type: ignore[arg-type]
    )
    try:
        client.chat.completions.create(model="gpt-4o-mini", messages=[])
        assert False, "expected error"
    except RuntimeError:
        pass
    assert session.llm_steps[0]["error"] == "boom"

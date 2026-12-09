from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, TypedDict


class ChatMessageTemplate(TypedDict):
    role: str
    content: str


_PLACEHOLDER_RE = re.compile(r"\{\{\s*([\w.-]+)\s*\}\}")


def _read_path(source: Dict[str, Any], path: str) -> Any:
    value: Any = source
    for part in path.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


class Prompt:
    def __init__(
        self,
        *,
        text_template: Optional[str] = None,
        messages_template: Optional[List[ChatMessageTemplate]] = None,
    ):
        self.text_template = text_template
        self.messages_template = [dict(m) for m in messages_template] if messages_template is not None else None

    @staticmethod
    def from_json(input_value: Dict[str, Any]) -> "Prompt":
        return Prompt(text_template=input_value.get("textTemplate"), messages_template=input_value.get("messagesTemplate"))

    def interpolate(self, variables: Dict[str, Any]) -> "Prompt":
        def interpolate_text(text: str) -> str:
            def replace(match: "re.Match[str]") -> str:
                value = _read_path(variables, match.group(1))
                return match.group(0) if value is None else str(value)

            return _PLACEHOLDER_RE.sub(replace, text)

        if self.text_template is not None:
            return Prompt(text_template=interpolate_text(self.text_template))

        return Prompt(messages_template=[
            {"role": m["role"], "content": interpolate_text(m["content"])}
            for m in (self.messages_template or [])
        ])

    def to_text(self) -> str:
        if self.text_template is not None:
            return self.text_template
        return "\n".join(f"{m['role']}: {m['content']}" for m in (self.messages_template or []))

    def clone_with_text(self, text_template: str) -> "Prompt":
        if self.text_template is not None:
            return Prompt(text_template=text_template)
        return Prompt(messages_template=[{"role": "system", "content": text_template}])

    def to_json(self) -> Dict[str, Any]:
        if self.text_template is not None:
            return {"textTemplate": self.text_template}
        return {"messagesTemplate": self.messages_template or []}

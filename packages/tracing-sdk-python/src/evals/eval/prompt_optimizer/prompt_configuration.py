from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional, TypedDict

PromptConfigurationId = str
ModuleId = str
ScoreVector = List[float]
ScoreTable = Dict[PromptConfigurationId, ScoreVector]

DEFAULT_MODULE_ID: ModuleId = "__module__"


class PromptConfiguration(TypedDict):
    id: PromptConfigurationId
    parent: Optional[PromptConfigurationId]
    prompts: Dict[ModuleId, Any]


def create_prompt_configuration(
    *,
    prompts: Dict[ModuleId, Any],
    parent: Optional[PromptConfigurationId] = None,
    id: Optional[PromptConfigurationId] = None,
) -> PromptConfiguration:
    return {
        "id": id if id is not None else str(uuid.uuid4()),
        "parent": parent,
        "prompts": dict(prompts),
    }

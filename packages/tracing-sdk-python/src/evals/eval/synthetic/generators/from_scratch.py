from __future__ import annotations

from typing import Any, Dict, List, Optional

from ..case_generator import generate_synthetic_case_candidates


def generate_from_scratch_cases(
    *, schema: Dict[str, Any], options: Dict[str, Any], force_fallback: Optional[bool] = None
) -> List[Dict[str, Any]]:
    cases = generate_synthetic_case_candidates(schema=schema, options=options, force_fallback=bool(force_fallback))
    return [
        {**case_item, "source": {"method": "from_scratch", **(case_item.get("source") or {})}}
        for case_item in cases
    ]

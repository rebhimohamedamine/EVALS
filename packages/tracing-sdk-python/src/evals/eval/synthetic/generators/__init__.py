"""Generator submodules — intentionally not re-exported here.

`from_scratch.py` depends on `..case_generator`, which itself depends on
`.common` — eagerly importing the generators here would make importing
`generators.common` (from `case_generator.py`) re-enter this package's
`__init__` and circularly re-import `case_generator` before it finishes
initializing. Import each generator from its own submodule instead, e.g.
`from evals.eval.synthetic.generators.from_scratch import
generate_from_scratch_cases` (see `evals.eval.synthetic` for the public,
non-circular re-export)."""

from __future__ import annotations

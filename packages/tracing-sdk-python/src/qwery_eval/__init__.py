"""Deprecated compatibility shim — use `import evals` instead."""

from evals import *  # noqa: F403
from evals import __all__  # noqa: F401

import warnings

warnings.warn(
    "`qwery_eval` is deprecated; import `evals` instead.",
    DeprecationWarning,
    stacklevel=2,
)

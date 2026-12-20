"""Shared setup for the Python test suite.

The reference code is plain scripts, not a package, so the directories they live in go on
sys.path here, the way each script puts its own neighbours on the path when it runs.

    python3 -m pytest -q tests
"""
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
for d in ("experiments", "training/mainnet", "training/chat"):
    p = str(ROOT / d)
    if p not in sys.path:
        sys.path.insert(0, p)

NET_LIB = (ROOT / "contracts/net/src/lib.rs").read_text()
NET_WEIGHTS = (ROOT / "contracts/net/src/weights.rs").read_text()


def rust_const(name, src=NET_LIB):
    """An integer `pub const` from a Rust source, underscores allowed (1_000_000)."""
    m = re.search(rf"pub const {name}: [\w;\[\] ]+ = (-?[\d_]+);", src)
    assert m, f"no integer const {name}"
    return int(m.group(1).replace("_", ""))


def rust_array(name, src=NET_LIB):
    """A `pub const NAME: [T; N] = [...]` array of integers."""
    m = re.search(rf"pub const {name}: \[\w+; \d+\] = \[([^\]]*)\];", src)
    assert m, f"no array const {name}"
    return [int(v.strip().replace("_", "")) for v in m.group(1).split(",") if v.strip()]


@pytest.fixture(scope="session")
def mainnet_split():
    """fee_rules.load(): (fit, validation, test) mainnet trades with the network's score on each.
    Takes about two seconds, so it is loaded once; tests must not mutate the rows."""
    import fee_rules
    return fee_rules.load()

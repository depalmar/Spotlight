"""The analytics payload reports the active scoring weights."""
from unittest.mock import patch

import config
from modules.insights import build_insights


def test_build_insights_includes_active_weights():
    custom = {"remote": 50, "role_fit": 25, "company": 15, "comp": 10}
    with patch.object(config, "SCORING_WEIGHTS", custom):
        assert build_insights([], [], "2026-12-09")["weights"] == custom

"""Tests for modules/remote_detect.py — rule-based remote policy detection."""
import pytest

from modules.remote_detect import apply_remote_detection, detect_remote_policy, resolve_remote_policy


@pytest.mark.parametrize(("location", "expected"), [
    ("Remote", "remote"),
    ("Remote (US)", "remote"),
    ("US - Remote", "remote"),
    ("Remote, United States", "remote"),
    ("Hybrid - New York, NY", "hybrid"),
    ("San Francisco, CA (Hybrid)", "hybrid"),
    ("Remote or Hybrid (London)", "hybrid"),
    ("On-site - Austin, TX", "onsite"),
    ("Onsite, Berlin", "onsite"),
    ("San Francisco, CA", "unknown"),
    ("", "unknown"),
    (None, "unknown"),
    ("No remote - Chicago, IL", "unknown"),
])
def test_location(location, expected):
    assert detect_remote_policy(location, "") == expected


@pytest.mark.parametrize(("description", "expected"), [
    ("This is a fully remote position open to candidates anywhere.", "remote"),
    ("We are a remote-friendly company.", "remote"),
    ("We are a remote-first team.", "remote"),
    ("Location: Remote (US)", "remote"),
    ("This role is 100% remote.", "remote"),
    ("You will work from home with quarterly offsites.", "remote"),
    ("Remote within the United States.", "remote"),
    ("This is a hybrid role based in Boston.", "hybrid"),
    ("We offer a hybrid work schedule.", "hybrid"),
    ("Expect to be in-office 3 days a week.", "hybrid"),
    ("Employees come in 2 days per week in the office.", "hybrid"),
    ("Remote-friendly, but we expect 3 days per week in our Seattle office.", "hybrid"),
    ("This is an on-site role in our Denver lab.", "onsite"),
    ("This position is fully on-site.", "onsite"),
    ("You must be onsite at the customer facility.", "onsite"),
    ("The team works 5 days a week in the office.", "onsite"),
    ("In-person role at our HQ.", "onsite"),
])
def test_description_positive(description, expected):
    assert detect_remote_policy("Boston, MA", description) == expected


@pytest.mark.parametrize("description", [
    # Negated remote must never read as remote.
    "No remote work is available for this position.",
    "This is not a remote role.",
    "This role is not eligible for remote work.",
    "Remote work is not available.",
    "We do not offer remote work.",
    "Non-remote position.",
    # Bare keywords in unrelated contexts.
    "Provide remote access and remote support to customers.",
    "Experience with remote sensing and remote code execution bugs.",
    "Collaborate with remote teams across time zones.",
    "Manage our hybrid cloud environment and hybrid models.",
    "On-site gym and on-site interviews. Onsite customer visits twice a year.",
    "You will occasionally work remotely.",
    "Ship features within 3 days of a request; office hours are flexible.",
    "",
])
def test_description_false_positive_guards(description):
    assert detect_remote_policy("Boston, MA", description) == "unknown"


def test_negated_remote_with_onsite_signal_is_onsite():
    text = "This is not a remote position. This is an on-site role in Dallas."
    assert detect_remote_policy(None, text) == "onsite"


def test_conflicting_remote_and_onsite_is_unknown():
    text = "Fully remote for most teams. This is an on-site role for hardware staff."
    assert detect_remote_policy(None, text) == "unknown"


def test_location_wins_over_description():
    assert detect_remote_policy("Remote", "This is an on-site role.") == "remote"


@pytest.mark.parametrize("current", ["onsite", "hybrid", "remote", "Onsite", " HYBRID "])
def test_never_overrides_known_value(current):
    assert resolve_remote_policy(current, "Remote", "Fully remote.") == current.strip().lower()


@pytest.mark.parametrize("current", ["unknown", "", None, "n/a"])
def test_resolves_unknown_values(current):
    assert resolve_remote_policy(current, "Remote (US)", "") == "remote"


def test_apply_remote_detection_fills_unknown_only():
    job = {"remote_policy": "unknown", "location": "Austin, TX", "description_raw": "This is a hybrid role."}
    assert apply_remote_detection(job)["remote_policy"] == "hybrid"

    known = {"remote_policy": "onsite", "location": "Remote", "description_raw": "Fully remote."}
    assert apply_remote_detection(known)["remote_policy"] == "onsite"

    summary_only = {"remote_policy": None, "location": None, "description_summary": "A fully remote team."}
    assert apply_remote_detection(summary_only)["remote_policy"] == "remote"

    nothing = {"location": "Paris"}
    assert apply_remote_detection(nothing)["remote_policy"] == "unknown"

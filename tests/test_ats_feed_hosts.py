"""ATS feed URLs from search_config.json: https only, vendor hosts only."""
from unittest.mock import MagicMock, patch

import pytest

from modules import poller
from modules.ats_adapters import feed_url_problem


class TestFeedUrlAllowList:
    @pytest.mark.parametrize(("api_type", "url"), [
        ("greenhouse", "https://boards-api.greenhouse.io/v1/boards/acme/jobs"),
        ("greenhouse", "https://api.greenhouse.io/v1/boards/acme/jobs"),
        ("lever", "https://api.lever.co/v0/postings/acme"),
        ("ashby", "https://api.ashbyhq.com/posting-api/job-board/acme"),
        ("ashby", "https://jobs.ashbyhq.com/api/acme"),
        ("workday", "https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/careers/jobs"),
        ("workday", "https://ACME.wd5.MyWorkdayJobs.com:443/x"),
    ])
    def test_vendor_hosts_are_allowed(self, api_type, url):
        assert feed_url_problem(api_type, url) is None

    @pytest.mark.parametrize(("api_type", "url"), [
        ("greenhouse", "http://boards-api.greenhouse.io/v1/boards/acme/jobs"),    # not https
        ("greenhouse", "https://127.0.0.1:8001/api/settings/env"),
        ("greenhouse", "https://169.254.169.254/latest/meta-data/"),
        ("greenhouse", "https://boards-api.greenhouse.io.evil.example/x"),
        ("greenhouse", "https://evil.example/boards-api.greenhouse.io"),
        ("greenhouse", "https://user:pw@boards-api.greenhouse.io/x"),
        ("greenhouse", "https://api.lever.co/v0/postings/acme"),                  # another adapter's host
        ("lever", "https://evil-api.lever.co/x"),
        ("workday", "https://myworkdayjobs.com/x"),                               # bare suffix, no tenant
        ("workday", "https://evilmyworkdayjobs.com/x"),
        ("workday", "https://myworkdayjobs.com.evil.example/x"),
        ("workday", "file:///etc/passwd"),
        ("workday", "https://acme.myworkdayjobs.com:notaport/x"),
        ("nope", "https://api.lever.co/x"),
        ("lever", ""),
        ("lever", None),
    ])
    def test_everything_else_is_refused(self, api_type, url):
        assert feed_url_problem(api_type, url)

    def test_env_override_adds_hosts(self, monkeypatch):
        url = "https://careers.internal.example/feed.json"
        assert feed_url_problem("workday", url)
        monkeypatch.setenv("SPOTLIGHT_ATS_EXTRA_HOSTS", "other.example, .internal.example")
        assert feed_url_problem("workday", url) is None
        assert feed_url_problem("workday", "https://other.example/feed")  is None
        assert feed_url_problem("workday", "http://careers.internal.example/feed.json")  # still https only


class TestPollerSkipsDisallowedFeeds:
    def test_disallowed_feed_is_skipped_and_logged(self, caplog):
        adapter = MagicMock()
        source = {"company": "Acme", "url": "https://127.0.0.1:8001/api/jobs", "type": "greenhouse"}
        with patch.object(poller, "get_adapter", return_value=adapter), caplog.at_level("WARNING"):
            assert poller._poll_career_api(source) == (0, 0)
        adapter.fetch_jobs.assert_not_called()
        assert "Skipping greenhouse feed for Acme" in caplog.text

    def test_allowed_feed_is_fetched(self):
        adapter = MagicMock()
        adapter.fetch_jobs.return_value = []
        url = "https://boards-api.greenhouse.io/v1/boards/acme/jobs"
        with patch.object(poller, "get_adapter", return_value=adapter), \
             patch.object(poller, "_load_search_config", return_value={}):
            assert poller._poll_career_api({"company": "Acme", "url": url, "type": "greenhouse"}) == (0, 0)
        adapter.fetch_jobs.assert_called_once_with(url, "Acme")

    def test_example_config_feeds_all_pass(self):
        import json

        import config

        example = json.loads((config.BASE_DIR / "search_config.example.json").read_text(encoding="utf-8"))
        feeds = example.get("direct_career_apis", [])
        assert feeds
        assert [f for f in feeds if feed_url_problem(f["type"], f["url"])] == []

"""Tests for modules/extractor.py — SSRF guard on outbound URL fetching."""
from unittest.mock import patch

import pytest

from modules.extractor import _assert_fetchable_url


class TestAssertFetchableUrl:
    @pytest.mark.parametrize("url", [
        "http://169.254.169.254/latest/meta-data/",  # cloud metadata (link-local)
        "http://127.0.0.1:8001/api/jobs",            # loopback (numeric)
        "http://localhost/admin",                    # loopback (by name)
        "http://10.0.0.5/internal",                  # private
        "http://192.168.1.10/",                      # private
        "http://[::1]/",                             # IPv6 loopback
    ])
    def test_rejects_internal_addresses(self, url):
        with pytest.raises(ValueError):
            _assert_fetchable_url(url)

    @pytest.mark.parametrize("url", [
        "ftp://example.com/file",
        "file:///etc/passwd",
        "gopher://example.com/",
        "https:///no-host",
    ])
    def test_rejects_non_http_or_hostless(self, url):
        with pytest.raises(ValueError):
            _assert_fetchable_url(url)

    def test_allows_public_url(self):
        # Mock DNS so the test doesn't depend on network; 93.184.216.34 is public.
        with patch(
            "modules.extractor.socket.getaddrinfo",
            return_value=[(2, 1, 6, "", ("93.184.216.34", 443))],
        ):
            _assert_fetchable_url("https://boards.greenhouse.io/acme/jobs/1")  # must not raise

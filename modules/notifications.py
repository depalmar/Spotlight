"""Email and Slack notifications for new high-scoring jobs.

Title, company and URL come from job feeds and web search results, so they are
untrusted: they are escaped for each format (HTML for the email body, Slack's
mrkdwn rules for Slack), line breaks are removed from the email subject, and a
link is only included when the URL is plain http(s).
"""
import html
import logging
import os
import ssl
from urllib.parse import urlsplit

import httpx

logger = logging.getLogger(__name__)
NOTIFICATION_SCORE_THRESHOLD = int(os.getenv("NOTIFICATION_SCORE_THRESHOLD", "70"))
SLACK_WEBHOOK_URL = os.getenv("SLACK_WEBHOOK_URL", "")
SMTP_HOST = os.getenv("SMTP_HOST", "")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
NOTIFICATION_EMAIL_TO = os.getenv("NOTIFICATION_EMAIL_TO", "")
SMTP_TIMEOUT_SECONDS = 30
_MAX_FIELD = 200


def _one_line(value: object, default: str) -> str:
    """A single line (no CR/LF or other control characters), capped."""
    text = "" if value is None else str(value)
    text = "".join(ch if ch.isprintable() else " " for ch in text)
    text = " ".join(text.split())[:_MAX_FIELD]
    return text or default


def safe_http_url(url: object) -> str | None:
    """The URL when it is a plain http(s) URL with a host, else None."""
    if not isinstance(url, str):
        return None
    candidate = url.strip()
    if not candidate or any(not ch.isprintable() or ch.isspace() for ch in candidate):
        return None
    try:
        parts = urlsplit(candidate)
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        return None
    return candidate


def slack_escape(text: str) -> str:
    """Escape the three characters Slack treats as control sequences in mrkdwn."""
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def notify_new_high_scoring_job(job):
    score = job.get("score_total") or 0
    if score < NOTIFICATION_SCORE_THRESHOLD:
        return
    title = _one_line(job.get("title"), "Unknown")
    company = _one_line(job.get("company"), "Unknown")
    url = safe_http_url(job.get("url"))
    remote = _one_line(job.get("remote_policy"), "unknown").capitalize()
    text = f"New high-scoring job: {title} at {company} (score {score:.0f}, {remote})"
    if url:
        text += " - " + url
    _send_slack(text, title, company, score, url)
    _send_email(text, title, company, score, url)


def build_slack_payload(body: str, title: str, company: str, score: float, url: str | None) -> dict:
    payload: dict = {"text": slack_escape(body)}
    # Slack ends a <url|label> link at "|" or ">": refuse URLs containing them.
    link_url = url if url and "|" not in url and ">" not in url else None
    lines = [f"Score: {score:.0f}/100"]
    if link_url:
        lines.append(f"<{link_url.replace('&', '&amp;').replace('<', '&lt;')}|View job>")
    payload["blocks"] = [
        {"type": "section", "text": {"type": "mrkdwn", "text": f"*{slack_escape(title)}* at *{slack_escape(company)}*"}},
        {"type": "section", "text": {"type": "mrkdwn", "text": "\n".join(lines)}},
    ]
    return payload


def _send_slack(body, title, company, score, url):
    if not SLACK_WEBHOOK_URL:
        return
    try:
        resp = httpx.post(SLACK_WEBHOOK_URL, json=build_slack_payload(body, title, company, score, url), timeout=10.0)
        resp.raise_for_status()
    except Exception as e:
        logger.warning("Slack notification failed: %s", e)


def build_email(body: str, title: str, company: str, url: str | None):
    """The notification message: a plain-text part and an escaped HTML part."""
    from email.mime.multipart import MIMEMultipart
    from email.mime.text import MIMEText

    msg = MIMEMultipart("alternative")
    msg["Subject"] = _one_line(f"[Spotlight] High-scoring job: {title} at {company}", "[Spotlight] High-scoring job")
    msg["From"] = SMTP_USER
    msg["To"] = NOTIFICATION_EMAIL_TO
    html_body = f"<p>{html.escape(body, quote=True)}</p>"
    if url:
        html_body += f"<p><a href=\"{html.escape(url, quote=True)}\">View job</a></p>"
    msg.attach(MIMEText(body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))
    return msg


def _send_email(body, title, company, score, url):
    if not all([SMTP_HOST, SMTP_USER, SMTP_PASSWORD, NOTIFICATION_EMAIL_TO]):
        return
    try:
        import smtplib

        msg = build_email(body, title, company, url)
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=SMTP_TIMEOUT_SECONDS) as server:
            # Verify the server certificate and host name before sending the password.
            server.starttls(context=ssl.create_default_context())
            server.login(SMTP_USER, SMTP_PASSWORD)
            server.sendmail(SMTP_USER, [e.strip() for e in NOTIFICATION_EMAIL_TO.split(",")], msg.as_string())
    except Exception as e:
        logger.warning("Email notification failed: %s", e)

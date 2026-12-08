"""Email and Slack notifications for new high-scoring jobs."""
import logging
import os

import httpx

logger = logging.getLogger(__name__)
NOTIFICATION_SCORE_THRESHOLD = int(os.getenv("NOTIFICATION_SCORE_THRESHOLD", "70"))
SLACK_WEBHOOK_URL = os.getenv("SLACK_WEBHOOK_URL", "")
SMTP_HOST = os.getenv("SMTP_HOST", "")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
NOTIFICATION_EMAIL_TO = os.getenv("NOTIFICATION_EMAIL_TO", "")

def notify_new_high_scoring_job(job):
    score = job.get("score_total") or 0
    if score < NOTIFICATION_SCORE_THRESHOLD:
        return
    title = job.get("title", "Unknown")
    company = job.get("company", "Unknown")
    url = job.get("url", "")
    remote = (job.get("remote_policy") or "unknown").capitalize()
    text = f"New high-scoring job: {title} at {company} (score {score:.0f}, {remote})"
    if url:
        text += " - " + url
    _send_slack(text, title, company, score, url)
    _send_email(text, title, company, score, url)

def _send_slack(body, title, company, score, url):
    if not SLACK_WEBHOOK_URL:
        return
    try:
        payload = {"text": body}
        if url:
            payload["blocks"] = [{"type": "section", "text": {"type": "mrkdwn", "text": f"*{title}* at *{company}*"}}, {"type": "section", "text": {"type": "mrkdwn", "text": f"Score: {score:.0f}/100" + chr(10) + f"<{url}|View job>"}}]
        resp = httpx.post(SLACK_WEBHOOK_URL, json=payload, timeout=10.0)
        resp.raise_for_status()
    except Exception as e:
        logger.warning("Slack notification failed: %s", e)

def _send_email(body, title, company, score, url):
    if not all([SMTP_HOST, SMTP_USER, SMTP_PASSWORD, NOTIFICATION_EMAIL_TO]):
        return
    try:
        import smtplib
        from email.mime.multipart import MIMEMultipart
        from email.mime.text import MIMEText
        msg = MIMEMultipart("alternative")
        msg["Subject"] = f"[Spotlight] High-scoring job: {title} at {company}"
        msg["From"] = SMTP_USER
        msg["To"] = NOTIFICATION_EMAIL_TO
        html = f"<p>{body}</p>"
        if url:
            html += f"<p><a href=\"{url}\">View job</a></p>"
        msg.attach(MIMEText(html, "html"))
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
            server.starttls()
            server.login(SMTP_USER, SMTP_PASSWORD)
            server.sendmail(SMTP_USER, [e.strip() for e in NOTIFICATION_EMAIL_TO.split(",")], msg.as_string())
    except Exception as e:
        logger.warning("Email notification failed: %s", e)

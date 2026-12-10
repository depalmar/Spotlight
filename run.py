"""Launcher that starts both Streamlit and FastAPI servers."""

import logging
import os
import subprocess
import sys
import time

import db
from config import POLLING_ENABLED, STREAMLIT_PORT, WEBHOOK_PORT

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger(__name__)


def main() -> None:
    """Start Streamlit dashboard and FastAPI webhook server."""
    db.ensure_initialized()
    processes: list[subprocess.Popen] = []

    try:
        logger.info("Starting FastAPI webhook server on port %d...", WEBHOOK_PORT)
        api_proc = subprocess.Popen(
            [
                sys.executable, "-m", "uvicorn",
                "api:app",
                # Bind to loopback by default so the API isn't exposed to the
                # whole LAN; override with API_HOST=0.0.0.0 only behind auth.
                "--host", os.getenv("API_HOST", "127.0.0.1"),
                "--port", str(WEBHOOK_PORT),
                # The client address is the socket peer, never X-Forwarded-For:
                # a local caller must not pick its own rate-limit bucket.
                "--no-proxy-headers",
                "--log-level", "info",
            ],
            cwd=os.path.dirname(os.path.abspath(__file__)),
        )
        processes.append(api_proc)

        time.sleep(2)

        logger.info("Starting Streamlit dashboard on port %d...", STREAMLIT_PORT)
        streamlit_proc = subprocess.Popen(
            [
                sys.executable, "-m", "streamlit",
                "run", "app.py",
                "--server.port", str(STREAMLIT_PORT),
                # Loopback by default, like the API above. STREAMLIT_HOST=0.0.0.0
                # is for containers (the Dockerfile sets it); see SECURITY.md.
                "--server.address", os.getenv("STREAMLIT_HOST", "127.0.0.1"),
                "--server.headless", "true",
            ],
            cwd=os.path.dirname(os.path.abspath(__file__)),
        )
        processes.append(streamlit_proc)

        if POLLING_ENABLED:
            logger.info("Starting job poller...")
            from modules.poller import start_polling
            start_polling()

        logger.info("Spotlight is running!")
        logger.info("  Dashboard: http://localhost:%d", STREAMLIT_PORT)
        logger.info("  Webhook:   http://localhost:%d", WEBHOOK_PORT)
        logger.info("  Press Ctrl+C to stop.")

        while True:
            for proc in processes:
                if proc.poll() is not None:
                    logger.warning("Process %d exited with code %s", proc.pid, proc.returncode)
                    _shutdown(processes)
                    return
            time.sleep(1)

    except KeyboardInterrupt:
        logger.info("Shutting down...")
        _shutdown(processes)


def _shutdown(processes: list[subprocess.Popen]) -> None:
    """Gracefully shut down all processes (cross-platform)."""
    for proc in processes:
        if proc.poll() is None:
            proc.terminate()

    time.sleep(2)

    for proc in processes:
        if proc.poll() is None:
            proc.kill()

    logger.info("All processes stopped.")


if __name__ == "__main__":
    main()

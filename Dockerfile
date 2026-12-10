FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Install Playwright browsers for JS-gated job pages. The browser goes in a
# shared path so the unprivileged user below can run it.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN pip install --no-cache-dir playwright \
    && playwright install --with-deps chromium \
    && chmod -R a+rX /ms-playwright

# Run as an unprivileged user. The uid defaults to 1000 so files written to the
# bind-mounted ./data and ./output stay owned by the usual first user on a Linux
# host; build with --build-arg APP_UID=$(id -u) if yours differs.
ARG APP_UID=1000
RUN useradd --create-home --uid "${APP_UID}" --shell /usr/sbin/nologin spotlight

COPY --chown=spotlight:spotlight . .
RUN mkdir -p /app/data /app/output && chown -R spotlight:spotlight /app
VOLUME ["/app/data", "/app/output"]

# Inside the container the servers must listen on all interfaces, or Docker's
# port mapping cannot reach them. Which HOST interface they appear on is decided
# by the publish address: docker-compose.yml uses 127.0.0.1. With plain
# `docker run`, write -p 127.0.0.1:8001:8001 (a bare -p 8001:8001 exposes the
# app to the whole network; see SECURITY.md).
ENV API_HOST=0.0.0.0 \
    STREAMLIT_HOST=0.0.0.0

# Chromium's own sandbox needs unprivileged user namespaces, which Docker's
# default seccomp profile blocks, so a sandboxed launch fails here and the app
# would fall back to an unsandboxed one anyway. Skip the doomed attempt. The
# process still runs as an unprivileged user, behind the app's egress proxy
# (modules/net_guard.py). To turn the sandbox on, run the container with a
# seccomp profile that allows user namespaces (Playwright publishes one:
# https://playwright.dev/docs/docker) and set SPOTLIGHT_CHROMIUM_SANDBOX=1.
ENV SPOTLIGHT_CHROMIUM_SANDBOX=0

USER spotlight

EXPOSE 8501 8001

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD python -c "import httpx; httpx.get('http://localhost:8001/health').raise_for_status()"

# run.py starts uvicorn with --no-proxy-headers (client address = socket peer)
# and Streamlit with the Host allow-list from .streamlit/config.toml.
CMD ["python", "run.py"]

"""Pluggable AI provider registry with fallback chain."""

import json
import logging
import re
import time
from abc import ABC, abstractmethod
from datetime import date
from typing import Any

import httpx

try:
    from google import genai
    from google.genai import types as genai_types
except ImportError:
    genai = None  # type: ignore[assignment]
    genai_types = None  # type: ignore[assignment]

try:
    import openai
except ImportError:
    openai = None  # type: ignore[assignment]

try:
    from anthropic import Anthropic
except ImportError:
    Anthropic = None  # type: ignore[assignment,misc]

logger = logging.getLogger(__name__)

_API_TIMEOUT = 120.0
_PROBE_TIMEOUT = 30.0  # a Settings key test should answer quickly or fail
_MAX_TRANSIENT_RETRIES = 2
_RETRY_BACKOFF_BASE = 0.25

# Statuses/error shapes worth retrying the *same* provider for. Deliberately
# narrow: a local "connection refused" (e.g. Ollama not running) is permanent,
# not transient, so we key off HTTP status and rate-limit/timeout markers only.
_TRANSIENT_STATUS = {408, 409, 425, 429, 500, 502, 503, 504, 529}
_TRANSIENT_NAME_MARKERS = (
    "timeout", "ratelimit", "rate_limit", "overloaded",
    "serviceunavailable", "apiconnection",
)


def _status_code(e: Exception) -> int | None:
    status = getattr(getattr(e, "response", None), "status_code", None)
    return status if isinstance(status, int) else None


def _is_timeout(e: Exception) -> bool:
    return "timeout" in type(e).__name__.lower()


def _is_transient(e: Exception) -> bool:
    """Heuristic: is this provider error worth a short retry on the same provider?"""
    status = _status_code(e)
    if status is not None and status in _TRANSIENT_STATUS:
        return True
    if any(m in type(e).__name__.lower() for m in _TRANSIENT_NAME_MARKERS):
        return True
    msg = str(e).lower()
    return "rate limit" in msg or "overloaded" in msg or "too many requests" in msg

_PROMPT_INJECTION_PATTERNS = re.compile(
    r"(?:ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions"
    r"|you\s+are\s+now\s+(?:a\s+)?(?:different|new)\s+(?:assistant|ai|bot)"
    r"|system\s*:\s*\n"
    r"|<\s*/?\s*(?:system|instructions?|prompt)[\s>]"
    r"|(?:^|\n)\s*(?:SYSTEM|INSTRUCTIONS?)\s*:)",
    re.IGNORECASE,
)


def sanitize_prompt_input(text: str) -> str:
    """Strip common prompt injection patterns from untrusted text."""
    return _PROMPT_INJECTION_PATTERNS.sub("[REDACTED]", text)


# ---------------------------------------------------------------------------
# Provider protocol
# ---------------------------------------------------------------------------

class AIProvider(ABC):
    """Interface that all AI providers must implement."""

    name: str
    # Retry this provider after a timeout. A cloud timeout is usually a brief
    # hiccup; a local model that ran out of time would only start over.
    retry_timeouts: bool = True

    @abstractmethod
    def is_available(self) -> bool:
        """Return True if this provider is configured and ready."""

    @abstractmethod
    def call(self, prompt: str, system: str | None, max_tokens: int) -> str:
        """Send a prompt and return the response text."""

    def probe(self, prompt: str, max_tokens: int, model: str | None = None, api_key: str | None = None) -> str:
        """One test call for the Settings key test.

        ``api_key`` is a key the user typed but has not saved: it is used for
        this one call on a fresh client that is not kept, and it is never
        stored, cached or logged. Without it the saved credentials are used.
        ``model`` overrides the saved model for this call only.
        """
        raise NotImplementedError(f"{self.name} cannot be tested with a key")


# ---------------------------------------------------------------------------
# Built-in providers
# ---------------------------------------------------------------------------

# Models that accept Anthropic's server-side refusal fallback ("default" form).
# On a safety decline the API re-runs the request on a suitable fallback model
# inside the same call. Claude Haiku 5.5 has no server-side fallback.
_SERVER_FALLBACK_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"}
_SERVER_FALLBACK_BETA = "server-side-fallback-2026-07-01"


# Room for thinking on top of the caller's requested answer length, and a cap that
# keeps non-streaming requests well inside the SDK's HTTP timeout.
_THINKING_HEADROOM_TOKENS = 6000
_MAX_NON_STREAMING_TOKENS = 16000


class AnthropicProvider(AIProvider):
    name = "anthropic"

    def __init__(self) -> None:
        self._client: Anthropic | None = None
        self._client_key: tuple[str, str] | None = None

    def is_available(self) -> bool:
        import config
        return config.anthropic_available()

    def _get_client(self) -> Anthropic:
        import config
        if config.ANTHROPIC_AUTH == "console":
            # Explicit profile= makes the SDK ignore ANTHROPIC_API_KEY/AUTH_TOKEN in
            # the environment (an empty ANTHROPIC_API_KEY= would otherwise win) and
            # read + refresh the `ant auth login` token itself.
            ident = ("console", config.console_profile_name())
            if self._client is None or self._client_key != ident:
                # Plain float: anthropic>=2.x is built on httpx2 and rejects httpx.Timeout.
                self._client = Anthropic(profile=ident[1], timeout=_API_TIMEOUT)
                self._client_key = ident
        else:
            ident = ("api_key", config.ANTHROPIC_API_KEY)
            if self._client is None or self._client_key != ident:
                self._client = Anthropic(api_key=config.ANTHROPIC_API_KEY, timeout=_API_TIMEOUT)
                self._client_key = ident
        return self._client

    def call(self, prompt: str, system: str | None, max_tokens: int) -> str:
        import config
        return self._request(self._get_client(), config.CLAUDE_MODEL, prompt, system, max_tokens)

    def probe(self, prompt: str, max_tokens: int, model: str | None = None, api_key: str | None = None) -> str:
        import config
        # A typed key gets its own client, dropped after this call (never cached on self).
        client = Anthropic(api_key=api_key, timeout=_PROBE_TIMEOUT) if api_key else self._get_client()
        return self._request(client, model or config.CLAUDE_MODEL, prompt, None, max_tokens)

    def _request(self, client: Any, model: str, prompt: str, system: str | None, max_tokens: int) -> str:
        kwargs: dict[str, Any] = {
            "model": model,
            # Callers pass the length they want for the visible answer. Current
            # Claude models think first and that thinking counts against
            # max_tokens, so without headroom a long answer is cut off mid-way.
            "max_tokens": min(max_tokens + _THINKING_HEADROOM_TOKENS, _MAX_NON_STREAMING_TOKENS),
            "messages": [{"role": "user", "content": prompt}],
        }
        if system:
            kwargs["system"] = system
        if model in _SERVER_FALLBACK_MODELS:
            response = client.beta.messages.create(
                betas=[_SERVER_FALLBACK_BETA], fallbacks="default", **kwargs
            )
        else:
            response = client.messages.create(**kwargs)
        if response.stop_reason == "refusal":
            raise RuntimeError("Claude declined this request (refusal).")
        # Current models return thinking blocks before the text, so never assume
        # content[0] is text.
        text = "".join(block.text for block in response.content if block.type == "text")
        if response.stop_reason == "max_tokens":
            logger.warning("Claude reply hit the %d-token limit and was cut off.", kwargs["max_tokens"])
            # Tell the reader, unless this is JSON for a parser (a note would not help it).
            if text.strip() and text.lstrip()[:1] not in "{[" and "```json" not in text[:40]:
                text = text.rstrip() + "\n\n*This reply reached the length limit and was cut off. Ask me to continue.*"
        return text


class GeminiProvider(AIProvider):
    name = "gemini"

    def __init__(self) -> None:
        self._client = None

    def is_available(self) -> bool:
        import config
        return bool(config.GOOGLE_API_KEY)

    @staticmethod
    def _new_client(api_key: str, timeout: float) -> Any:
        # google-genai takes the HTTP timeout in milliseconds.
        return genai.Client(api_key=api_key, http_options=genai_types.HttpOptions(timeout=int(timeout * 1000)))

    def call(self, prompt: str, system: str | None, max_tokens: int) -> str:
        import config
        if self._client is None or getattr(self, '_last_key', None) != config.GOOGLE_API_KEY:
            self._client = self._new_client(config.GOOGLE_API_KEY, _API_TIMEOUT)
            self._last_key = config.GOOGLE_API_KEY
        return self._request(self._client, config.GEMINI_MODEL, prompt, system, max_tokens)

    def probe(self, prompt: str, max_tokens: int, model: str | None = None, api_key: str | None = None) -> str:
        import config
        # Always a fresh client, never kept: a typed key must not outlive this call.
        client = self._new_client(api_key or config.GOOGLE_API_KEY, _PROBE_TIMEOUT)
        return self._request(client, model or config.GEMINI_MODEL, prompt, None, max_tokens)

    @staticmethod
    def _request(client: Any, model: str, prompt: str, system: str | None, max_tokens: int) -> str:
        gen_config = genai_types.GenerateContentConfig(
            max_output_tokens=max_tokens,
            system_instruction=system or None,
        )
        response = client.models.generate_content(model=model, contents=prompt, config=gen_config)
        return response.text or ""


class OpenAIProvider(AIProvider):
    name = "openai"

    def __init__(self) -> None:
        self._client = None

    def is_available(self) -> bool:
        import config
        return bool(config.OPENAI_API_KEY)

    def call(self, prompt: str, system: str | None, max_tokens: int) -> str:
        import config
        if self._client is None or getattr(self, '_last_key', None) != config.OPENAI_API_KEY:
            self._client = openai.OpenAI(api_key=config.OPENAI_API_KEY, timeout=_API_TIMEOUT)
            self._last_key = config.OPENAI_API_KEY
        return self._request(self._client, config.GPT_MODEL, prompt, system, max_tokens)

    def probe(self, prompt: str, max_tokens: int, model: str | None = None, api_key: str | None = None) -> str:
        import config
        # Always a fresh client, never kept: a typed key must not outlive this call.
        client = openai.OpenAI(api_key=api_key or config.OPENAI_API_KEY, timeout=_PROBE_TIMEOUT)
        return self._request(client, model or config.GPT_MODEL, prompt, None, max_tokens)

    @staticmethod
    def _request(client: Any, model: str, prompt: str, system: str | None, max_tokens: int) -> str:
        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})

        response = client.chat.completions.create(
            model=model,
            messages=messages,
            # max_tokens is deprecated and rejected by reasoning models.
            max_completion_tokens=max_tokens,
        )
        return response.choices[0].message.content

class OllamaProvider(AIProvider):
    name = "ollama"
    retry_timeouts = False

    def is_available(self) -> bool:
        import config
        return bool(config.OLLAMA_BASE_URL)

    def call(self, prompt: str, system: str | None, max_tokens: int) -> str:
        import config
        return self._generate(prompt, system, max_tokens, float(config.OLLAMA_TIMEOUT))

    def probe(self, prompt: str, max_tokens: int, model: str | None = None, api_key: str | None = None) -> str:
        # No key and no model menu: the test is one short call. It may have to
        # load the model first, so it gets the cloud call limit, not the probe one.
        import config
        return self._generate(prompt, None, max_tokens, min(float(config.OLLAMA_TIMEOUT), _API_TIMEOUT))

    @staticmethod
    def _generate(prompt: str, system: str | None, max_tokens: int, timeout: float) -> str:
        import config
        payload: dict[str, Any] = {
            "model": config.OLLAMA_MODEL,
            "prompt": prompt,
            "stream": False,
            "options": {"num_predict": max_tokens, "num_ctx": config.OLLAMA_NUM_CTX},
        }
        if system:
            payload["system"] = system

        response = httpx.post(
            f"{config.OLLAMA_BASE_URL}/api/generate",
            json=payload,
            # Not streamed, so the reply arrives in one piece when the model is
            # done: the read limit is the whole generation time.
            timeout=httpx.Timeout(timeout, connect=10.0),
        )
        response.raise_for_status()
        return response.json()["response"]


# ---------------------------------------------------------------------------
# Provider registry
# ---------------------------------------------------------------------------

_PROVIDERS: dict[str, AIProvider] = {}


def register_provider(provider: AIProvider) -> None:
    """Register an AI provider by name."""
    _PROVIDERS[provider.name] = provider


def get_provider(name: str) -> AIProvider | None:
    """Look up a registered provider by name."""
    return _PROVIDERS.get(name)


def list_providers() -> list[str]:
    """Return names of all registered providers."""
    return list(_PROVIDERS.keys())


# Register built-in providers
register_provider(AnthropicProvider())
register_provider(GeminiProvider())
register_provider(OpenAIProvider())
register_provider(OllamaProvider())


def _build_provider_chain() -> list[AIProvider]:
    """Build an ordered fallback chain based on AI_PROVIDER config.

    Ollama is in the chain only when it is the primary provider. OLLAMA_BASE_URL
    has a default, so as a silent fallback it would send prompts (résumé,
    pipeline) to whatever listens on that local port (security review F101).
    AI_PROVIDER=ollama uses it, and CHAT_AI_PROVIDER=ollama for chat
    (``call_ai(provider_name="ollama")``).

    The other way round too: with AI_PROVIDER=ollama the chain is Ollama alone.
    Someone who chose a local model must not have a failure (Ollama stopped or
    too slow) send the prompt to a cloud provider whose key is still saved.
    """
    import config
    primary = config.AI_PROVIDER.lower()
    if primary == "ollama":
        return [_PROVIDERS["ollama"]]
    chain: list[AIProvider] = []

    if primary in _PROVIDERS:
        chain.append(_PROVIDERS[primary])

    for name, provider in _PROVIDERS.items():
        if name != primary and name != "ollama":
            chain.append(provider)

    return chain


def _has_configured_provider() -> bool:
    """Return True if at least one cloud AI provider has credentials configured."""
    import config
    return bool(config.anthropic_available() or config.GOOGLE_API_KEY or config.OPENAI_API_KEY)


_MODEL_CONFIG_ATTR = {
    "anthropic": "CLAUDE_MODEL",
    "gemini": "GEMINI_MODEL",
    "openai": "GPT_MODEL",
    "ollama": "OLLAMA_MODEL",
}


def active_model() -> tuple[str, str]:
    """(provider name, model id) the next ``call_ai`` would try first.

    That is the first available provider in the fallback chain. Returns
    ``("", "")`` when no provider is available.
    """
    import config
    for provider in _build_provider_chain():
        if provider.is_available():
            return provider.name, str(getattr(config, _MODEL_CONFIG_ATTR.get(provider.name, ""), "") or "")
    return "", ""


PROVIDER_LABELS: dict[str, str] = {
    "anthropic": "Anthropic (Claude)",
    "gemini": "Google (Gemini)",
    "openai": "OpenAI (GPT)",
    "ollama": "Ollama (local)",
}


def ai_setup_problem(provider_name: str | None = None) -> str:
    """What is missing before AI features can run, as one sentence; "" when a provider is usable.

    ``provider_name`` is the provider the feature asks for (the chat provider
    for chat); by default the primary one. Ollama needs no key, so choosing it
    is never "missing" here (a stopped Ollama shows up as a provider error).
    """
    import config
    if _has_configured_provider():
        return ""
    wanted = (provider_name or config.AI_PROVIDER or "").lower()
    if wanted == "ollama":
        return ""
    label = PROVIDER_LABELS.get(wanted, "your AI provider")
    if wanted == "anthropic" and config.ANTHROPIC_AUTH == "console":
        return (f"No AI provider is set up: {label} has no Claude Console sign-in yet. Run `ant auth login`, "
                "or add an API key in Settings, AI & keys.")
    return f"No AI provider is set up: {label} has no API key yet. Add one in Settings, AI & keys."


class AIProviderError(RuntimeError):
    """Every provider ``call_ai`` tried failed.

    ``str(e)`` carries each provider's error for the log. ``public`` is one
    plain sentence for the user: it names the cause and the next step, and
    holds no key, response body or exception text.
    """

    def __init__(self, message: str, public: str) -> None:
        super().__init__(message)
        self.public = public


def _failure_message(provider_name: str, e: Exception) -> str:
    """``public`` for an :class:`AIProviderError`: why ``provider_name`` failed, for the user."""
    import config
    if provider_name == "ollama":
        if _is_timeout(e):
            return (f"Ollama did not answer within {config.OLLAMA_TIMEOUT} seconds. A local model can be slow without "
                    "a GPU: try a smaller model, give it longer with OLLAMA_TIMEOUT in .env, or let Ollama use a GPU.")
        if isinstance(e, httpx.ConnectError):
            return "Ollama is not reachable. Start Ollama (or check OLLAMA_BASE_URL in .env) and try again."
        if _status_code(e) == 404:
            model = " ".join(str(config.OLLAMA_MODEL).split())[:80]
            return f'Ollama has no model named {model}. Run "ollama pull {model}", or set OLLAMA_MODEL in .env.'
    label = PROVIDER_LABELS.get(provider_name, "The AI provider")
    return f"{label} did not answer. Check Settings, AI & keys, and try again."


# Rough list prices in USD per 1M tokens (input, output). Used for cost
# ESTIMATES before a run and in the Settings cost guide; not a billing source
# of truth. Output prices include thinking/reasoning tokens.
ANTHROPIC_PRICES_PER_MTOK: dict[str, tuple[float, float]] = {
    "claude-opus-5-5": (4.0, 20.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-fable-5-2": (8.0, 40.0),
}
# OpenAI Standard tier, short context, as published on
# https://developers.openai.com/api/docs/pricing (checked 2026-12-10).
OPENAI_PRICES_PER_MTOK: dict[str, tuple[float, float]] = {
    "gpt-6-luna": (0.10, 0.50),
    "gpt-6.1-terra": (1.00, 5.00),
    "gpt-6.2-sol": (2.00, 10.00),
    "gpt-6.2-astra": (8.00, 40.00),
}
# Gemini Developer API paid tier, Standard, as published on
# https://aistudio.google.com/docs/pricing (was ai.google.dev/gemini-api/docs/pricing; checked 2026-12-10).
GEMINI_PRICES_PER_MTOK: dict[str, tuple[float, float]] = {
    "gemini-4-hydrogen": (1.50, 7.50),
    "gemini-4-carbon": (4.00, 20.00),
    # $0.75 / $3.75 through 2026-12-31; the same page lists $1.50 / $7.50 from 2027-01-01.
    "gemini-3.8-flash": (0.75, 3.75),
    "gemini-3.5-flash-lite": (0.30, 2.50),
}
# Published price changes: (model, first day, new price).
_PRICE_CHANGES: tuple[tuple[str, date, tuple[float, float]], ...] = (
    ("gemini-3.8-flash", date(2027, 1, 1), (1.50, 7.50)),
)
PRICES_PER_MTOK: dict[str, tuple[float, float]] = {
    **ANTHROPIC_PRICES_PER_MTOK, **OPENAI_PRICES_PER_MTOK, **GEMINI_PRICES_PER_MTOK,
}


def price_per_mtok(model: str, today: date | None = None) -> tuple[float, float] | None:
    """(input, output) USD per 1M tokens for ``model`` on ``today``, or None without price data."""
    price = PRICES_PER_MTOK.get(model)
    if price is None:
        return None
    today = today or date.today()
    for name, start, new_price in _PRICE_CHANGES:
        if name == model and today >= start:
            price = new_price
    return price


def estimate_cost_usd(model: str, input_tokens: int, output_tokens: int) -> float | None:
    """Estimated USD cost for a token count, or None when the model has no price entry."""
    price = price_per_mtok(model)
    if price is None:
        return None
    return round((input_tokens * price[0] + output_tokens * price[1]) / 1_000_000, 4)


# ---------------------------------------------------------------------------
# Public API (unchanged signatures)
# ---------------------------------------------------------------------------

def call_ai(prompt: str, system: str | None = None, max_tokens: int = 8192, provider_name: str | None = None) -> str:
    """Call AI API with automatic fallback through the provider chain.

    Args:
        prompt: The user prompt to send.
        system: Optional system prompt.
        max_tokens: Maximum tokens in response.

    Returns:
        The AI response text.
    """
    import config
    chain = _build_provider_chain()
    if provider_name:
        requested = get_provider(provider_name.strip().lower())
        # Honour an explicit provider only when it is actually configured;
        # otherwise fall back to the full chain so a provider/key mismatch
        # (e.g. AI_PROVIDER=anthropic but only a Gemini key is set) still works.
        if requested is not None and requested.is_available():
            chain = [requested]
    errors: list[str] = []
    failures: dict[str, Exception] = {}

    for provider in chain:
        if not provider.is_available():
            continue
        for attempt in range(_MAX_TRANSIENT_RETRIES + 1):
            try:
                return provider.call(prompt, system, max_tokens)
            except Exception as e:
                retry = _is_transient(e) and (provider.retry_timeouts or not _is_timeout(e))
                if attempt < _MAX_TRANSIENT_RETRIES and retry:
                    delay = _RETRY_BACKOFF_BASE * (2 ** attempt)
                    logger.warning(
                        "%s transient error (attempt %d/%d): %s — retrying in %.2fs",
                        provider.name, attempt + 1, _MAX_TRANSIENT_RETRIES, e, delay,
                    )
                    time.sleep(delay)
                    continue
                msg = f"{provider.name} failed: {e}"
                logger.warning(msg)
                errors.append(msg)
                failures.setdefault(provider.name, e)
                break

    wanted = (provider_name or config.AI_PROVIDER or "").lower()
    # Ollama needs no key, so choosing it is a setup; its own error says what went wrong.
    if not _has_configured_provider() and wanted != "ollama":
        raise RuntimeError(
            "No AI provider is configured. Add an API key (Anthropic, Gemini, or "
            "OpenAI) in Settings or your .env file."
        )
    # Explain the provider the user chose; if it never ran, the first that did.
    name, err = (wanted, failures[wanted]) if wanted in failures else next(iter(failures.items()), ("", None))
    public = _failure_message(name, err) if err is not None else "No AI provider answered. Check Settings, AI & keys."
    raise AIProviderError(f"All AI providers failed. Errors: {'; '.join(errors)}", public=public)


def call_ai_json(
    prompt: str, system: str | None = None, max_tokens: int = 8192, retries: int = 2, provider_name: str | None = None
) -> dict[str, Any] | list[Any]:
    """Call AI and parse response as JSON with retry logic.

    Args:
        prompt: The user prompt (should request JSON output).
        system: Optional system prompt.
        max_tokens: Maximum tokens in response.
        retries: Number of retries on JSON parse failure.

    Returns:
        Parsed JSON — an object (dict) or an array (list), depending on the prompt.
    """
    last_error = None
    for attempt in range(retries + 1):
        try:
            raw = call_ai(prompt, system, max_tokens, provider_name)
            return _parse_json(raw)
        except (json.JSONDecodeError, ValueError) as e:
            last_error = e
            if attempt < retries:
                logger.warning("JSON parse failed (attempt %d), retrying...", attempt + 1)

    raise ValueError(f"Failed to parse AI response as JSON after {retries + 1} attempts: {last_error}")


# ---------------------------------------------------------------------------
# JSON parsing helpers
# ---------------------------------------------------------------------------

def _parse_json(text: str) -> dict[str, Any] | list[Any]:
    """Parse JSON from AI response, handling markdown code fences and truncation."""
    text = text.strip()

    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    match = re.search(r"```(?:json)?\s*\n(.*?)```", text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group(1).strip())
        except json.JSONDecodeError:
            text = match.group(1).strip()

    # Decide object vs array by whichever delimiter appears first, so a
    # truncated *array* of objects isn't mistaken for a single object (which
    # previously caused the whole batch of extracted jobs to be discarded).
    brace = text.find("{")
    bracket = text.find("[")

    if bracket >= 0 and (brace < 0 or bracket < brace):
        end = text.rfind("]") + 1
        if end > bracket:
            try:
                return json.loads(text[bracket:end])
            except json.JSONDecodeError:
                pass
        # Truncated array — salvage every complete element, drop the partial tail.
        salvaged = _salvage_json_array(text[bracket:])
        if salvaged:
            return salvaged
        raise ValueError(f"No parseable JSON array in response: {text[:200]}...")

    if brace < 0:
        raise ValueError(f"No valid JSON found in response: {text[:200]}...")

    end = text.rfind("}") + 1
    if end > brace:
        try:
            return json.loads(text[brace:end])
        except json.JSONDecodeError:
            pass

    fragment = _repair_truncated_json(text[brace:])
    return json.loads(fragment)


def _salvage_json_array(text: str) -> list[Any]:
    """Extract every complete top-level value from a (possibly truncated) JSON array.

    Reads one element at a time with ``raw_decode`` and stops at the first
    incomplete element, so a response truncated mid-object still yields all the
    items that were fully received instead of none.
    """
    start = text.find("[")
    if start < 0:
        return []
    body = text[start + 1:]
    decoder = json.JSONDecoder()
    items: list[Any] = []
    idx, n = 0, len(body)
    while idx < n:
        while idx < n and body[idx] in " \t\r\n,":
            idx += 1
        if idx >= n or body[idx] == "]":
            break
        try:
            obj, end = decoder.raw_decode(body, idx)
        except json.JSONDecodeError:
            break
        items.append(obj)
        idx = end
    return items


def _repair_truncated_json(text: str) -> str:
    """Attempt to repair truncated JSON by closing open braces/brackets.

    Counts structural delimiters only outside quoted strings so that braces
    inside JSON string values don't skew the count.
    """
    open_braces = 0
    open_brackets = 0
    in_string = False
    escape_next = False

    for ch in text:
        if escape_next:
            escape_next = False
            continue
        if ch == '\\' and in_string:
            escape_next = True
            continue
        if ch == '"':
            in_string = not in_string
            continue
        if in_string:
            continue
        if ch == '{':
            open_braces += 1
        elif ch == '}':
            open_braces -= 1
        elif ch == '[':
            open_brackets += 1
        elif ch == ']':
            open_brackets -= 1

    text = re.sub(r',\s*$', '', text.rstrip())
    text = re.sub(r':\s*$', ': null', text.rstrip())
    text = re.sub(r',\s*"[^"]*$', '', text.rstrip())

    if open_brackets > 0:
        text += "]" * open_brackets
    if open_braces > 0:
        text += "}" * open_braces
    return text

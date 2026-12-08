# Contributing to Spotlight

Thank you for your interest in contributing to Spotlight — an AI-powered job search platform in Python.

## Development Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/depalmar/Spotlight.git
   cd Spotlight
   ```

2. **Python 3.10+** is required.

3. **Install dependencies**
   ```bash
   pip install -r requirements.txt
   pip install -r requirements-dev.txt
   ```
   Dev dependencies include: pytest, pytest-cov, pytest-asyncio, ruff.

4. **Copy example configs**
   ```bash
   cp candidate_profile.example.json candidate_profile.json
   cp search_config.example.json search_config.json
   ```

5. **Set up environment**
   ```bash
   cp .env.example .env
   # Edit .env with your API keys (ANTHROPIC_API_KEY, GOOGLE_API_KEY, BRAVE_API_KEY, etc.)
   ```

## Code Style

- **Ruff** for linting (line-length 120) and formatting (Black-compatible)
- **Type hints** on all public functions
- **Google-style docstrings** for modules and public APIs

```bash
ruff check .
ruff format .
```

## Testing

- **pytest** for all tests
- Run tests: `pytest tests/ -v`
- With coverage: `pytest --cov=modules --cov=db tests/`

## Adding a New AI Provider

1. Create a class implementing the `AIProvider` protocol in `modules/ai_client.py`
2. Implement the required interface (e.g. `call(prompt, system, max_tokens) -> str`)
3. Register it with `register_provider(MyProvider())`
4. Add configuration support in `config.py` and `.env.example` (and model choices in `config.MODEL_OPTIONS` if it has a model menu)

## Adding a New ATS Adapter

1. Subclass `ATSAdapter` in `modules/ats_adapters.py` and implement `fetch_jobs(api_url, company) -> list[dict]`
2. Register it with `register_adapter(MyAdapter())`
3. Register the source in `search_config.json` under `direct_career_apis`:
   ```json
   { "company": "Company Name", "url": "https://...", "type": "ats_name" }
   ```

## Pull Request Process

1. **Fork** the repo, create a **branch** for your changes
2. Make your changes
3. **Run linter and tests** before submitting:
   ```bash
   ruff check . && ruff format .
   pytest tests/ -v
   cd frontend && npm test && npm run lint   # if you touched the React UI
   ```
4. Write a **descriptive PR description** (what changed, why, how to test)
5. **One feature per PR** — keep changes focused

## Issue Reporting

When opening an issue, please include:

- **Clear title** — describe the problem or feature
- **Steps to reproduce** (for bugs) or **use case** (for features)
- **Environment** — OS, Python version
- **Expected vs actual behavior**

## Code of Conduct

Be respectful and constructive. We follow the [Contributor Covenant](https://www.contributor-covenant.org/) — harassment and discrimination are not tolerated.

## License

Spotlight is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). It is source-available, not an OSI open-source license. By contributing you agree your contributions are provided under the same terms.

"""Deterministic ATS (applicant tracking system) check. No AI calls.

``ats_report(resume, job)`` compares a résumé dict (master_resume.json shape)
with a job record and applies the formatting/section checklist from the
vendored ``resume-ats-optimizer`` skill (vendor/resume-skills, MIT) both to the
résumé data and to the .docx Spotlight generates from it.

How the score is computed
-------------------------
Three components, each 0-100:

* **keywords** - ``matched / total`` of the keywords extracted from the job
  (``tech_stack`` and short ``requirements`` entries, plus skill-like and
  frequently repeated terms from the description). A keyword counts as matched
  when it, or a known alias (``k8s`` = ``Kubernetes``), appears as whole words
  anywhere in the résumé text.
* **format** - share of format checks that pass (contact details, consistent
  dates, plain characters, no unresolved placeholders, and the generated .docx
  having no tables / text boxes / headers / footers / images / columns and only
  standard fonts and sizes).
* **sections** - share of section checks that pass (summary, experience,
  education, skills present and complete; standard headings in the .docx).

``score = round(0.60 * keywords + 0.25 * format + 0.15 * sections)``

When there is no job, or the job yields no keywords, the keyword component is
left out and ``score = round(0.60 * format + 0.40 * sections)``.

The score describes this checklist only. It is not a prediction of how any
particular employer's system will rank the résumé.
"""

from __future__ import annotations

import contextlib
import html
import json
import logging
import re
import tempfile
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

WEIGHTS_WITH_JOB: dict[str, float] = {"keywords": 0.60, "format": 0.25, "sections": 0.15}
WEIGHTS_NO_JOB: dict[str, float] = {"format": 0.60, "sections": 0.40}

MAX_KEYWORDS = 25
MAX_FREQUENCY_TERMS = 8
MIN_SKILLS_BEFORE_TERMS = 6  # with this many skills, skip frequency terms

# A bracketed fill-in such as [X%] or [N users] left by a suggested rewrite.
PLACEHOLDER_RE = re.compile(r"\[[^\[\]\n]{1,40}\]")

STANDARD_FONTS: frozenset[str] = frozenset(
    {"arial", "calibri", "georgia", "times new roman", "helvetica", "verdana", "cambria", "garamond", "tahoma"}
)
STANDARD_HEADINGS: dict[str, tuple[str, ...]] = {
    "summary": ("summary", "professional summary"),
    "experience": ("professional experience", "work experience", "experience"),
    "education": ("education",),
    "skills": ("skills", "technical skills"),
}

# ---------------------------------------------------------------------------
# Text normalisation
# ---------------------------------------------------------------------------

def _words(text: str) -> frozenset[str]:
    """Whitespace-separated word list -> frozenset."""
    return frozenset(text.split())


_TOKEN_RE = re.compile(r"[A-Za-z][A-Za-z0-9+#]*(?:[./][A-Za-z0-9+#]+)*|\d+(?:\.\d+)?")
_KEEP_SLASH = frozenset({"ci/cd", "tcp/ip", "a/b", "ui/ux", "pl/sql", "i/o"})

# variant token -> canonical token(s)
_TOKEN_ALIASES: dict[str, str] = {
    "js": "javascript",
    "ts": "typescript",
    "k8s": "kubernetes",
    "postgres": "postgresql",
    "golang": "go",
    "nodejs": "node.js",
    "node": "node.js",
    "reactjs": "react",
    "react.js": "react",
    "vuejs": "vue",
    "vue.js": "vue",
    "nextjs": "next.js",
    "py": "python",
    "tf": "terraform",
    "gcp": "google cloud",
    "ml": "machine learning",
    "ai": "artificial intelligence",
    "nlp": "natural language processing",
    "cicd": "ci/cd",
    "ux": "user experience",
    "ui": "user interface",
    "qa": "quality assurance",
    "iac": "infrastructure as code",
    "sre": "site reliability engineering",
    "dfir": "digital forensics incident response",
    "oop": "object oriented programming",
    "mssql": "sql server",
    "dotnet": ".net",
    "csharp": "c#",
    "cpp": "c++",
    "msft": "microsoft",
    "o365": "microsoft 365",
    "m365": "microsoft 365",
}
# normalised phrase -> canonical phrase (applied after token aliases/stemming)
_PHRASE_ALIASES: tuple[tuple[str, str], ...] = (
    ("amazon web service", "aws"),
    ("google cloud platform", "google cloud"),
    ("ci cd", "ci/cd"),
    ("continuou integration", "ci/cd"),
    ("continuou delivery", "ci/cd"),
    ("continuou deployment", "ci/cd"),
    ("object oriented design", "object oriented programming"),
    ("incident response and digital forensic", "digital forensic incident response"),
    ("microsoft azure", "azure"),
    ("large language model", "llm"),
)

_STOPWORDS: frozenset[str] = _words(
    """a an the and or but if then than that this these those to of in on at by for from with without within
    into onto over under about across after before between through during per via as is are was were be been
    being am do does did doing have has had having will would can could should may might must shall not no nor
    so such it its it's they them their theirs we us our ours you your yours he she his her i me my who whom
    whose which what when where why how all any both each few more most other some own same too very just also
    etc e.g i.e eg ie including include includes included well up out off again further once here there new
    use using used across while able ability plus within"""
)
# Words that are common in every job posting and say nothing about the role.
_GENERIC: frozenset[str] = _words(
    """experience experienced year years work working works worked team teams role roles job jobs position
    positions company companies candidate candidates opportunity opportunities responsibility responsibilities
    requirement requirements qualification qualifications preferred required require requires minimum
    strong excellent good great best high highly proven demonstrated solid deep hands hand skill skills
    knowledge understanding familiarity familiar proficiency proficient expertise expert background
    degree bachelor bachelors master masters equivalent related relevant field
    benefit benefits salary compensation pay paid equity bonus insurance medical dental vision pto vacation
    remote hybrid onsite office location based employer employment employee employees equal applicant applicants
    apply application applications join looking seeking seek hire hiring help helps helping make makes making
    need needs needed want wants like love believe build builds building built develop develops developing
    ensure ensures ensuring provide provides providing support supports supporting drive drives driving
    lead leads leading manage manages managing own owns owning partner partners partnering deliver delivers
    delivering create creates creating define defines defining improve improves improving maintain maintains
    time full part level senior junior staff principal mid lead day days week weeks month months
    people person individual individuals member members customer customers client clients user users
    business product products service services solution solutions system systems tool tools technology
    technologies environment environments process processes project projects problem problems
    ability abilities communication communicate written verbal collaborate collaboration collaborative
    fast paced dynamic passionate passion mission vision value values culture growth grow growing
    world class cutting edge state art impact impactful success successful industry
    one two three four five six seven eight nine ten first second third
    us usa united states america american type types way ways thing things range ranges across multiple
    various variety key core main primary etc may including must nice have what who why how you our about
    get got take takes come comes go goes know knows see sees think thinks every many much often
    race color religion sex gender national origin age disability veteran status sexual orientation identity
    """
)
_ACRONYM_STOP: frozenset[str] = _words(
    """US USA UK EU EEO EOE LLC INC PTO HR CEO CTO CFO COO CIO CISO VP SVP EVP DEI NYC SF HQ AM PM TBD ASAP
    JD FAQ II III IV WE YOU ARE THE AND OR OUR FOR NOT ALL ANY ABOUT ROLE WHAT WHO WHY HOW TEAM JOB NOTE MUST
    NICE HAVE PLUS BONUS PST EST CST MST UTC GMT USD EUR GBP CAD BS BA MS MBA PHD K"""
)

# Small lexicon of unambiguous skill terms that count at a single mention.
_KNOWN_SKILLS: frozenset[str] = _words(
    """python java javascript typescript go rust ruby php scala kotlin swift sql nosql bash powershell perl
    c c++ c# .net html css react angular vue svelte next.js node.js django flask fastapi spring rails laravel
    express graphql rest grpc kafka rabbitmq redis memcached postgresql mysql sqlite mongodb dynamodb cassandra
    elasticsearch snowflake bigquery redshift databricks spark hadoop airflow dbt tableau looker powerbi excel
    aws azure gcp docker kubernetes terraform ansible puppet chef helm jenkins gitlab github git linux unix
    windows macos ios android pytorch tensorflow keras pandas numpy scikit-learn llm nlp
    splunk sentinel crowdstrike defender velociraptor wireshark nessus qualys burp metasploit siem soar edr xdr
    dfir forensics malware phishing ransomware nist iso soc pci hipaa gdpr fedramp cissp oscp gcfa gcih
    agile scrum kanban jira confluence salesforce hubspot sap oracle workday servicenow figma sketch
    okta oauth saml sso iam pki tls vpn dns tcp/ip ci/cd devops devsecops sre mlops microservices serverless
    prometheus grafana datadog opentelemetry pagerduty selenium cypress playwright pytest jest junit"""
)

# Skill names that are also ordinary English words: only counted when the
# posting writes them with a capital letter in the middle of a sentence.
_AMBIGUOUS_SKILLS: frozenset[str] = _words(
    "go c r rest express chef puppet swift rails spark helm oracle excel sketch sentinel defender burp soc iso"
)

_MONTHS: dict[str, int] = {
    m: i
    for i, names in enumerate(
        (
            ("jan", "january"), ("feb", "february"), ("mar", "march"), ("apr", "april"), ("may",),
            ("jun", "june"), ("jul", "july"), ("aug", "august"), ("sep", "sept", "september"),
            ("oct", "october"), ("nov", "november"), ("dec", "december"),
        ),
        start=1,
    )
    for m in names
}


def _stem(token: str) -> str:
    """Very light plural stemmer, applied identically to résumé and job text."""
    if len(token) > 3 and token.endswith("s") and not token.endswith("ss") and token.isalpha():
        return token[:-1]
    return token


def _raw_tokens(text: str) -> list[str]:
    """Split text into word tokens, keeping tech punctuation (C++, C#, Node.js, CI/CD)."""
    out: list[str] = []
    for tok in _TOKEN_RE.findall(text.replace("’", "'").replace(".NET", " dotnet ").replace(".Net", " dotnet ")):
        if "/" in tok and tok.lower() not in _KEEP_SLASH:
            out.extend(t for t in tok.split("/") if t)
        else:
            out.append(tok)
    return out


def normalize_text(text: str) -> str:
    """Lower-case, alias-expand and lightly stem ``text`` into a space-padded token string."""
    tokens: list[str] = []
    for tok in _raw_tokens(str(text or "")):
        low = tok.lower().rstrip(".")
        low = _TOKEN_ALIASES.get(low, low)
        for part in low.split():
            tokens.append(_stem(_TOKEN_ALIASES.get(part, part)))
    norm = " " + " ".join(tokens) + " "
    for variant, canonical in _PHRASE_ALIASES:
        norm = norm.replace(f" {variant} ", f" {canonical} ")
    return norm


def normalize_term(term: str) -> str:
    """Canonical form of a single keyword (see :func:`normalize_text`)."""
    return normalize_text(term).strip()


def text_contains(haystack_norm: str, term: str) -> bool:
    """True if ``term`` appears as whole words in an already-normalised haystack."""
    needle = normalize_term(term)
    return bool(needle) and f" {needle} " in haystack_norm


# ---------------------------------------------------------------------------
# Résumé flattening
# ---------------------------------------------------------------------------

def _as_list(value: Any) -> list[Any]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def flatten_skills(skills: Any) -> list[str]:
    """All skill strings from a résumé ``skills`` value (dict of lists, or list)."""
    out: list[str] = []
    if isinstance(skills, dict):
        for items in skills.values():
            out.extend(str(s) for s in _as_list(items) if s)
    else:
        out.extend(str(s) for s in _as_list(skills) if s)
    return out


def _experience(resume: dict[str, Any]) -> list[dict[str, Any]]:
    return [e for e in _as_list(resume.get("experience")) if isinstance(e, dict)]


def resume_text(resume: dict[str, Any]) -> str:
    """All searchable résumé text (summary, experience, skills, certifications, education)."""
    parts: list[str] = [str(resume.get("summary") or "")]
    for exp in _experience(resume):
        parts.append(str(exp.get("title") or ""))
        parts.extend(str(b) for b in _as_list(exp.get("bullets")))
    parts.extend(flatten_skills(resume.get("skills")))
    parts.extend(str(c) for c in _as_list(resume.get("certifications")))
    education = resume.get("education")
    for edu in [education] if isinstance(education, dict) else _as_list(education):
        if isinstance(edu, dict):
            parts.append(str(edu.get("degree") or ""))
    for award in _as_list(resume.get("awards")):
        if isinstance(award, dict):
            parts.append(str(award.get("name") or ""))
    return " . ".join(p for p in parts if p)


# ---------------------------------------------------------------------------
# Keyword extraction
# ---------------------------------------------------------------------------

_TAG_RE = re.compile(r"<[^>]{0,2000}>")


# Lines that are about the employer's hiring process, pay or legal notices rather
# than the role. Their words must not be offered as résumé keywords.
_BOILERPLATE_RE = re.compile(
    r"equal opportunity|fair chance|ordinance|accommodat|visa|sponsor|background check|"
    r"e-?verify|annual (?:base )?salary|salary range|compensation|\bOTE\b|on-target earnings|"
    r"benefits|equity|401\(?k|parental leave|paid time off|\bPTO\b|recruit(?:er|ing|ment)|"
    r"apply (?:now|today|here)|how we'?re different|come work with us|privacy (?:policy|notice)|"
    r"protected (?:class|veteran|characteristic)|regardless of|without regard to|"
    r"deadline to apply|in[- ]office|office (?:location|policy)|location-based|relocat",
    re.IGNORECASE,
)
# anthropic.com, jobs.example.io, someone@example.com, https://...
_DOMAIN_RE = re.compile(r"^(?:https?://)?(?:[\w-]+\.)+(?:com|org|net|io|ai|co|dev|edu|gov|jobs|app|us|uk)(?:/.*)?$", re.IGNORECASE)


def _strip_html(text: str) -> str:
    """Plain text from scraped HTML: entities decoded (twice, for double-escaped
    markup like ``&amp;nbsp;`` / ``&lt;p&gt;``), tags removed, block ends kept as line breaks."""
    text = html.unescape(html.unescape(text)).replace("\xa0", " ")
    text = re.sub(r"(?i)</(?:p|li|div|h[1-6]|ul|ol|tr)>|<br\s*/?>", "\n", text)
    return _TAG_RE.sub(" ", text)


def _role_text(text: str) -> str:
    """Drop boilerplate lines (legal notices, pay, benefits, how to apply)."""
    return "\n".join(line for line in text.splitlines() if not _BOILERPLATE_RE.search(line))


def _analysis_skills(job: dict[str, Any]) -> list[str]:
    """Short skill names from the stored AI role-fit analysis (matched and missing)."""
    breakdown = job.get("score_breakdown")
    if isinstance(breakdown, str):
        try:
            breakdown = json.loads(breakdown)
        except ValueError:
            return []
    role_fit = breakdown.get("role_fit") if isinstance(breakdown, dict) else None
    if not isinstance(role_fit, dict) or role_fit.get("ai_scored") is False:
        return []
    out: list[str] = []
    for key in ("matching_skills", "missing_skills"):
        for item in _as_list(role_fit.get(key)):
            if isinstance(item, str):
                name = re.sub(r"\s*\([^)]*\)", "", item).strip()  # drop "(not explicitly in profile)"
                if name and len(name.split()) <= 3:
                    out.append(name)
    return out


def _is_tech_shaped(tok: str) -> bool:
    """Acronyms and tokens with internal punctuation, digits or camel case."""
    if tok.isdigit() or len(tok) < 2 or _DOMAIN_RE.match(tok):
        return False
    if tok.isupper() and tok.isalpha():
        return 2 <= len(tok) <= 6 and tok not in _ACRONYM_STOP
    if any(ch in tok for ch in "+#./") or any(ch.isdigit() for ch in tok):
        return any(ch.isalpha() for ch in tok)
    return any(ch.isupper() for ch in tok[1:])  # camelCase / PostgreSQL / DevOps


def extract_keywords(job: dict[str, Any] | None, limit: int = MAX_KEYWORDS) -> list[dict[str, str]]:
    """Extract ATS keywords from a job record.

    Returns ``[{"term": display text, "norm": canonical form, "kind": "skill"|"term"}]``.
    ``skill`` = from ``tech_stack``/short ``requirements`` or a skill-shaped token;
    ``term`` = a word or two-word phrase the description repeats.
    """
    if not job:
        return []
    found: dict[str, dict[str, str]] = {}
    order: list[str] = []

    def add(term: str, kind: str) -> None:
        term = " ".join(str(term).split()).strip(" .,;:()[]{}\"'")
        norm = normalize_term(term)
        if not norm or len(term) > 60 or norm in found:
            return
        if kind == "term" and all(w in _STOPWORDS or w in _GENERIC for w in norm.split()):
            return
        found[norm] = {"term": term, "norm": norm, "kind": kind}
        order.append(norm)

    free_text: list[str] = []
    for item in _as_list(job.get("tech_stack")):
        if isinstance(item, str) and item.strip():
            if len(item.split()) <= 5:
                add(item, "skill")
            else:
                free_text.append(item)
    for item in _as_list(job.get("requirements")):
        if isinstance(item, str) and item.strip():
            if len(item.split()) <= 3:
                add(item, "skill")
            else:
                free_text.append(item)

    # Skills the AI role-fit analysis already pulled out of this posting are the
    # cleanest keywords available; whether the résumé has them is still checked
    # against the résumé text, not taken from the analysis.
    for item in _analysis_skills(job):
        add(item, "skill")

    description = job.get("description_raw") or job.get("description") or ""
    text = _role_text(_strip_html(str(description))) + "\n" + "\n".join(free_text)

    # Words from the employer's name / location / title are not skills.
    exclude = {
        w.lower()
        for field in ("company", "location", "title")
        for w in _raw_tokens(str(job.get(field) or ""))
    }

    skill_counts: Counter[str] = Counter()
    display: dict[str, str] = {}
    skill_display: dict[str, str] = {}
    word_counts: Counter[str] = Counter()
    bigram_counts: Counter[tuple[str, str]] = Counter()

    for sentence in re.split(r"(?<=[.!?:;])\s+|\n+", text):
        toks = _raw_tokens(sentence)
        prev: str | None = None
        for i, tok in enumerate(toks):
            low = tok.lower().rstrip(".")
            if tok.isdigit() or low in _STOPWORDS:
                prev = None
                continue
            is_skill = low in _KNOWN_SKILLS or _TOKEN_ALIASES.get(low, "") in _KNOWN_SKILLS
            if low in _AMBIGUOUS_SKILLS and not (tok[0].isupper() and i > 0):
                is_skill = False  # "go"/"rest"/"c" only count as capitalised, mid-sentence words
            if not is_skill and low not in exclude and low not in _GENERIC and _is_tech_shaped(tok):
                is_skill = True
            if is_skill:
                skill_counts[low] += 1
                skill_display.setdefault(low, tok)
            generic = low in _GENERIC or len(low) < 3
            if not generic and low not in exclude:
                word_counts[low] += 1
                display.setdefault(low, tok)
                if prev is not None:
                    bigram_counts[(prev, low)] += 1
                prev = low
            else:
                prev = None

    for low, _n in sorted(skill_counts.items(), key=lambda kv: (-kv[1], kv[0])):
        add(skill_display[low], "skill")

    terms: list[tuple[int, str]] = []
    for (a, b), n in bigram_counts.items():
        if n >= 2:
            terms.append((n * 2, f"{a} {b}"))
    for low, n in word_counts.items():
        if n >= 3 and low not in skill_counts:
            terms.append((n, low))
    added_terms = 0
    phrase_words: set[str] = set()
    # Repeated ordinary words ("understand", "market") are a poor stand-in for
    # skills, so they are only a fallback when few real skills were found.
    if len(order) >= MIN_SKILLS_BEFORE_TERMS:
        terms = [t for t in terms if " " in t[1]]  # keep repeated two-word phrases
    for _score, phrase in sorted(terms, key=lambda t: (-t[0], " " not in t[1], t[1])):
        if added_terms >= MAX_FREQUENCY_TERMS:
            break
        if " " in phrase:
            phrase_words.update(phrase.split())
        elif phrase in phrase_words:
            continue  # already covered by a two-word phrase
        before = len(order)
        add(phrase, "term")
        added_terms += len(order) - before

    return [found[n] for n in order[: max(0, limit)]]


def keyword_coverage(resume: dict[str, Any], job: dict[str, Any] | None) -> dict[str, Any]:
    """Which job keywords the résumé text contains. ``pct`` is an int 0-100."""
    keywords = extract_keywords(job)
    haystack = normalize_text(resume_text(resume))
    matched = [k["term"] for k in keywords if f" {k['norm']} " in haystack]
    missing = [k["term"] for k in keywords if f" {k['norm']} " not in haystack]
    pct = round(100 * len(matched) / len(keywords)) if keywords else 0
    return {"matched": matched, "missing": missing, "pct": pct, "total": len(keywords)}


# ---------------------------------------------------------------------------
# Dates
# ---------------------------------------------------------------------------

_RANGE_SPLIT_RE = re.compile(r"\s*(?:–|—|−|\s-\s|\bto\b|\bthrough\b|\buntil\b)\s*", re.IGNORECASE)
_HYPHEN_SPLIT_RE = re.compile(r"\s*-\s*")
_PRESENT = {"present", "current", "now", "today", "ongoing"}


def _parse_date_piece(piece: str) -> tuple[str, str] | None:
    """Parse one end of a date range. Returns ``(shape, text)``; shape is my / y / present."""
    p = piece.strip().strip(".,")
    if not p:
        return None
    if p.lower() in _PRESENT:
        return ("present", "Present")
    m = re.fullmatch(r"(\d{1,2})[/.](\d{4})", p)
    if m and 1 <= int(m.group(1)) <= 12:
        return ("my", f"{int(m.group(1)):02d}/{m.group(2)}")
    m = re.fullmatch(r"(\d{4})[-/.](\d{1,2})", p)
    if m and 1 <= int(m.group(2)) <= 12:
        return ("my", f"{int(m.group(2)):02d}/{m.group(1)}")
    m = re.fullmatch(r"([A-Za-z]{3,9})\.?,?\s+(\d{4})", p)
    if m and m.group(1).lower() in _MONTHS:
        return ("my", f"{_MONTHS[m.group(1).lower()]:02d}/{m.group(2)}")
    if re.fullmatch(r"(?:19|20)\d{2}", p):
        return ("y", p)
    return None


def _parse_date_range(text: str) -> list[tuple[str, str]] | None:
    # Try unambiguous separators first so an ISO date such as 2021-04 is not
    # mistaken for a range; fall back to a bare hyphen ("2019-2021").
    for splitter in (_RANGE_SPLIT_RE, _HYPHEN_SPLIT_RE):
        pieces = [p for p in splitter.split(str(text or "").strip()) if p]
        if not pieces or len(pieces) > 2:
            continue
        parsed = [_parse_date_piece(p) for p in pieces]
        if all(p is not None for p in parsed):
            return [p for p in parsed if p is not None]
    return None


def format_date_range(text: str) -> str:
    """Render a date range as ``MM/YYYY - MM/YYYY`` (or years / ``Present``).

    Only the notation changes; the dates themselves are never altered. Anything
    that cannot be parsed with certainty is returned exactly as given.
    """
    parsed = _parse_date_range(text)
    if parsed is None:
        return str(text or "")
    return " - ".join(p[1] for p in parsed)


def date_shapes(resume: dict[str, Any]) -> tuple[set[str], list[str]]:
    """Date notations used by the experience entries, and entries that could not be parsed."""
    shapes: set[str] = set()
    unparsed: list[str] = []
    for exp in _experience(resume):
        raw = str(exp.get("dates") or "").strip()
        if not raw:
            continue
        parsed = _parse_date_range(raw)
        if parsed is None:
            unparsed.append(raw)
            continue
        shapes.update(shape for shape, _ in parsed if shape != "present")
    return shapes, unparsed


# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------

def _check(check_id: str, label: str, passed: bool, detail: str) -> dict[str, Any]:
    return {"id": check_id, "label": label, "passed": bool(passed), "detail": detail}


_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
_PHONE_RE = re.compile(r"\+?\d[\d\s().-]{7,}\d")
_STREET_RE = re.compile(
    r"\b\d{1,6}\s+\w+(?:\s+\w+)?\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court)\b"
    r"|\b\d{5}(?:-\d{4})?\b",
    re.IGNORECASE,
)


def find_placeholders(resume: dict[str, Any]) -> list[dict[str, Any]]:
    """Bullets that still contain a bracketed fill-in such as ``[X%]``."""
    out: list[dict[str, Any]] = []
    for ei, exp in enumerate(_experience(resume)):
        for bi, bullet in enumerate(_as_list(exp.get("bullets"))):
            marks = PLACEHOLDER_RE.findall(str(bullet))
            if marks:
                out.append(
                    {"experience_index": ei, "bullet_index": bi, "text": str(bullet), "placeholders": marks}
                )
    return out


def _odd_characters(text: str) -> list[str]:
    odd: list[str] = []
    for ch in text:
        if (ch in "\t\x0b\x0c" or unicodedata.category(ch) in {"So", "Sk", "Co", "Cf", "Cc"}) and ch not in odd:
            odd.append(ch)
    return odd


def resume_format_checks(resume: dict[str, Any]) -> list[dict[str, Any]]:
    """Checklist items that can be judged from the résumé data alone."""
    contact = resume.get("contact") if isinstance(resume.get("contact"), dict) else {}
    checks: list[dict[str, Any]] = []

    name = str(contact.get("name") or "").strip()
    checks.append(_check(
        "contact_name", "Name at the top of the page", bool(name),
        "Your name is the first line of the document body." if name else "Add your name to the résumé contact details.",
    ))

    email = str(contact.get("email") or "").strip()
    checks.append(_check(
        "contact_email", "Plain e-mail address", bool(_EMAIL_RE.match(email)),
        "E-mail address is present and uses plain characters." if _EMAIL_RE.match(email)
        else ("Add an e-mail address." if not email else "The e-mail address has unusual characters or is incomplete."),
    ))

    phones = _PHONE_RE.findall(" ".join(str(contact.get(k) or "") for k in ("phone", "mobile", "tel")))
    checks.append(_check(
        "contact_phone", "No more than one phone number", len(phones) <= 1,
        "One phone number listed." if len(phones) == 1
        else ("No phone number listed; add one if you want recruiters to call." if not phones
              else "List a single phone number."),
    ))

    location = str(contact.get("location") or "").strip()
    street = bool(_STREET_RE.search(location))
    checks.append(_check(
        "contact_location", "City and state only (no street address)", not street,
        "A full mailing address is not needed; city and state is enough." if street
        else ("Location is city/region only." if location else "No location listed, which is fine for remote roles."),
    ))

    shapes, unparsed = date_shapes(resume)
    consistent = len(shapes) <= 1 and not unparsed
    if consistent:
        date_detail = "Experience dates use one notation; the .docx writes them as MM/YYYY."
    elif unparsed:
        date_detail = "Could not read these dates, so they are exported exactly as typed: " + "; ".join(unparsed[:3])
    else:
        date_detail = "Some roles give month and year and others only a year. Use the same notation for every role."
    checks.append(_check("date_format", "Consistent date format", consistent, date_detail))

    odd: list[str] = []
    for exp in _experience(resume):
        for bullet in _as_list(exp.get("bullets")):
            for ch in _odd_characters(str(bullet)):
                if ch not in odd:
                    odd.append(ch)
    for ch in _odd_characters(str(resume.get("summary") or "")):
        if ch not in odd:
            odd.append(ch)
    checks.append(_check(
        "plain_characters", "No symbols, emoji or tab characters in the text", not odd,
        "Summary and bullets use plain text." if not odd
        else "Remove these characters, which some parsers misread: " + " ".join(repr(c) for c in odd[:8]),
    ))

    pending = find_placeholders(resume)
    checks.append(_check(
        "no_placeholders", "No unfilled [placeholders]", not pending,
        "No bracketed placeholders left in the bullets." if not pending
        else f"{len(pending)} bullet(s) still contain a placeholder such as {pending[0]['placeholders'][0]}. "
             "Replace each with a real number before exporting.",
    ))

    filename = resume_filename(resume)
    named = filename != "Resume.docx"
    checks.append(_check(
        "file_name", "File name is First_Last_Resume.docx", named,
        f"Exports as {filename}." if named else "Add your name so the export can be named First_Last_Resume.docx.",
    ))
    return checks


def resume_filename(resume: dict[str, Any]) -> str:
    """``First_Last_Resume.docx`` built from the contact name (ASCII, no path characters)."""
    contact = resume.get("contact") if isinstance(resume.get("contact"), dict) else {}
    name = unicodedata.normalize("NFKD", str(contact.get("name") or ""))
    name = name.encode("ascii", "ignore").decode("ascii")
    parts = [p for p in re.split(r"[^A-Za-z0-9]+", name) if p][:4]
    return "_".join([*parts, "Resume"]) + ".docx"


def inspect_docx(path: str | Path) -> dict[str, Any]:
    """Inspect a .docx for the things the ATS checklist says to avoid.

    Returns ``{"checks": [...], "headings": [str]}``. ``headings`` are the
    all-caps bold one-run paragraphs Spotlight writes as section headings.
    """
    from docx import Document
    from docx.oxml.ns import qn

    doc = Document(str(path))
    body = doc.element.body
    xml = body.xml

    tables = len(doc.tables)
    text_boxes = xml.count("<w:txbxContent") + xml.count("<v:textbox")
    images = max(len(doc.inline_shapes), xml.count("<w:drawing") + xml.count("<pic:pic"))

    hf_text: list[str] = []
    columns = 1
    for section in doc.sections:
        sect_pr = section._sectPr
        for tag in ("w:headerReference", "w:footerReference"):
            if sect_pr.find(qn(tag)) is not None:
                part = section.header if "header" in tag else section.footer
                hf_text.extend(p.text.strip() for p in part.paragraphs if p.text.strip())
        cols = sect_pr.find(qn("w:cols"))
        if cols is not None and cols.get(qn("w:num")):
            with contextlib.suppress(ValueError):
                columns = max(columns, int(cols.get(qn("w:num"))))

    normal = doc.styles["Normal"].font
    fonts: set[str] = set()
    sizes: set[float] = set()
    if normal.name:
        fonts.add(normal.name)
    if normal.size:
        sizes.add(normal.size.pt)
    headings: list[str] = []
    for para in doc.paragraphs:
        for run in para.runs:
            if run.font.name:
                fonts.add(run.font.name)
            if run.font.size:
                sizes.add(run.font.size.pt)
        text = para.text.strip()
        if text and text == text.upper() and any(c.isalpha() for c in text) and len(para.runs) == 1 and para.runs[0].bold:
            headings.append(text)

    odd_fonts = sorted(f for f in fonts if f.lower() not in STANDARD_FONTS)
    size_ok = bool(sizes) and min(sizes) >= 10 and max(sizes) <= 16

    checks = [
        _check("docx_no_tables", "No tables", tables == 0,
               "The .docx uses plain paragraphs, no tables." if tables == 0 else f"{tables} table(s) found."),
        _check("docx_no_text_boxes", "No text boxes", text_boxes == 0,
               "No text boxes." if text_boxes == 0 else f"{text_boxes} text box(es) found."),
        _check("docx_no_header_footer", "Nothing in the page header or footer", not hf_text,
               "Contact details are in the document body, not a header or footer." if not hf_text
               else "Text found in the header/footer: " + "; ".join(hf_text[:2])),
        _check("docx_no_images", "No images or graphics", images == 0,
               "No images, charts or graphics." if images == 0 else f"{images} image(s)/graphic(s) found."),
        _check("docx_single_column", "Single-column layout", columns <= 1,
               "Single column." if columns <= 1 else f"{columns}-column layout found."),
        _check("docx_fonts", "Standard font", not odd_fonts,
               "Font: " + ", ".join(sorted(fonts)) + "." if not odd_fonts
               else "Non-standard font(s): " + ", ".join(odd_fonts)),
        _check("docx_font_sizes", "Readable font sizes (10-16 pt)", size_ok,
               f"Sizes used: {', '.join(f'{s:g}' for s in sorted(sizes))} pt." if sizes else "No font sizes found."),
    ]
    return {"checks": checks, "headings": headings}


def section_checks(resume: dict[str, Any], docx_headings: list[str] | None = None) -> list[dict[str, Any]]:
    """Are the sections an ATS expects present, complete and conventionally named?"""
    checks: list[dict[str, Any]] = []

    summary = str(resume.get("summary") or "").strip()
    checks.append(_check(
        "section_summary", "Summary", bool(summary),
        "Professional summary present." if summary else "Add a 2-4 sentence professional summary.",
    ))

    experience = _experience(resume)
    incomplete = [
        str(e.get("title") or e.get("company") or f"entry {i + 1}")
        for i, e in enumerate(experience)
        if not (str(e.get("title") or "").strip() and str(e.get("company") or "").strip()
                and str(e.get("dates") or "").strip() and _as_list(e.get("bullets")))
    ]
    checks.append(_check(
        "section_experience", "Professional Experience", bool(experience) and not incomplete,
        f"{len(experience)} role(s), each with title, company, dates and bullets." if experience and not incomplete
        else ("Add at least one role." if not experience
              else "Missing title, company, dates or bullets in: " + "; ".join(incomplete[:3])),
    ))

    education = resume.get("education")
    edu_list = [education] if isinstance(education, dict) else _as_list(education)
    has_edu = any(isinstance(e, dict) and str(e.get("degree") or e.get("school") or "").strip() for e in edu_list)
    checks.append(_check(
        "section_education", "Education", has_edu,
        "Education section present." if has_edu
        else "No education entries. Add a degree, or relevant certifications/training if you have no degree.",
    ))

    skills = flatten_skills(resume.get("skills"))
    checks.append(_check(
        "section_skills", "Skills", bool(skills),
        f"{len(skills)} skills listed as plain text." if skills else "Add a Skills section listing tools and technologies by name.",
    ))

    if docx_headings is not None:
        allowed = {h for names in STANDARD_HEADINGS.values() for h in names} | {"certifications", "awards", "projects"}
        odd = [h for h in docx_headings if h.lower() not in allowed]
        checks.append(_check(
            "section_headings", "Standard section headings", bool(docx_headings) and not odd,
            "Headings: " + ", ".join(h.title() for h in docx_headings) + "." if docx_headings and not odd
            else ("No section headings found in the .docx." if not docx_headings
                  else "Unconventional heading(s): " + ", ".join(odd)),
        ))
    return checks


def _generated_docx_inspection(resume: dict[str, Any]) -> dict[str, Any] | None:
    """Render ``resume`` with Spotlight's own generator into a temp file and inspect it."""
    try:
        from modules.tailor import generate_resume_docx

        with tempfile.TemporaryDirectory(prefix="spotlight-ats-") as tmp:
            path = Path(tmp) / "resume.docx"
            generate_resume_docx(resume, str(path))
            return inspect_docx(path)
    except Exception as e:  # never let a rendering problem break the report
        logger.warning("ATS docx inspection failed: %s", e)
        return None


def _pct(checks: list[dict[str, Any]]) -> float:
    return 100.0 * sum(1 for c in checks if c["passed"]) / len(checks) if checks else 100.0


def ats_report(
    resume: dict[str, Any],
    job: dict[str, Any] | None = None,
    docx_path: str | Path | None = None,
) -> dict[str, Any]:
    """Build the ATS report for ``resume`` against ``job`` (or format/sections only).

    Args:
        resume: Résumé dict in master_resume.json shape.
        job: Job record, or ``None`` for a résumé-only report.
        docx_path: An existing .docx to inspect. By default the résumé is
            rendered with Spotlight's generator and that output is inspected.

    Returns:
        ``{"score", "keyword_coverage", "format_checks", "section_checks",
        "suggestions", "score_breakdown"}`` - see the module docstring for the
        score formula.
    """
    resume = resume if isinstance(resume, dict) else {}
    coverage = keyword_coverage(resume, job)

    inspection: dict[str, Any] | None
    if docx_path is not None:
        try:
            inspection = inspect_docx(docx_path)
        except Exception as e:
            logger.warning("Could not inspect %s: %s", docx_path, e)
            inspection = None
    else:
        inspection = _generated_docx_inspection(resume)

    format_checks = resume_format_checks(resume)
    if inspection:
        format_checks.extend(inspection["checks"])
    sections = section_checks(resume, inspection["headings"] if inspection else None)

    format_pct = _pct(format_checks)
    section_pct = _pct(sections)
    has_keywords = coverage["total"] > 0
    if has_keywords:
        weights = WEIGHTS_WITH_JOB
        score = (
            weights["keywords"] * coverage["pct"] + weights["format"] * format_pct + weights["sections"] * section_pct
        )
    else:
        weights = WEIGHTS_NO_JOB
        score = weights["format"] * format_pct + weights["sections"] * section_pct

    suggestions: list[str] = []
    if coverage["missing"]:
        top = ", ".join(coverage["missing"][:6])
        suggestions.append(
            f"The posting uses these terms and your résumé does not: {top}. "
            "Add one only if it is true for you, using the posting's exact wording."
        )
    for check in [*format_checks, *sections]:
        if not check["passed"]:
            suggestions.append(f"{check['label']}: {check['detail']}")
    if job is not None and not has_keywords:
        suggestions.append("This job has no description or requirements yet, so keywords could not be compared.")

    return {
        "score": max(0, min(100, round(score))),
        "keyword_coverage": {
            "matched": coverage["matched"],
            "missing": coverage["missing"],
            "pct": coverage["pct"],
        },
        "format_checks": format_checks,
        "section_checks": sections,
        "suggestions": suggestions,
        "score_breakdown": {
            "keywords": coverage["pct"] if has_keywords else None,
            "format": round(format_pct),
            "sections": round(section_pct),
            "weights": dict(weights),
        },
    }

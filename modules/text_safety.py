"""Neutralise untrusted text (job fields, scraped pages, model output).

Job titles, company names and descriptions come from pages and feeds that an
employer or anyone else can write, and model output can repeat whatever those
pages told the model to say. These helpers make such text safe for the place
it is used:

* ``escape_markdown`` for text that is shown through a Markdown renderer
  (Streamlit's ``st.markdown``/``st.info``/labels, the React notes view): every
  Markdown control character is backslash-escaped, so ``![](https://host/p.gif)``
  is shown as text instead of loading a remote image.
* ``one_line`` for short fields (title, company, location) in headings,
  captions and labels: a single line, length-capped, then escaped.
* ``safe_model_markdown`` for model replies that should keep their Markdown
  formatting (bold, lists, headings): images are removed, links are reduced
  to their label, and bare URLs are shown as code so nothing is fetched and
  nothing is clickable.
* ``prompt_field`` for job fields placed in a prompt: a single line without
  Markdown link brackets, length-capped.

No framework imports, so every UI and module can use them.
"""

import re

# ASCII punctuation that CommonMark, GFM or Streamlit's extensions give a
# meaning (emphasis, links, images, code, HTML, tables, headings, lists,
# Streamlit's :color[...] / :material/...: directives and $ for LaTeX).
# CommonMark lets any ASCII punctuation be backslash-escaped, so escaping
# a little too much is harmless.
_MD_SPECIAL = re.compile(r"([\\`*_{}\[\]()#+\-.!|<>~$:&=\"'])")
# C0/C1 control characters except tab and newline, plus zero-width and bidi
# controls that can hide or reorder text.
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f​-‏‪-‮⁠-⁤⁦-⁩﻿]")


def strip_controls(text: str) -> str:
    """Remove control and invisible formatting characters (keeps tab and newline)."""
    return _CONTROL.sub("", text.replace("\r\n", "\n").replace("\r", "\n"))


def escape_markdown(value: object) -> str:
    """Text that a Markdown renderer shows literally (line breaks are kept)."""
    if value is None:
        return ""
    return _MD_SPECIAL.sub(r"\\\1", strip_controls(str(value)))


def one_line(value: object, max_len: int = 200) -> str:
    """Collapse to one line, cap the length, and Markdown-escape (for titles, captions, labels)."""
    if value is None:
        return ""
    text = " ".join(strip_controls(str(value)).split())
    if len(text) > max_len:
        text = text[: max(max_len - 3, 1)].rstrip() + "..."
    return escape_markdown(text)


_INLINE_SPECIAL = re.compile(r"([\\`*_\[\]()#<>!|~&$])")


def inline_field(value: object, max_len: int = 200) -> str:
    """One line for a heading or sentence in stored Markdown notes.

    Lighter than ``one_line``: only characters that start emphasis, code,
    links, images, HTML, entities or tables mid-line are escaped, so the note
    stays readable when the user edits it as plain text.
    """
    if value is None:
        return ""
    text = " ".join(strip_controls(str(value)).split())
    if len(text) > max_len:
        text = text[: max(max_len - 3, 1)].rstrip() + "..."
    return _INLINE_SPECIAL.sub(r"\\\1", text)


# --- Model output ------------------------------------------------------------

# Inline image: ![alt](target "title") (the target may hold one level of parens).
_MD_IMAGE = re.compile(r"!\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)")
# Reference image: ![alt][ref] or ![alt][]
_MD_REF_IMAGE = re.compile(r"!\[([^\]\n]*)\]\[[^\]\n]*\]")
# Inline link: [label](target)
_MD_LINK = re.compile(r"\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)")
# Reference link: [label][ref]
_MD_REF_LINK = re.compile(r"\[([^\]\n]+)\]\[[^\]\n]*\]")
# Link reference definition line: [ref]: target
_MD_REF_DEF = re.compile(r"(?m)^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S.*$")
# Autolink: <https://...> or <mailto:...>
_MD_AUTOLINK = re.compile(r"<((?:https?|ftp|mailto|file|data|javascript):[^>\s]*)>", re.IGNORECASE)
# Raw HTML tags (Streamlit escapes them, other renderers might not).
_HTML_TAG = re.compile(r"</?[A-Za-z][^>\n]*>")
# Bare URLs and www. hosts, which GFM turns into links.
_BARE_URL = re.compile(r"(?<![`\w])((?:https?|ftp)://[^\s<>`]+|www\.[^\s<>`]+)", re.IGNORECASE)


def safe_model_markdown(value: object) -> str:
    """Model output with its formatting kept but nothing that loads or links out.

    Images are removed (their alt text stays), links become their label, link
    reference definitions and raw HTML tags are dropped, and bare URLs are
    wrapped in inline code so the renderer does not autolink them.
    """
    if value is None:
        return ""
    text = strip_controls(str(value))
    text = _MD_IMAGE.sub(lambda m: m.group(1), text)
    text = _MD_REF_IMAGE.sub(lambda m: m.group(1), text)
    text = _MD_LINK.sub(lambda m: m.group(1), text)
    text = _MD_REF_LINK.sub(lambda m: m.group(1), text)
    text = _MD_REF_DEF.sub("", text)
    text = _MD_AUTOLINK.sub(lambda m: m.group(1), text)
    text = _HTML_TAG.sub("", text)
    # Anything that still looks like an image opener cannot become one.
    text = text.replace("![", "!\\[")
    return _BARE_URL.sub(lambda m: "`" + m.group(1).replace("`", "") + "`", text)


# --- Prompt input ------------------------------------------------------------

_PROMPT_DROP = re.compile(r"[\[\]<>`|{}]")


def prompt_field(value: object, max_len: int = 120) -> str:
    """A job field for a prompt's data block: one line, no link/markup brackets, capped."""
    if value is None:
        return ""
    text = _PROMPT_DROP.sub("", strip_controls(str(value)))
    text = " ".join(text.split())
    if len(text) > max_len:
        text = text[: max(max_len - 3, 1)].rstrip() + "..."
    return text

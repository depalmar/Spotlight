// Split prose into sentences, for showing a paragraph as a bulleted list.
// Pure, no DOM. Conservative: when in doubt it keeps text together, so the
// worst case is a bullet with two sentences, never a sentence cut in half.

// Words that end with a period but do not end a sentence (compared lower case,
// without the final period). Multi-dot forms such as "e.g." and "U.S." are
// also caught by the initials rule below.
const ABBREVIATIONS = new Set([
  'e.g', 'i.e', 'etc', 'vs', 'cf', 'al', 'approx', 'appx', 'est', 'incl', 'excl', 'esp', 'misc', 'no', 'nos',
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'inc', 'ltd', 'co', 'corp', 'dept', 'fig', 'vol',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'a.m', 'p.m',
]);

// "U.S", "e.g", "J": single letters joined by dots, or one capital initial.
const INITIALS = /^(?:[a-z]\.)+[a-z]$|^[A-Z]$/i;

// A candidate end: . ! or ? (possibly repeated, possibly followed by a closing
// quote or bracket), then whitespace.
const BOUNDARY = /([.!?]+)(["'”’)\]]*)\s+/g;

function endsSentence(text, start, punct, after) {
  // The next sentence must not start in lower case ("approx. half", "e.g. tools").
  const next = text.slice(after).trimStart().charAt(0);
  if (next && next !== next.toUpperCase()) return false;
  if (punct !== '.') return true;
  // The word in front of the period, e.g. "e.g" from "... e.g. Python".
  const word = text.slice(0, start).split(/\s/).pop().replace(/^["'“‘([]+/, '');
  if (!word) return false;
  if (ABBREVIATIONS.has(word.toLowerCase())) return false;
  if (INITIALS.test(word)) return false;
  return true;
}

export function splitSentences(text) {
  const out = [];
  for (const block of String(text ?? '').split(/\n+/)) {
    const para = block.replace(/\s+/g, ' ').trim();
    if (!para) continue;
    let from = 0;
    BOUNDARY.lastIndex = 0;
    let m;
    while ((m = BOUNDARY.exec(para)) !== null) {
      const punct = m[1].charAt(m[1].length - 1);
      const end = m.index + m[1].length + m[2].length;
      if (endsSentence(para, m.index, m[1].length > 1 ? '!' : punct, m.index + m[0].length)) {
        out.push(para.slice(from, end).trim());
        from = m.index + m[0].length;
      }
    }
    const rest = para.slice(from).trim();
    if (rest) out.push(rest);
  }
  return out;
}

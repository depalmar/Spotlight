// Notes saved by older versions used ad-hoc markers ("=== Title ===",
// "** Section **", emoji headers, "→" bullets) that are not Markdown. Convert
// them on display so old and new notes render the same way. Pure function.

const sentence = (s) => {
  const t = s.trim();
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t;
};

export function notesToMarkdown(text) {
  if (!text) return '';
  return String(text)
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      let m = trimmed.match(/^={3,}\s*(.+?)\s*={3,}$/);
      if (m) return `## ${m[1].replace(/^AI Interview Prep$/i, 'Interview prep')}`;
      m = trimmed.match(/^\*\*\s+(.+?)\s+\*\*$/);
      if (m) return `### ${m[1]}`;
      // "📋 TAILORED SUMMARY" / "🎯 PRIORITY SKILLS (9)": a symbol, then an all-caps heading.
      m = trimmed.match(/^[^\w\s#*\->([]+️?\s+([A-Z][A-Z &/]+(?:\s*\(\d+\))?)$/u);
      if (m) return `### ${sentence(m[1])}`;
      m = line.match(/^\s*[→•]\s+(.*)$/);
      if (m) return `- ${m[1]}`;
      return line;
    })
    .join('\n');
}

import { describe, expect, it } from 'vitest';
import { notesToMarkdown } from './notesFormat';

describe('notesToMarkdown', () => {
  it('converts legacy interview prep markers to headings', () => {
    const old = '=== AI Interview Prep ===\n\n** Behavioral **\n- Tell me about a time\n\n** Company Fit **\n- Why us?';
    expect(notesToMarkdown(old)).toBe('## Interview prep\n\n### Behavioral\n- Tell me about a time\n\n### Company Fit\n- Why us?');
  });

  it('converts legacy tailoring notes (emoji headers, arrow and dot bullets)', () => {
    const old = '=== Tailored for: X at Y ===\n\n📋 TAILORED SUMMARY\nText.\n\n🎯 PRIORITY SKILLS (9)\nA, B\n\n📌 BULLETS TO FEATURE\n  → First\n\n⚠️ GAPS TO PREPARE FOR\n  • A gap';
    expect(notesToMarkdown(old)).toBe('## Tailored for: X at Y\n\n### Tailored summary\nText.\n\n### Priority skills (9)\nA, B\n\n### Bullets to feature\n- First\n\n### Gaps to prepare for\n- A gap');
  });

  it('leaves real Markdown and plain text alone', () => {
    const md = '## Interview prep\n\n### Behavioral\n- One\n\n**Bold** stays. 2 * 3 ** 4 stays.';
    expect(notesToMarkdown(md)).toBe(md);
    expect(notesToMarkdown('')).toBe('');
    expect(notesToMarkdown(null)).toBe('');
  });
});

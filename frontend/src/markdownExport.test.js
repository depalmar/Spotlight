import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyMarkdown, downloadMarkdown, fileNamePart, markdownFileName, practiceMarkdown, practiceSummary, prepMarkdown,
} from './markdownExport';

describe('file names', () => {
  it('keeps only ASCII letters, digits and single hyphens', () => {
    expect(fileNamePart('Acme Corp, Inc.')).toBe('acme-corp-inc');
    expect(fileNamePart('Crème Brûlée / Café')).toBe('creme-brulee-cafe');
    expect(fileNamePart('../../etc/passwd')).toBe('etc-passwd');
    expect(fileNamePart('  --Staff   Engineer!!  ')).toBe('staff-engineer');
    expect(fileNamePart('日本語')).toBe('');
    expect(fileNamePart(null)).toBe('');
  });

  it('caps each part and never ends a part with a hyphen', () => {
    const part = fileNamePart(`${'a'.repeat(39)} b c d`);
    expect(part.length).toBeLessThanOrEqual(40);
    expect(part.endsWith('-')).toBe(false);
  });

  it('builds interview-prep-<company>-<title>.md', () => {
    const name = markdownFileName('interview-prep', { company: 'Acme Corp', title: 'Staff Engineer (Platform)' });
    expect(name).toBe('interview-prep-acme-corp-staff-engineer-platform.md');
    expect(name.replace(/\.md$/, '')).toMatch(/^[A-Za-z0-9-]+$/);
    expect(markdownFileName('interview-prep', { company: '', title: '' })).toBe('interview-prep.md');
    expect(markdownFileName('interview-prep', null)).toBe('interview-prep.md');
    expect(markdownFileName('interview-practice', { company: 'Ünïcode GmbH', title: 'Dev/Ops' })).toBe('interview-practice-unicode-gmbh-dev-ops.md');
  });
});

describe('prepMarkdown', () => {
  it('adds a title and converts legacy notes the same way as on screen', () => {
    const md = prepMarkdown({ title: 'Staff Engineer', company: 'Acme', interview_notes: '=== AI Interview Prep ===\n→ Why Acme?' });
    expect(md).toBe('# Interview prep: Staff Engineer at Acme\n\n## Interview prep\n- Why Acme?\n');
  });

  it('is empty without notes and copes with a missing company', () => {
    expect(prepMarkdown({ title: 'X', interview_notes: '  ' })).toBe('');
    expect(prepMarkdown({ title: 'Staff Engineer', interview_notes: '- Q' })).toBe('# Interview prep: Staff Engineer\n\n- Q\n');
    expect(prepMarkdown({ interview_notes: '- Q' })).toBe('# Interview prep\n\n- Q\n');
  });
});

describe('practice summary', () => {
  const conv = {
    job: { title: 'Data Engineer', company: 'Globex' },
    ended: true,
    messages: [
      { role: 'assistant', content: 'Question 1' },
      { role: 'user', content: 'My answer' },
      { role: 'assistant', content: '## Summary\n- Clear answers.' },
    ],
  };

  it('uses the last interviewer message', () => {
    expect(practiceSummary(conv)).toBe('## Summary\n- Clear answers.');
    expect(practiceMarkdown(conv)).toBe('# Interview practice summary: Data Engineer at Globex\n\n## Summary\n- Clear answers.\n');
  });

  it('is empty when there is nothing to export', () => {
    expect(practiceSummary({ messages: [{ role: 'user', content: 'Hi' }] })).toBe('');
    expect(practiceMarkdown(null)).toBe('');
  });
});

describe('browser helpers', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('copies through the clipboard and reports failure', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyMarkdown('# Hi')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('# Hi');
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
    expect(await copyMarkdown('# Hi')).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(await copyMarkdown('# Hi')).toBe(false);
  });

  it('downloads through a temporary link with the given name', () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicks = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { clicks.push(this.download); });
    downloadMarkdown('interview-prep-acme.md', '# Prep');
    expect(clicks).toEqual(['interview-prep-acme.md']);
    expect(created.mock.calls[0][0].type).toBe('text/markdown;charset=utf-8');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});

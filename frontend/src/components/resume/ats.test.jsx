import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import AtsPanel, { AcceptedList, KeywordCoverage, SuggestionCard } from './AtsPanel';
import ResumeAtsCard from './ResumeAtsCard';
import {
  blockingOverrides,
  bulletKey,
  bulletLabel,
  checkCounts,
  cleanPlaceholderValue,
  draftProblem,
  dropPlaceholders,
  errorMessage,
  fillPlaceholders,
  findPlaceholders,
  hasPlaceholder,
  pendingSuggestions,
  scoreBand,
  scoreExplanation,
  splitPlaceholders,
} from './atsHelpers';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const REPORT = {
  score: 72,
  keyword_coverage: { matched: ['Python', 'AWS'], missing: ['GraphQL'], pct: 67 },
  format_checks: [
    { id: 'contact_email', label: 'Plain e-mail address', passed: true, detail: 'E-mail address is present.' },
    { id: 'date_format', label: 'Consistent date format', passed: false, detail: 'Use the same notation for every role.' },
  ],
  section_checks: [{ id: 'section_skills', label: 'Skills', passed: true, detail: '12 skills listed as plain text.' }],
  suggestions: ['Consistent date format: Use the same notation for every role.'],
  score_breakdown: { keywords: 67, format: 50, sections: 100, weights: { keywords: 0.6, format: 0.25, sections: 0.15 } },
  attribution: 'ATS guidance adapted from ResumeSkills (MIT)',
};

const SUGGESTION = {
  experience_index: 0,
  bullet_index: 2,
  original: 'Helped with customer escalations.',
  suggestion: 'Resolved [N] customer escalations per week.',
  reason: 'Active verb and a measurable result.',
  needs_metric: true,
};

const OVERRIDE = {
  experience_index: 1,
  bullet_index: 0,
  text: 'Automated the CI/CD pipeline with Terraform.',
  original: 'Built CI/CD pipeline with Terraform.',
  stale: false,
  needs_metric: false,
};

const text = (html) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('placeholder helpers', () => {
  it('finds bracketed placeholders', () => {
    expect(findPlaceholders('Cut cost by [X%] for [N users].')).toEqual(['[X%]', '[N users]']);
    expect(findPlaceholders('No brackets here')).toEqual([]);
    expect(findPlaceholders(null)).toEqual([]);
    expect(hasPlaceholder('Saved [N hours/week]')).toBe(true);
    expect(hasPlaceholder('Saved 10 hours')).toBe(false);
  });

  it('is not stateful between calls', () => {
    expect(hasPlaceholder('[X%]')).toBe(true);
    expect(hasPlaceholder('[X%]')).toBe(true);
  });
});

describe('draftProblem', () => {
  it('blocks placeholders, empty text, unchanged text and long text', () => {
    expect(draftProblem('Cut cost by [X%].', 'Cut cost.')).toMatch(/\[X%\]/);
    expect(draftProblem('   ', 'Cut cost.')).toMatch(/Write/);
    expect(draftProblem('Cut  cost.', 'Cut cost.')).toMatch(/same/);
    expect(draftProblem('x'.repeat(601), 'Cut cost.')).toMatch(/600/);
  });

  it('allows a real edit', () => {
    expect(draftProblem('Cut cost by 12%.', 'Cut cost.')).toBe('');
  });

  it('blocks any stray square bracket', () => {
    expect(draftProblem('Cut cost by [12%', 'Cut cost.')).toMatch(/square brackets/);
    expect(draftProblem('Cut cost by 12%]', 'Cut cost.')).toMatch(/square brackets/);
  });
});

describe('inline placeholders', () => {
  it('splits a suggestion into text and numbered fill-ins', () => {
    expect(splitPlaceholders('Cut triage time by [X%] across [N teams].')).toEqual([
      { text: 'Cut triage time by ' },
      { slot: 0, token: '[X%]', label: 'X%' },
      { text: ' across ' },
      { slot: 1, token: '[N teams]', label: 'N teams' },
      { text: '.' },
    ]);
    expect(splitPlaceholders('No fill-ins.')).toEqual([{ text: 'No fill-ins.' }]);
    expect(splitPlaceholders('[ ] first')[0]).toEqual({ slot: 0, token: '[ ]', label: 'number' });
  });

  it('replaces the whole token, brackets included, and keeps unfilled ones', () => {
    const parts = splitPlaceholders('Cut triage time by [X%] across [N teams].');
    // The value stands in for everything between the brackets, unit words included.
    expect(fillPlaceholders(parts, ['25%', '4 teams'])).toBe('Cut triage time by 25% across 4 teams.');
    expect(fillPlaceholders(parts, ['25%', '4'])).toBe('Cut triage time by 25% across 4.');
    expect(fillPlaceholders(parts, ['  25% ', ''])).toBe('Cut triage time by 25% across [N teams].');
    expect(fillPlaceholders(parts, ['[25%]', '\n4 teams'])).toBe('Cut triage time by 25% across 4 teams.');
    expect(cleanPlaceholderValue(`[${'9'.repeat(60)}]`)).toHaveLength(40);
  });

  it('drops a figure with the dangling article or preposition in front of it', () => {
    expect(dropPlaceholders('Delivered a [X%] improvement in uptime.')).toEqual({ text: 'Delivered an improvement in uptime.', ok: true });
    expect(dropPlaceholders('Achieved an [N-fold] speedup.')).toEqual({ text: 'Achieved a speedup.', ok: true });
    expect(dropPlaceholders('Cut triage time by [X%] across the on-call rotation.')).toEqual({ text: 'Cut triage time across the on-call rotation.', ok: true });
    expect(dropPlaceholders('Grew revenue to [$N].')).toEqual({ text: 'Grew revenue.', ok: true });
    expect(dropPlaceholders('Cut costs by more than [X%], saving budget.')).toEqual({ text: 'Cut costs, saving budget.', ok: true });
    expect(dropPlaceholders('Mentored [N] engineers on incident response.')).toEqual({ text: 'Mentored engineers on incident response.', ok: true });
    expect(dropPlaceholders('Led a team of [N] engineers.')).toEqual({ text: 'Led a team of engineers.', ok: true });
    expect(dropPlaceholders('Reduced costs by [X%] year over year.')).toEqual({ text: 'Reduced costs year over year.', ok: true });
  });

  it('refuses when the result would not read cleanly', () => {
    for (const text of [
      'Saved [N hours] for the team.', // the figure is the verb's object
      '[N] engineers mentored.', // nothing in front of it
      'Reduced deploy time to [N] minutes.', // "to minutes"
      'Handled over [N] tickets weekly.', // "over tickets"
      'Saved $[N] a year.', // glued to a unit
      'Improved accuracy by [X]%.',
      'Reduced [X%] of incidents.',
    ]) {
      expect(dropPlaceholders(text), text).toEqual({ text: '', ok: false });
    }
  });

  it('never leaves brackets behind', () => {
    for (const text of ['Grew revenue to [$N] across [N regions].', 'Cut cost by [X%].']) {
      const out = dropPlaceholders(text);
      if (out.ok) expect(out.text).not.toMatch(/[[\]]/);
    }
    // "[N regions]" carries its noun, so it goes with "across".
    expect(dropPlaceholders('Grew revenue to [$N] across [N regions].')).toEqual({ text: 'Grew revenue.', ok: true });
  });
});

describe('score helpers', () => {
  it('bands the score with a text label', () => {
    expect(scoreBand(85).label).toBe('Strong');
    expect(scoreBand(60).label).toBe('Fair');
    expect(scoreBand(12).label).toBe('Needs work');
    expect(scoreBand(undefined).label).toBe('Not scored');
  });

  it('explains the weights in plain language', () => {
    const withJob = scoreExplanation(REPORT);
    expect(withJob).toContain('60%');
    expect(withJob).toContain('67 of 100');
    expect(withJob).toContain('not a prediction');
    const noJob = scoreExplanation({ score_breakdown: { keywords: null, format: 100, sections: 75, weights: { format: 0.6, sections: 0.4 } } });
    expect(noJob).toContain('Keywords are not compared');
    expect(scoreExplanation({})).toContain('not a prediction');
  });

  it('counts checks', () => {
    expect(checkCounts(REPORT.format_checks)).toEqual({ passed: 1, total: 2, failed: 1 });
    expect(checkCounts(null)).toEqual({ passed: 0, total: 0, failed: 0 });
  });
});

describe('list helpers', () => {
  it('hides suggestions for bullets that already have an accepted rewrite', () => {
    const other = { ...SUGGESTION, experience_index: 1, bullet_index: 0 };
    expect(pendingSuggestions([SUGGESTION, other], [OVERRIDE])).toEqual([SUGGESTION]);
    expect(pendingSuggestions(null, null)).toEqual([]);
  });

  it('finds overrides that block export', () => {
    const withMark = { ...OVERRIDE, text: 'Cut deploy time by [X%].' };
    expect(blockingOverrides([OVERRIDE, withMark, { ...withMark, bullet_index: 3, stale: true }])).toEqual([withMark]);
  });

  it('labels bullets for people (1-based)', () => {
    expect(bulletLabel(SUGGESTION)).toBe('Role 1, bullet 3');
    expect(bulletKey(SUGGESTION)).toBe('0:2');
  });
});

describe('errorMessage', () => {
  it('reads FastAPI detail strings and objects', () => {
    expect(errorMessage(new Error('{"detail":"The AI provider is currently unavailable."}'))).toBe(
      'The AI provider is currently unavailable.',
    );
    expect(errorMessage(new Error('{"detail":{"message":"Replace placeholders","bullets":[]}}'))).toBe('Replace placeholders');
    expect(errorMessage(new Error('{"detail":[{"msg":"String should have at most 600 characters"}]}'))).toMatch(/600/);
  });

  it('falls back for empty or huge bodies', () => {
    expect(errorMessage(null, 'Fallback')).toBe('Fallback');
    expect(errorMessage(new Error('<html>' + 'x'.repeat(400)), 'Fallback')).toBe('Fallback');
    expect(errorMessage(new Error('plain'))).toBe('plain');
  });
});

describe('AtsPanel (server render with mocked data)', () => {
  const html = renderToString(
    <AtsPanel jobId={7} initialReport={REPORT} initialOverrides={[OVERRIDE]} initialSuggestions={[SUGGESTION]} />,
  );
  const body = text(html);

  it('shows the score with a plain-language explanation', () => {
    expect(body).toContain('72');
    expect(body).toContain('out of 100');
    expect(body).toContain('Fair');
    expect(body).toContain('not a prediction');
  });

  it('shows keyword coverage with the honesty note on missing terms', () => {
    expect(body).toContain('Found in your résumé (2)');
    expect(body).toContain('Not found in your résumé (1)');
    expect(body).toContain('add only what is true for you');
    expect(body).toContain('GraphQL');
  });

  it('labels every check in words, not colour alone', () => {
    expect(body).toContain('Pass');
    expect(body).toContain('Needs fixing');
    expect(body).toContain('1 of 2 pass');
  });

  it('renders a placeholder suggestion with an inline, labelled fill-in', () => {
    expect(body).toContain('Helped with customer escalations.');
    expect(body).toContain('Active verb and a measurable result.');
    expect(html).toMatch(/<input[^>]+aria-label="Your figure for N"/);
    expect(html).toMatch(/<input[^>]+placeholder="N"/);
    expect(body).toContain('Number required.');
    expect(body).toContain('Use without a number');
    expect(body).toContain('Edit text');
    expect(html).not.toContain('<textarea');
  });

  it('disables Accept while a placeholder remains', () => {
    const accept = html.match(/<button[^>]*>(?:<!-- -->)?Accept<\/button>/);
    expect(accept).not.toBeNull();
    expect(accept[0]).toMatch(/ disabled=""/);
  });

  it('lists accepted rewrites with Undo', () => {
    expect(body).toContain('Accepted for this job (1)');
    expect(body).toContain('Automated the CI/CD pipeline with Terraform.');
    expect(html).toContain('aria-label="Undo accepted rewrite for Role 2, bullet 1"');
  });

  it('uses real buttons with 44px targets and carries the attribution', () => {
    expect(html).toContain('min-h-11');
    expect(html).not.toMatch(/<div[^>]+onclick/i);
    expect(body).toContain('ATS guidance adapted from ResumeSkills (MIT)');
    expect(html).toContain('/api/jobs/7/ats-resume.docx');
  });

  it('renders a loading state before data arrives', () => {
    const loading = text(renderToString(<AtsPanel jobId={7} />));
    expect(loading).toContain('Running the ATS check');
    expect(loading).toContain('Suggest stronger bullets');
  });
});

describe('AtsPanel pieces', () => {
  it('a suggestion without placeholders keeps the labelled textarea and can be accepted', () => {
    const html = renderToString(
      <ul><SuggestionCard suggestion={{ ...SUGGESTION, suggestion: 'Resolved customer escalations within one business day.' }} /></ul>,
    );
    const accept = html.match(/<button[^>]*>(?:<!-- -->)?Accept<\/button>/);
    expect(accept[0]).not.toMatch(/ disabled=""/);
    expect(html).toMatch(/<label[^>]+for="[^"]+"[^>]*>Edit before accepting<\/label>/);
    expect(html).toContain('<textarea');
    expect(text(html)).not.toContain('Number required.');
    expect(text(html)).not.toContain('Use without a number');
  });

  it('offers no "without a number" when that would not read cleanly', () => {
    const body = text(renderToString(
      <ul><SuggestionCard suggestion={{ ...SUGGESTION, suggestion: 'Saved [N hours] for the support team.' }} /></ul>,
    ));
    expect(body).not.toContain('Use without a number');
    expect(body).toContain('does not read well without it: fill it in, or edit the text');
    expect(body).toContain('Edit text');
  });

  it('blocks export when an accepted rewrite still has a placeholder', () => {
    const html = renderToString(
      <AtsPanel jobId={7} initialReport={REPORT} initialOverrides={[{ ...OVERRIDE, text: 'Cut deploy time by [X%].' }]} />,
    );
    expect(text(html)).toContain('Export is blocked until these bullets have a real number');
    expect(html).not.toContain('ats-resume.docx');
  });

  it('explains a stale accepted rewrite', () => {
    expect(text(renderToString(<AcceptedList overrides={[{ ...OVERRIDE, stale: true }]} />))).toContain('Not applied');
    expect(renderToString(<AcceptedList overrides={[]} />)).toBe('');
  });

  it('handles a job with no keywords', () => {
    expect(text(renderToString(<KeywordCoverage coverage={{ matched: [], missing: [], pct: 0 }} />))).toContain(
      'no keywords to compare',
    );
  });
});

describe('ResumeAtsCard (server render with mocked data)', () => {
  it('shows format and section checks without keywords', () => {
    const report = {
      ...REPORT,
      keyword_coverage: { matched: [], missing: [], pct: 0 },
      score_breakdown: { keywords: null, format: 50, sections: 100, weights: { format: 0.6, sections: 0.4 } },
    };
    const html = renderToString(<ResumeAtsCard initialReport={report} />);
    const body = text(html);
    expect(body).toContain('ATS check for your master résumé');
    expect(body).toContain('Format score');
    expect(body).toContain('Keywords are not compared');
    expect(body).toContain('Needs fixing');
    expect(body).toContain('What to fix');
    expect(body).not.toContain('Found in your résumé');
    expect(body).toContain('ATS guidance adapted from ResumeSkills (MIT)');
    expect(html).toContain('min-h-11');
  });

  it('renders a loading state before data arrives', () => {
    expect(text(renderToString(<ResumeAtsCard />))).toContain('Checking your résumé');
  });
});

describe('SuggestionCard fill-ins (mounted)', () => {
  let host;
  let root;
  const mount = async (suggestion, onAccept) => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<ul><SuggestionCard suggestion={suggestion} onAccept={onAccept} /></ul>); });
  };
  const typeInto = async (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    await act(async () => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
  };
  const button = (label) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
  const click = async (el) => { await act(async () => { el.click(); }); };

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    host?.remove();
    root = null;
  });

  it('typing a value replaces the whole token and unlocks Accept', async () => {
    const onAccept = vi.fn();
    await mount({ ...SUGGESTION, suggestion: 'Cut triage time by [X%] across the on-call rotation.' }, onAccept);
    expect(button('Accept').disabled).toBe(true);
    const input = host.querySelector('input[aria-label="Your figure for X%"]');
    await typeInto(input, '[25%]');
    expect(input.value).toBe('25%');
    expect(button('Accept').disabled).toBe(false);
    expect(host.textContent).not.toContain('Number required.');
    await click(button('Accept'));
    expect(onAccept).toHaveBeenCalledWith(expect.objectContaining({ bullet_index: 2 }), 'Cut triage time by 25% across the on-call rotation.');
  });

  it('Enter in a filled input accepts; an empty one does not', async () => {
    const onAccept = vi.fn();
    await mount(SUGGESTION, onAccept);
    const input = host.querySelector('input[aria-label="Your figure for N"]');
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onAccept).not.toHaveBeenCalled();
    await typeInto(input, '12');
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onAccept).toHaveBeenCalledWith(expect.anything(), 'Resolved 12 customer escalations per week.');
  });

  it('"Use without a number" removes the token with its article and can be undone', async () => {
    const onAccept = vi.fn();
    await mount({ ...SUGGESTION, suggestion: 'Delivered a [X%] improvement in escalation handling.' }, onAccept);
    await click(button('Use without a number'));
    expect(host.textContent).toContain('Delivered an improvement in escalation handling.');
    expect(host.querySelector('input')).toBeNull();
    expect(button('Accept').disabled).toBe(false);
    await click(button('Add the number back'));
    expect(host.querySelector('input[aria-label="Your figure for X%"]')).not.toBeNull();
    await click(button('Use without a number'));
    await click(button('Accept'));
    expect(onAccept).toHaveBeenCalledWith(expect.anything(), 'Delivered an improvement in escalation handling.');
  });

  it('Edit text starts from the filled wording and still refuses brackets', async () => {
    const onAccept = vi.fn();
    await mount(SUGGESTION, onAccept);
    await typeInto(host.querySelector('input'), '30');
    await click(button('Edit text'));
    const area = host.querySelector('textarea');
    expect(area.value).toBe('Resolved 30 customer escalations per week.');
    await typeInto(area, 'Resolved [N] escalations.');
    expect(button('Accept').disabled).toBe(true);
    expect(host.textContent).toContain('Number required.');
    await typeInto(area, 'Resolved 30 escalations a week.');
    await click(button('Accept'));
    expect(onAccept).toHaveBeenCalledWith(expect.anything(), 'Resolved 30 escalations a week.');
    await click(button('Discard edits'));
    expect(host.querySelector('textarea')).toBeNull();
    expect(host.querySelector('input').value).toBe('30');
  });
});

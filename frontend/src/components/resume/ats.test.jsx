import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import AtsPanel, { AcceptedList, KeywordCoverage, SuggestionCard } from './AtsPanel';
import ResumeAtsCard from './ResumeAtsCard';
import {
  blockingOverrides,
  bulletKey,
  bulletLabel,
  checkCounts,
  draftProblem,
  errorMessage,
  findPlaceholders,
  hasPlaceholder,
  pendingSuggestions,
  scoreBand,
  scoreExplanation,
} from './atsHelpers';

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
    expect(body).toContain('only add if true for you');
    expect(body).toContain('GraphQL');
  });

  it('labels every check in words, not colour alone', () => {
    expect(body).toContain('Pass');
    expect(body).toContain('Needs fixing');
    expect(body).toContain('1 of 2 pass');
  });

  it('renders suggestions with original, suggestion, reason and a labelled textarea', () => {
    expect(body).toContain('Helped with customer escalations.');
    expect(body).toContain('Active verb and a measurable result.');
    expect(html).toMatch(/<label[^>]+for="[^"]+"[^>]*>Edit before accepting<\/label>/);
    expect(html).toContain('<textarea');
    expect(body).toContain('Number required.');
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
  it('enables Accept once the placeholder is gone', () => {
    const html = renderToString(
      <ul><SuggestionCard suggestion={{ ...SUGGESTION, suggestion: 'Resolved customer escalations within one business day.' }} /></ul>,
    );
    const accept = html.match(/<button[^>]*>(?:<!-- -->)?Accept<\/button>/);
    expect(accept[0]).not.toMatch(/ disabled=""/);
    expect(text(html)).not.toContain('Number required.');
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

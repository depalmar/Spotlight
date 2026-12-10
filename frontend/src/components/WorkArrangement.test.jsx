// Work arrangement: one mapping and one mark, the same hue as the Analytics
// "Remote policy" split, wherever a job shows its policy.
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import WorkArrangement from './WorkArrangement';
import BoardView from './board/BoardView';
import { JobRows } from './analytics/PayScoreChart';
import { TopMatchesPanel } from './analytics/Panels';
import { ARRANGEMENTS, ARRANGEMENT_KEYS, arrangementKey, arrangementLabel } from '../policyHues';
import { binFit, jobRow, shapeTopMatches } from '../analyticsData';

const scoredJob = (id, policy) => ({
  id, title: `Job ${id}`, company: 'Acme', status: 'saved', remote_policy: policy,
  score_role_fit: 80, score_total: 70, score_breakdown: { role_fit: { ai_scored: true } },
});

describe('work arrangement mapping', () => {
  it('maps every stored or display value to one of four keys', () => {
    expect(ARRANGEMENT_KEYS.map(arrangementKey)).toEqual(['remote', 'hybrid', 'onsite', 'unknown']);
    expect(arrangementKey(' Remote ')).toBe('remote');
    expect(arrangementKey('On-site')).toBe('onsite');
    expect(arrangementKey('on site')).toBe('onsite');
    for (const v of [null, undefined, '', 'unknown', 'flexible', 'constructor', '__proto__', 42]) expect(arrangementKey(v)).toBe('unknown');
    expect(arrangementLabel('onsite')).toBe('On-site');
  });

  it('uses the same hue as the Analytics "Remote policy" split', () => {
    const jobs = ['remote', 'hybrid', 'onsite', null].map((p, i) => scoredJob(i, p));
    const split = binFit(jobs, 'remote').categories;
    expect(Object.fromEntries(split.map((c) => [c.key, c.color]))).toEqual({
      remote: ARRANGEMENTS.remote.hue, hybrid: ARRANGEMENTS.hybrid.hue, onsite: ARRANGEMENTS.onsite.hue, unknown: ARRANGEMENTS.unknown.hue,
    });
    expect(ARRANGEMENTS.unknown.hue).toBe('series-other'); // the neutral grey
    for (const k of ARRANGEMENT_KEYS) expect(ARRANGEMENTS[k].icon).toBe(`text-${ARRANGEMENTS[k].hue}`);
  });
});

describe('WorkArrangement', () => {
  it('puts the hue on the pin only; the label stays in the text colour', () => {
    const html = renderToString(<WorkArrangement policy="hybrid" />);
    expect(html).toContain('data-arrangement="hybrid"');
    expect(html).toMatch(/<svg[^>]*text-series-2/);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('Hybrid');
    expect(html).not.toMatch(/<button|role="button"|cursor-pointer|border/);
    expect(renderToString(<WorkArrangement policy="remote" variant="tag" />)).toContain('bg-series-1/8');
  });

  it('can hide an unknown policy, or show it in the neutral grey', () => {
    expect(renderToString(<WorkArrangement policy="unknown" hideUnknown />)).toBe('');
    const html = renderToString(<WorkArrangement policy={null} />);
    expect(html).toContain('text-series-other');
    expect(html).toContain('Unknown');
    expect(renderToString(<WorkArrangement policy="remote" separator />)).toMatch(/<span aria-hidden="true">·<\/span>/);
  });

  it('is used by the chart job lists, Top matches and board cards', () => {
    const rows = renderToString(<JobRows jobs={[jobRow(scoredJob(1, 'onsite'))]} />);
    expect(rows).toContain('data-arrangement="onsite"');
    expect(rows).toContain('text-series-3');
    const top = renderToString(<TopMatchesPanel available rows={shapeTopMatches({ top_matches: [scoredJob(2, 'hybrid'), scoredJob(3, null)] })} />);
    expect(top).toContain('data-arrangement="hybrid"');
    expect(top).toContain('data-arrangement="unknown"');
    expect(top).not.toContain('text-warning'); // Unknown is neutral, not a warning
    const board = renderToString(<BoardView jobs={[scoredJob(4, 'remote'), scoredJob(5, 'unknown')]} onMove={() => {}} />);
    expect(board).toContain('data-arrangement="remote"');
    expect(board).not.toContain('data-arrangement="unknown"'); // dense cards skip "Unknown"
  });
});

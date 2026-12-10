import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { api, formatLocal, formatRelative } from '../../lib';
import { errorText } from '../../errors';
import { Button } from '../ui';
import {
  GAP_RECS_ENDPOINT, clearGapRecsFocus, costLine, peekGapRecsFocus, shapeGapRecommendations,
} from '../../gapPlan';

/**
 * "How to close these gaps", inside the Analytics gaps panel: the saved AI
 * recommendations per gap (re-checked by the server on every read), when they
 * were made and whether the top gaps changed since, and a button that makes
 * new ones with ONE AI call (POST; the cost is shown next to it first).
 * Renders nothing on an older backend without the endpoint.
 */
export default function GapRecommendations() {
  const headingId = useId();
  const [data, setData] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const sectionRef = useRef(null);
  const headingRef = useRef(null);
  // Opened from a job page's "See all recommendations": scroll here once loaded.
  const [wantFocus] = useState(() => peekGapRecsFocus());
  const focused = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api(GAP_RECS_ENDPOINT)
      .then((res) => {
        if (cancelled) return;
        const shaped = shapeGapRecommendations(res);
        if (shaped) setData(shaped);
        else setUnavailable(true);
      })
      .catch(() => { if (!cancelled) setUnavailable(true); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!wantFocus || !data || focused.current) return;
    focused.current = true;
    clearGapRecsFocus();
    sectionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    headingRef.current?.focus?.({ preventScroll: true });
  }, [wantFocus, data]);

  const run = async () => {
    setRunning(true);
    setError('');
    try {
      const res = await api(GAP_RECS_ENDPOINT, { method: 'POST' });
      const shaped = shapeGapRecommendations(res);
      if (alive.current && shaped) setData(shaped);
    } catch (e) {
      if (alive.current) setError(errorText('Could not make the recommendations', e));
    } finally {
      if (alive.current) setRunning(false);
    }
  };

  if (unavailable) return null;
  if (!data) {
    return (
      <p role="status" className="mt-6 pt-5 border-t border-hairline flex items-center gap-2 text-sm text-ink-2">
        <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading recommendations…
      </p>
    );
  }

  const { items, gaps } = data;
  const has = items.length > 0;
  const canRun = data.canRun && !running;

  return (
    <section ref={sectionRef} aria-labelledby={headingId} className="mt-6 pt-5 border-t border-hairline space-y-4 scroll-mt-6">
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-ink rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus">
        How to close these gaps
      </h3>

      {has ? (
        <p className="text-sm text-ink-2">
          AI recommendations
          {data.generatedAt && <>, made <time dateTime={data.generatedAt} title={formatLocal(data.generatedAt)}>{formatRelative(data.generatedAt)}</time></>}
          {data.model ? ` with ${data.model}` : ''}.
          {data.outdated && <span className="text-warning font-medium"> Your top gaps have changed since then.</span>}
        </p>
      ) : (
        <p className="text-sm text-ink-soft max-w-[70ch]">
          Get concrete steps (certifications, courses, projects, practice and reading) for the gaps that come up most in
          jobs that fit you.
          {gaps.length >= data.minGaps ? ` It uses your top ${gaps.length}: ${gaps.map((g) => g.skill).join(', ')}.` : ''}
        </p>
      )}

      {has && (
        <ol className={`space-y-5 transition-opacity ${running ? 'opacity-50' : ''}`} aria-label="Recommendations by gap">
          {items.map((item) => (
            <li key={item.gap} className="min-w-0">
              <h4 className="text-sm font-semibold text-ink break-words">{item.gap}</h4>
              {item.why && <p className="mt-1 text-sm text-ink-soft leading-relaxed">{item.why}</p>}
              <ul className="mt-2 space-y-2">
                {item.steps.map((s) => (
                  <li key={s.title} className="pl-3 border-l-2 border-hairline-strong text-sm leading-snug">
                    <p className="break-words">
                      <span className="text-ink-2">{s.label}: </span>
                      <span className="font-medium text-ink">{s.title}</span>
                    </p>
                    {s.detail && <p className="mt-0.5 text-ink-soft break-words">{s.detail}</p>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}

      {running && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Making recommendations…
        </p>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" className="min-h-11" onClick={run} loading={running} disabled={!canRun}>
          {!running && <Sparkles size={15} aria-hidden="true" />}
          {running ? 'Recommending…' : has ? 'Recommend again' : 'Recommend how to close these'}
        </Button>
        {data.canRun && <span className="text-sm text-ink-2">{costLine(data.cost)}</span>}
      </div>
      {!running && data.blocked && <p className="text-sm text-ink-2 max-w-[70ch]">{data.blocked}</p>}
    </section>
  );
}

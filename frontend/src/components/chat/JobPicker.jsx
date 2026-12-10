import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Button, StatusText } from '../ui';
import { STAGE_LABELS } from '../../jobFilters';
import { pickableJobs, stageOf } from './pickableJobs';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const MAX_SHOWN = 40;

/** Choose a job (for a mock interview, or a debrief). Escape or Cancel closes it. */
const PRACTICE_INTRO = 'Pick a job. The AI plays the interviewer for that role: six questions, one at a time, with short feedback after each answer.';
const JobPicker = ({ jobs = [], onPick, onCancel, title = 'Practice an interview', intro = PRACTICE_INTRO, emptyText = 'No jobs to practice for yet. Add a job on the dashboard, then come back.', includeClosed = false }) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const matches = useMemo(() => pickableJobs(jobs, query, { includeClosed }), [jobs, query, includeClosed]);
  const shown = matches.slice(0, MAX_SHOWN);
  const any = pickableJobs(jobs, '', { includeClosed }).length > 0;

  return (
    <section
      aria-labelledby="practice-picker-title"
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel?.(); } }}
      className="flex-1 min-h-0 flex flex-col p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="practice-picker-title" className="text-lg font-semibold text-ink">{title}</h2>
          <p className="mt-1 text-sm text-ink-2 max-w-[65ch]">{intro}</p>
        </div>
        <Button variant="ghost" onClick={onCancel} className="min-h-11 shrink-0">Cancel</Button>
      </div>

      {any ? (
        <>
          <div className="relative mt-4">
            <Search size={15} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <label htmlFor="practice-job-search" className="sr-only">Search jobs by title or company</label>
            <input
              id="practice-job-search"
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by title or company"
              className="w-full h-11 pl-9 pr-3 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus"
            />
          </div>
          <p role="status" className="mt-2 px-1 text-xs text-ink-2">
            {matches.length === 0
              ? 'No jobs match that search.'
              : matches.length > shown.length
                ? `Showing ${shown.length} of ${matches.length} jobs. Search to narrow the list.`
                : `${matches.length} job${matches.length === 1 ? '' : 's'}`}
          </p>
          <ul className="mt-1 flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
            {shown.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  onClick={() => onPick?.(job)}
                  className={`w-full min-h-12 flex items-center justify-between gap-3 text-left px-3 py-2 rounded-lg border border-hairline bg-surface-2 hover:border-hairline-strong transition-colors ${FOCUS}`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-ink">{job.title || 'Untitled role'}</span>
                    <span className="block truncate text-xs text-ink-2">{job.company || 'Unknown company'}</span>
                  </span>
                  <StatusText status={stageOf(job)} className="shrink-0 text-xs">{STAGE_LABELS[stageOf(job)]}</StatusText>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-6 p-6 text-sm text-ink-2 text-center border border-dashed border-hairline rounded-xl">
          {emptyText}
        </p>
      )}
    </section>
  );
};

export default JobPicker;

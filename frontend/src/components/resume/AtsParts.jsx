import { Check, X } from 'lucide-react';
import { checkCounts, scoreBand, scoreExplanation } from './atsHelpers';

// Shared presentational pieces for AtsPanel and ResumeAtsCard. Status is always
// stated in words ("Pass" / "Needs fixing"); colour and icons only reinforce it.

const TONE_TEXT = {
  good: 'text-emerald-300',
  warn: 'text-amber-300',
  bad: 'text-rose-300',
  neutral: 'text-ink-2',
};

export const ATTRIBUTION_URL = 'https://github.com/Paramchoudhary/ResumeSkills';

export const SectionHeading = ({ children, id }) => (
  <h4 id={id} className="text-xs font-semibold uppercase tracking-wider text-ink-2">{children}</h4>
);

export const ScoreSummary = ({ report, title = 'ATS score' }) => {
  const band = scoreBand(report?.score);
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-5">
      <div className="shrink-0">
        <div className="text-xs font-semibold uppercase tracking-wider text-ink-2">{title}</div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="text-4xl font-semibold tabular-nums text-ink">{report?.score ?? '–'}</span>
          <span className="text-sm text-ink-2">out of 100</span>
        </div>
        <div className={`mt-1 text-sm font-medium ${TONE_TEXT[band.tone]}`}>{band.label}</div>
      </div>
      <p className="text-sm leading-relaxed text-ink-2 sm:pt-5">{scoreExplanation(report)}</p>
    </div>
  );
};

export const CheckList = ({ title, checks, id }) => {
  const list = Array.isArray(checks) ? checks : [];
  const { passed, total } = checkCounts(list);
  if (!total) return null;
  return (
    <section aria-labelledby={id} className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <SectionHeading id={id}>{title}</SectionHeading>
        <span className="text-xs text-ink-2">{passed} of {total} pass</span>
      </div>
      <ul className="divide-y divide-hairline rounded-lg border border-hairline bg-surface-2">
        {list.map((c) => (
          <li key={c.id} className="flex items-start gap-3 px-3 py-2.5">
            <span
              className={`mt-0.5 inline-flex w-[7.25rem] shrink-0 items-center gap-1.5 text-xs font-semibold ${c.passed ? 'text-emerald-300' : 'text-rose-300'}`}
            >
              {c.passed ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
              {c.passed ? 'Pass' : 'Needs fixing'}
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-ink">{c.label}</span>
              <span className="block text-xs leading-relaxed text-ink-2 break-words">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};

export const Attribution = ({ text = 'ATS guidance adapted from ResumeSkills (MIT)' }) => (
  <p className="border-t border-hairline pt-3 text-xs text-ink-2">
    {text}.{' '}
    <a
      href={ATTRIBUTION_URL}
      target="_blank"
      rel="noreferrer noopener"
      className="rounded-sm underline underline-offset-2 hover:text-ink focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
    >
      Source
    </a>
  </p>
);

export const InlineError = ({ children }) => (
  <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
    {children}
  </p>
);

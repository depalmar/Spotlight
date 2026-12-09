import { useEffect, useState } from 'react';
import { api } from '../../lib';
import { Button } from '../ui';
import { Attribution, CheckList, InlineError, ScoreSummary, SectionHeading } from './AtsParts';
import { errorMessage } from './atsHelpers';

// Format and section checks for the master résumé (no job, so no keyword
// comparison). Self-contained: mount with <ResumeAtsCard /> in Settings.
// `refreshKey` (optional): change it after saving the résumé to re-run the check.
// `initialReport` (optional): preloaded report; skips the first fetch (used by tests).
const ResumeAtsCard = ({ refreshKey = 0, initialReport = null }) => {
  const [report, setReport] = useState(initialReport);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!initialReport);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (initialReport && nonce === 0 && refreshKey === 0) return undefined;
    let live = true;
    api('/api/resume/ats')
      .then((data) => { if (live) { setReport(data); setError(''); } })
      .catch((e) => { if (live) setError(errorMessage(e, 'Could not check the résumé.')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [refreshKey, nonce, initialReport]);

  const recheck = () => { setLoading(true); setNonce((n) => n + 1); };
  const suggestions = report?.suggestions || [];

  return (
    <section aria-labelledby="resume-ats-card-title" className="space-y-5 rounded-xl border border-hairline bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id="resume-ats-card-title" className="text-base font-semibold text-ink">ATS check for your master résumé</h3>
          <p className="mt-0.5 text-sm text-ink-2">
            Checks the saved résumé and the .docx Spotlight builds from it. No AI is used.
          </p>
        </div>
        <Button variant="secondary" className="min-h-11" onClick={recheck} loading={loading} aria-label="Run the ATS check again">
          {loading ? 'Checking…' : 'Check again'}
        </Button>
      </div>

      {error && <InlineError>{error}</InlineError>}
      {!report && loading && <p className="text-sm text-ink-2" role="status">Checking your résumé…</p>}

      {report && (
        <>
          <ScoreSummary report={report} title="Format score" />
          {suggestions.length > 0 && (
            <section aria-labelledby="resume-ats-card-todo" className="space-y-2">
              <SectionHeading id="resume-ats-card-todo">What to fix</SectionHeading>
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink">
                {suggestions.map((s) => <li key={s} className="break-words">{s}</li>)}
              </ul>
            </section>
          )}
          <CheckList id="resume-ats-card-format" title="Formatting" checks={report.format_checks} />
          <CheckList id="resume-ats-card-sections" title="Sections" checks={report.section_checks} />
          <Attribution text={report.attribution} />
        </>
      )}
    </section>
  );
};

export default ResumeAtsCard;

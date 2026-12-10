import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { API_BASE, api, toast } from '../../lib';
import { Button } from '../ui';
import { Attribution, CheckList, InlineError, ScoreSummary, SectionHeading } from './AtsParts';
import {
  MAX_OVERRIDE_CHARS,
  MAX_PLACEHOLDER_VALUE,
  blockingOverrides,
  bulletKey,
  bulletLabel,
  cleanPlaceholderValue,
  draftProblem,
  dropPlaceholders,
  errorMessage,
  fillPlaceholders,
  findPlaceholders,
  pendingSuggestions,
  splitPlaceholders,
} from './atsHelpers';

const TEXTAREA =
  'w-full min-h-24 rounded-lg border border-hairline-strong bg-surface-2 px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus';

const Chip = ({ children, tone }) => (
  <li
    className={`rounded-md border px-2 py-1 text-xs font-medium break-words ${
      tone === 'matched' ? 'border-success-line text-success' : 'border-warning-line text-warning'
    }`}
  >
    {children}
  </li>
);

export const KeywordCoverage = ({ coverage }) => {
  const matched = coverage?.matched || [];
  const missing = coverage?.missing || [];
  const total = matched.length + missing.length;
  if (!total) {
    return (
      <section aria-labelledby="ats-keywords" className="space-y-2">
        <SectionHeading id="ats-keywords">Keywords</SectionHeading>
        <p className="text-sm text-ink-2">
          This job has no description or requirements yet, so there are no keywords to compare.
        </p>
      </section>
    );
  }
  return (
    <section aria-labelledby="ats-keywords" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <SectionHeading id="ats-keywords">Keywords</SectionHeading>
        <span className="text-xs text-ink-2">
          {matched.length} of {total} posting keywords found ({coverage.pct}%)
        </span>
      </div>
      <div className="space-y-1.5">
        <p className="text-sm text-ink">Found in your résumé ({matched.length})</p>
        {matched.length ? (
          <ul className="flex flex-wrap gap-1.5">{matched.map((k) => <Chip key={k} tone="matched">{k}</Chip>)}</ul>
        ) : (
          <p className="text-sm text-ink-2">None yet.</p>
        )}
      </div>
      <div className="space-y-1.5">
        <p className="text-sm text-ink">
          Not found in your résumé ({missing.length}) <span className="text-ink-2">(add only what is true for you)</span>
        </p>
        {missing.length ? (
          <ul className="flex flex-wrap gap-1.5">{missing.map((k) => <Chip key={k} tone="missing">{k}</Chip>)}</ul>
        ) : (
          <p className="text-sm text-ink-2">Nothing missing.</p>
        )}
      </div>
    </section>
  );
};

const TRUE_NOTE = 'Only accept wording that is true for you. It applies to this job only.';

// One fill-in inside the sentence. Its value replaces the whole [token].
const PlaceholderInput = ({ part, value, onChange, onEnter, describedBy }) => (
  <input
    type="text"
    inputMode="text"
    autoComplete="off"
    spellCheck={false}
    value={value}
    placeholder={part.label}
    aria-label={`Your figure for ${part.label}`}
    aria-describedby={describedBy}
    maxLength={MAX_PLACEHOLDER_VALUE}
    onChange={(e) => onChange(cleanPlaceholderValue(e.target.value))}
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); } }}
    style={{ width: `${Math.min(Math.max(value.length, part.label.length, 3) + 3, 22)}ch` }}
    className="mx-0.5 inline-block h-8 rounded-md border border-info-line bg-canvas px-1.5 align-baseline text-sm font-medium text-ink placeholder:font-normal placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus"
  />
);

// One suggested rewrite: original vs suggestion, the reason, and Accept / Dismiss.
// A suggestion with a [placeholder] shows the bullet with a small input in place
// of each token: typing replaces the whole token, brackets included. Accept stays
// disabled until every one is filled, or "Use without a number" removes them.
// Free editing is always possible; accepted wording never contains brackets.
export const SuggestionCard = ({ suggestion, onAccept, onDismiss, busy = false }) => {
  const parts = useMemo(() => splitPlaceholders(suggestion.suggestion), [suggestion.suggestion]);
  const slots = parts.filter((p) => 'slot' in p);
  const dropped = useMemo(() => dropPlaceholders(suggestion.suggestion), [suggestion.suggestion]);
  const [values, setValues] = useState(() => slots.map(() => ''));
  // fill: inline inputs; plain: "Use without a number"; edit: free text.
  const [mode, setMode] = useState(slots.length ? 'fill' : 'edit');
  const [draft, setDraft] = useState(suggestion.suggestion);
  const uid = useId();
  const hintId = `${uid}-hint`;

  const filled = fillPlaceholders(parts, values);
  const text = mode === 'edit' ? draft : mode === 'plain' ? dropped.text : filled;
  const problem = draftProblem(text, suggestion.original);
  const open = mode === 'fill' ? slots.filter((p) => !cleanPlaceholderValue(values[p.slot]).trim()) : [];
  const marks = mode === 'edit' ? findPlaceholders(draft) : [];
  const accept = () => { if (!problem && !busy) onAccept?.(suggestion, text); };
  const startEditing = () => { setDraft(text); setMode('edit'); };

  let hint;
  if (mode === 'fill' && open.length) {
    hint = (
      <>
        <span className="font-semibold">Number required. </span>
        Fill in {open.map((p) => p.label).join(', ')} with your real figure
        {dropped.ok ? ', or use the bullet without a number.' : '. This one does not read well without it: fill it in, or edit the text.'}
      </>
    );
  } else if (marks.length) {
    hint = <><span className="font-semibold">Number required. </span>{problem}</>;
  } else {
    hint = problem || TRUE_NOTE;
  }
  const warn = Boolean(problem);

  return (
    <li className="space-y-3 rounded-lg border border-hairline bg-surface-2 p-3 sm:p-4">
      <div className="text-xs font-semibold text-ink-2">{bulletLabel(suggestion)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="text-xs font-semibold text-ink-2">Current bullet</div>
          <p className="mt-1 text-sm leading-relaxed text-ink break-words">{suggestion.original}</p>
        </div>
        <div>
          <div className="text-xs font-semibold text-ink-2">Suggestion</div>
          <p className="mt-1 text-sm leading-relaxed text-ink break-words">{suggestion.suggestion}</p>
        </div>
      </div>
      {suggestion.reason && (
        <p className="text-sm text-ink-2"><span className="font-medium text-ink">Why: </span>{suggestion.reason}</p>
      )}

      {mode === 'edit' ? (
        <div>
          <label htmlFor={`${uid}-draft`} className="mb-1 block text-sm font-medium text-ink">
            Edit before accepting
          </label>
          <textarea
            id={`${uid}-draft`}
            className={TEXTAREA}
            value={draft}
            maxLength={MAX_OVERRIDE_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            aria-describedby={hintId}
            aria-invalid={warn}
          />
        </div>
      ) : (
        <div role="group" aria-labelledby={`${uid}-yours`}>
          <div id={`${uid}-yours`} className="mb-1 text-sm font-medium text-ink">
            {mode === 'fill' ? 'Your bullet: fill in the figure' : 'Your bullet, without a number'}
          </div>
          <p className="rounded-lg border border-hairline-strong bg-surface px-3 py-2 text-sm leading-8 text-ink break-words">
            {mode === 'plain'
              ? dropped.text
              : parts.map((p, i) => ('slot' in p ? (
                <PlaceholderInput
                  key={i}
                  part={p}
                  value={values[p.slot] || ''}
                  describedBy={hintId}
                  onEnter={accept}
                  onChange={(v) => setValues((list) => list.map((x, j) => (j === p.slot ? v : x)))}
                />
              ) : <span key={i}>{p.text}</span>))}
          </p>
        </div>
      )}
      <p id={hintId} className={`text-sm leading-relaxed ${warn ? 'text-warning' : 'text-ink-2'}`}>{hint}</p>

      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" disabled={warn} loading={busy} onClick={accept}>
          Accept
        </Button>
        {mode === 'fill' && dropped.ok && (
          <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setMode('plain')}>
            Use without a number
          </Button>
        )}
        {mode === 'plain' && (
          <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setMode('fill')}>
            Add the number back
          </Button>
        )}
        {mode !== 'edit' && (
          <Button variant="ghost" className="min-h-11" disabled={busy} onClick={startEditing}>
            Edit text
          </Button>
        )}
        {mode === 'edit' && slots.length > 0 && (
          <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => setMode('fill')}>
            Discard edits
          </Button>
        )}
        <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => onDismiss?.(suggestion)}>
          Dismiss
        </Button>
      </div>
    </li>
  );
};

export const AcceptedList = ({ overrides, onUndo, busyKey = '' }) => {
  const list = overrides || [];
  if (!list.length) return null;
  return (
    <section aria-labelledby="ats-accepted" className="space-y-2">
      <SectionHeading id="ats-accepted">Accepted for this job ({list.length})</SectionHeading>
      <ul className="space-y-2">
        {list.map((o) => (
          <li key={bulletKey(o)} className="flex flex-col gap-2 rounded-lg border border-hairline bg-surface-2 p-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-ink-2">{bulletLabel(o)}</div>
              <p className="mt-1 text-sm leading-relaxed text-ink break-words">{o.text}</p>
              {o.original && <p className="mt-1 text-xs leading-relaxed text-ink-2 break-words">Replaces: {o.original}</p>}
              {o.stale && (
                <p className="mt-1 text-xs font-medium text-warning">
                  Not applied: your master résumé changed after you accepted this. Undo it and ask for new suggestions.
                </p>
              )}
              {!o.stale && findPlaceholders(o.text).length > 0 && (
                <p className="mt-1 text-xs font-medium text-warning">
                  Number required: replace {findPlaceholders(o.text).join(', ')} before you can export.
                </p>
              )}
            </div>
            <Button
              variant="secondary"
              className="min-h-11 shrink-0"
              loading={busyKey === bulletKey(o)}
              onClick={() => onUndo?.(o)}
              aria-label={`Undo accepted rewrite for ${bulletLabel(o)}`}
            >
              Undo
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
};

// ATS panel for one job. Mount with <AtsPanel jobId={job.id} onChanged={refreshJob} />.
// `initialReport` / `initialOverrides` / `initialSuggestions` are optional preloaded
// data (used by tests); when `initialReport` is given the first fetch is skipped.
const AtsPanel = ({ jobId, onChanged, initialReport = null, initialOverrides = null, initialSuggestions = null }) => {
  const [report, setReport] = useState(initialReport);
  const [overrides, setOverrides] = useState(initialOverrides || []);
  const [suggestions, setSuggestions] = useState(initialSuggestions);
  const [loading, setLoading] = useState(!initialReport);
  const [error, setError] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const [busyKey, setBusyKey] = useState('');

  const loadReport = useCallback(
    () => api(`/api/jobs/${jobId}/ats`).then((data) => { setReport(data); setError(''); }),
    [jobId],
  );

  useEffect(() => {
    if (initialReport) return undefined;
    let live = true;
    Promise.all([api(`/api/jobs/${jobId}/ats`), api(`/api/jobs/${jobId}/resume-overrides`)])
      .then(([rep, ov]) => {
        if (!live) return;
        setReport(rep);
        setOverrides(ov?.overrides || []);
        setError('');
      })
      .catch((e) => { if (live) setError(errorMessage(e, 'Could not run the ATS check.')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [jobId, initialReport]);

  const saveOverride = async (item, text) => {
    setBusyKey(bulletKey(item));
    try {
      const res = await api(`/api/jobs/${jobId}/resume-overrides`, {
        method: 'PUT',
        body: JSON.stringify({
          overrides: [{ experience_index: item.experience_index, bullet_index: item.bullet_index, text }],
        }),
      });
      setOverrides(res?.overrides || []);
      await loadReport().catch(() => {});
      onChanged?.();
      return true;
    } catch (e) {
      toast(errorMessage(e, 'Could not save the change.'));
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const accept = async (suggestion, draft) => {
    if (draftProblem(draft, suggestion.original)) return;
    const ok = await saveOverride(suggestion, draft);
    if (ok) toast('Accepted for this job. Your master résumé is unchanged.', 'success');
  };

  const dismiss = (suggestion) =>
    setSuggestions((list) => (list || []).filter((s) => bulletKey(s) !== bulletKey(suggestion)));

  const undo = (override) => saveOverride(override, '');

  const suggest = async () => {
    setSuggesting(true);
    setSuggestError('');
    try {
      const res = await api(`/api/jobs/${jobId}/resume-suggestions`, { method: 'POST' });
      setSuggestions(res?.suggestions || []);
    } catch (e) {
      setSuggestError(errorMessage(e, 'Could not get suggestions.'));
    } finally {
      setSuggesting(false);
    }
  };

  const pending = pendingSuggestions(suggestions, overrides);
  const blocking = blockingOverrides(overrides);
  const todo = report?.suggestions || [];

  return (
    <section aria-labelledby="ats-panel-title" className="space-y-6 rounded-xl border border-hairline bg-surface p-4 sm:p-5">
      <div>
        <h3 id="ats-panel-title" className="text-base font-semibold text-ink">ATS check</h3>
        <p className="mt-0.5 text-sm text-ink-2">
          Compares your résumé for this job with the posting and checks the .docx layout. The check itself uses no AI.
        </p>
      </div>

      {error && <InlineError>{error}</InlineError>}
      {!report && loading && <p className="text-sm text-ink-2" role="status">Running the ATS check…</p>}

      {report && (
        <>
          <ScoreSummary report={report} />
          <KeywordCoverage coverage={report.keyword_coverage} />
          {todo.length > 0 && (
            <section aria-labelledby="ats-todo" className="space-y-2">
              <SectionHeading id="ats-todo">What to fix</SectionHeading>
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink">
                {todo.map((s) => <li key={s} className="break-words">{s}</li>)}
              </ul>
            </section>
          )}
          <CheckList id="ats-format" title="Formatting" checks={report.format_checks} />
          <CheckList id="ats-sections" title="Sections" checks={report.section_checks} />
        </>
      )}

      <section aria-labelledby="ats-bullets" className="space-y-3">
        <SectionHeading id="ats-bullets">Stronger bullets</SectionHeading>
        <p className="text-sm text-ink-2">
          AI proposes rewordings of bullets you already have. It may not add facts or numbers. Where a number is the
          point of the bullet, it leaves a blank for you to fill in with your real figure, or you can use the bullet
          without one. Nothing changes until you accept it, and accepted wording applies to this job only.
        </p>
        <Button className="min-h-11" onClick={suggest} loading={suggesting}>
          {suggesting ? 'Thinking…' : suggestions ? 'Suggest again' : 'Suggest stronger bullets'}
        </Button>
        {suggestError && <InlineError>{suggestError}</InlineError>}
        {suggestions && pending.length === 0 && !suggesting && !suggestError && (
          <p className="text-sm text-ink-2" role="status">No suggestions left to review.</p>
        )}
        {pending.length > 0 && (
          <ul className="space-y-3" aria-label="Suggested rewrites">
            {pending.map((s) => (
              <SuggestionCard
                key={`${bulletKey(s)}:${s.suggestion}`}
                suggestion={s}
                busy={busyKey === bulletKey(s)}
                onAccept={accept}
                onDismiss={dismiss}
              />
            ))}
          </ul>
        )}
      </section>

      <AcceptedList overrides={overrides} onUndo={undo} busyKey={busyKey} />

      <section aria-labelledby="ats-export" className="space-y-2">
        <SectionHeading id="ats-export">Export</SectionHeading>
        {blocking.length > 0 ? (
          <div role="alert" className="rounded-lg border border-warning-line bg-warning-soft px-3 py-2 text-sm text-warning">
            <p className="font-medium">Export is blocked until these bullets have a real number:</p>
            <ul className="mt-1 list-disc pl-5">
              {blocking.map((o) => (
                <li key={bulletKey(o)} className="break-words">{bulletLabel(o)}: {findPlaceholders(o.text).join(', ')}</li>
              ))}
            </ul>
          </div>
        ) : (
          <a
            href={`${API_BASE}/api/jobs/${jobId}/ats-resume.docx`}
            download
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-hairline-strong bg-surface-2 px-4 text-sm font-medium text-ink transition-colors hover:border-info focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Download résumé (.docx)
          </a>
        )}
        <p className="text-xs text-ink-2">
          Saved as First_Last_Resume.docx with your accepted wording and the tailored summary, if you ran Tailor résumé.
        </p>
      </section>

      <Attribution text={report?.attribution} />
    </section>
  );
};

export default AtsPanel;

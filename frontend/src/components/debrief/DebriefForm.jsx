import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { Button } from '../ui';
import FieldHint from '../FieldHint';
import {
  DEBRIEF_LIMITS, RATING_LABELS, STAGES, draftChars, draftPayload, emptyQuestion, maxInterviewDate, validateDraft,
} from '../../debriefs';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const CONTROL = `w-full rounded-lg bg-surface-2 border border-hairline-strong px-3 text-sm text-ink placeholder:text-ink-muted focus:border-info transition ${FOCUS}`;
const LABEL = 'block text-sm font-medium text-ink';
const RATINGS = [1, 2, 3, 4, 5];

/**
 * The debrief form: date and stage, the questions asked (each with an optional
 * answer), how they answered overall, a 1-5 rating and what they would do
 * differently. Errors show after the first Save; the server validates again.
 */
export default function DebriefForm({ initial, heading, submitLabel = 'Save debrief', saving = false, serverError = '', onSubmit, onCancel }) {
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const uid = useId();
  const dateRef = useRef(null);
  const questionRefs = useRef({});
  const focusKey = useRef(null);

  useEffect(() => { dateRef.current?.focus(); }, []);
  // A row just added (or the row after a removed one) takes the focus.
  useEffect(() => {
    if (focusKey.current) questionRefs.current[focusKey.current]?.focus();
    focusKey.current = null;
  }, [draft.questions]);

  const errors = tried ? validateDraft(draft) : {};
  const chars = draftChars(draft);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setQuestion = (key, patch) => setDraft((d) => ({ ...d, questions: d.questions.map((q) => (q.key === key ? { ...q, ...patch } : q)) }));
  const addQuestion = () => {
    const q = emptyQuestion();
    focusKey.current = q.key;
    setDraft((d) => ({ ...d, questions: [...d.questions, q] }));
  };
  const removeQuestion = (index) => {
    const rest = draft.questions.filter((_, i) => i !== index);
    focusKey.current = (rest[index] || rest[index - 1])?.key ?? null;
    set({ questions: rest });
  };

  const submit = (e) => {
    e.preventDefault();
    setTried(true);
    const problems = validateDraft(draft);
    if (problems.date) { dateRef.current?.focus(); return; }
    if (problems.questions) { questionRefs.current[draft.questions[0]?.key]?.focus(); return; }
    if (problems.total) return;
    onSubmit?.(draftPayload(draft));
  };

  const id = (name) => `${uid}-${name}`;
  return (
    <form onSubmit={submit} noValidate aria-labelledby={id('title')} className="max-w-4xl rounded-xl border border-hairline-strong bg-surface p-4 sm:p-6 space-y-6">
      <h3 id={id('title')} className="text-base font-semibold text-ink">{heading}</h3>

      {serverError && (
        <p role="alert" className="flex items-start gap-2 p-3 rounded-lg border border-danger-line bg-danger-soft text-sm text-danger">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {serverError}
        </p>
      )}

      <div className="flex flex-wrap gap-4">
        <div>
          <label htmlFor={id('date')} className={LABEL}>Interview date</label>
          <input
            ref={dateRef}
            id={id('date')}
            type="date"
            required
            value={draft.interview_date}
            max={maxInterviewDate()}
            onChange={(e) => set({ interview_date: e.target.value })}
            aria-invalid={errors.date ? true : undefined}
            aria-describedby={errors.date ? id('date-error') : undefined}
            className={`${CONTROL} mt-1.5 h-11 sm:h-10 w-auto`}
          />
          {errors.date && <FieldHint id={id('date-error')} tone="error" className="mt-1.5">{errors.date}</FieldHint>}
        </div>
        <div className="min-w-44">
          <label htmlFor={id('stage')} className={LABEL}>Stage</label>
          <div className="relative mt-1.5">
            <select
              id={id('stage')}
              value={draft.stage}
              onChange={(e) => set({ stage: e.target.value })}
              className={`${CONTROL} h-11 sm:h-10 pr-9 appearance-none`}
            >
              {STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-2 pointer-events-none" />
          </div>
        </div>
      </div>

      <fieldset aria-describedby={id('questions-hint')}>
        <legend className={LABEL}>Questions you were asked</legend>
        <FieldHint id={id('questions-hint')} className="mt-1">
          One per row. Add how you answered where you remember it: feedback on an answer needs the answer.
        </FieldHint>
        <ol className="mt-3 space-y-3">
          {draft.questions.map((q, i) => (
            <li key={q.key} className="rounded-lg bg-surface-2 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={id(`q-${q.key}`)} className="text-sm font-medium text-ink">Question {i + 1}</label>
                {draft.questions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeQuestion(i)}
                    aria-label={`Remove question ${i + 1}`}
                    className={`-my-1 w-9 h-9 inline-flex items-center justify-center rounded-lg text-ink-2 hover:text-danger hover:bg-danger-soft transition-colors ${FOCUS}`}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
              <input
                ref={(el) => { questionRefs.current[q.key] = el; }}
                id={id(`q-${q.key}`)}
                value={q.question}
                maxLength={DEBRIEF_LIMITS.question}
                onChange={(e) => setQuestion(q.key, { question: e.target.value })}
                placeholder="Tell me about an incident you led."
                aria-invalid={errors.questions ? true : undefined}
                className={`${CONTROL} mt-1.5 h-11 sm:h-10`}
              />
              <label htmlFor={id(`a-${q.key}`)} className="mt-3 block text-sm text-ink-2">How you answered (optional)</label>
              <textarea
                id={id(`a-${q.key}`)}
                rows={2}
                value={q.answer}
                maxLength={DEBRIEF_LIMITS.answer}
                onChange={(e) => setQuestion(q.key, { answer: e.target.value })}
                className={`${CONTROL} mt-1.5 py-2 leading-relaxed resize-y`}
              />
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" className="min-h-11 sm:min-h-9" onClick={addQuestion} disabled={draft.questions.length >= DEBRIEF_LIMITS.questions}>
            <Plus size={15} aria-hidden="true" /> Add a question
          </Button>
          {draft.questions.length >= DEBRIEF_LIMITS.questions && (
            <span className="text-sm text-ink-2">That is the most: {DEBRIEF_LIMITS.questions} questions.</span>
          )}
        </div>
        {errors.questions && <FieldHint tone="error" role="alert" className="mt-2">{errors.questions}</FieldHint>}
      </fieldset>

      <div>
        <label htmlFor={id('notes')} className={LABEL}>How you answered overall (optional)</label>
        <FieldHint id={id('notes-hint')} className="mt-1">Handy when you do not remember each answer.</FieldHint>
        <textarea
          id={id('notes')}
          rows={3}
          value={draft.answer_notes}
          maxLength={DEBRIEF_LIMITS.notes}
          onChange={(e) => set({ answer_notes: e.target.value })}
          aria-describedby={id('notes-hint')}
          className={`${CONTROL} mt-1.5 py-2 leading-relaxed resize-y`}
        />
      </div>

      <fieldset>
        <legend className={LABEL}>How it went</legend>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {RATINGS.map((n) => (
            <label
              key={n}
              className="relative inline-flex flex-col items-center justify-center min-w-[5.5rem] h-14 px-2 rounded-lg border border-hairline-strong bg-surface-2 cursor-pointer text-ink-2 hover:text-ink hover:border-ink-muted has-checked:bg-info-soft has-checked:border-info-line has-checked:text-ink has-focus-visible:ring-2 has-focus-visible:ring-focus transition-colors"
            >
              <input
                type="radio"
                name={id('rating')}
                value={n}
                checked={draft.rating === n}
                onChange={() => set({ rating: n })}
                className="sr-only"
              />
              <span className="text-base font-semibold tabular-nums">{n}</span>
              <span className="text-sm leading-tight">{RATING_LABELS[n]}</span>
            </label>
          ))}
          {draft.rating != null && (
            <Button type="button" variant="ghost" className="min-h-11 sm:min-h-9" onClick={() => set({ rating: null })}>Clear rating</Button>
          )}
        </div>
      </fieldset>

      <div>
        <label htmlFor={id('differently')} className={LABEL}>What you would do differently (optional)</label>
        <textarea
          id={id('differently')}
          rows={3}
          value={draft.do_differently}
          maxLength={DEBRIEF_LIMITS.differently}
          onChange={(e) => set({ do_differently: e.target.value })}
          className={`${CONTROL} mt-1.5 py-2 leading-relaxed resize-y`}
        />
      </div>

      {(chars > DEBRIEF_LIMITS.total * 0.8 || errors.total) && (
        <FieldHint tone={errors.total || chars > DEBRIEF_LIMITS.total ? 'error' : 'warning'} role={errors.total ? 'alert' : undefined}>
          {errors.total || `${chars.toLocaleString('en-US')} of ${DEBRIEF_LIMITS.total.toLocaleString('en-US')} characters used.`}
        </FieldHint>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button type="submit" className="min-h-11" loading={saving}>{submitLabel}</Button>
        <Button type="button" variant="ghost" className="min-h-11" onClick={onCancel} disabled={saving}>Cancel</Button>
      </div>
    </form>
  );
}

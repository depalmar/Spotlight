import { useEffect, useId, useRef, useState } from 'react';
import { Copy, Lightbulb, Loader2, RotateCcw, Send, X } from 'lucide-react';
import { api, toast } from '../../lib';
import { toastError } from '../../errors';
import { Button } from '../ui';
import FieldHint from '../FieldHint';
import { negotiationPrefill, offerPayload } from '../../compensation';
import {
  MAX_TURNS, clearSession, historyForApi, loadSession, saveSession, turnsTaken,
} from '../../negotiationStorage';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const INPUT = `w-full h-11 sm:h-9 px-3 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:border-info ${FOCUS}`;
const LABEL = 'block text-sm font-medium text-ink-soft mb-1.5';

function OfferField({ label, hint, ...props }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} className={INPUT} {...props} />
      <FieldHint id={`${id}-hint`} className="mt-1.5">{hint}</FieldHint>
    </div>
  );
}

function Coaching({ coaching }) {
  return (
    <div className="rounded-lg border border-success-line bg-success-soft px-4 py-3 text-sm">
      <p className="flex items-center gap-1.5 font-semibold text-ink mb-2">
        <Lightbulb size={14} aria-hidden="true" className="text-success" /> Coaching
      </p>
      <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
        <dt className="text-ink-2">What worked</dt><dd className="text-ink-soft">{coaching.worked}</dd>
        <dt className="text-ink-2">What to try</dt><dd className="text-ink-soft">{coaching.try}</dd>
        <dt className="text-ink-2">Say this</dt><dd className="text-ink font-medium">“{coaching.script}”</dd>
      </dl>
    </div>
  );
}

function Transcript({ messages }) {
  return (
    <ol className="space-y-4" aria-label="Practice conversation">
      {messages.map((m, i) => (
        <li key={i} className="space-y-3">
          {m.role === 'assistant' && m.coaching && <Coaching coaching={m.coaching} />}
          <div className={m.role === 'user' ? 'flex justify-end' : 'flex'}>
            <div className={`max-w-[min(42rem,92%)] rounded-xl px-4 py-3 ${m.role === 'user' ? 'bg-info-soft border border-info-line' : 'bg-surface-2 border border-hairline'}`}>
              <p className="text-xs font-semibold text-ink-2 mb-1">{m.role === 'user' ? 'You' : 'Recruiter'}</p>
              <p className="text-ink whitespace-pre-wrap break-words">{m.content}</p>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Summary({ summary }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary.counter_script);
      toast('Copied the counter-offer script.', 'success');
    } catch {
      toast('Could not copy. Select the text and copy it instead.');
    }
  };
  return (
    <section aria-label="Summary" className="pt-5 border-t border-hairline space-y-4">
      <h3 className="text-base font-semibold text-ink">Summary</h3>
      <p className="text-ink-soft max-w-[70ch]">{summary.overall}</p>
      <div className="grid gap-5 md:grid-cols-2">
        {summary.strengths?.length > 0 && (
          <div>
            <h4 className="text-sm font-semibold text-ink-soft mb-1.5">What went well</h4>
            <ul className="list-disc ml-5 space-y-1 text-sm text-ink-soft marker:text-ink-muted">{summary.strengths.map((s) => <li key={s}>{s}</li>)}</ul>
          </div>
        )}
        <div>
          <h4 className="text-sm font-semibold text-ink-soft mb-1.5">What to work on</h4>
          <ul className="list-disc ml-5 space-y-1 text-sm text-ink-soft marker:text-ink-muted">{summary.improve.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <h4 className="text-sm font-semibold text-ink-soft">Your counter-offer script</h4>
          <Button variant="ghost" size="sm" className="ml-auto min-h-11 sm:min-h-8" onClick={copy}>
            <Copy size={14} aria-hidden="true" /> Copy
          </Button>
        </div>
        <p className="rounded-lg border border-hairline bg-canvas px-4 py-3 text-ink whitespace-pre-wrap max-w-[75ch]">{summary.counter_script}</p>
      </div>
    </section>
  );
}

/**
 * Salary negotiation practice for one job. The AI plays the recruiter for up
 * to 8 turns and coaches after each reply; the last session is kept in this
 * browser (negotiationStorage), never on the server.
 */
export default function NegotiationPractice({ job, onClose }) {
  const headingId = useId();
  const headingRef = useRef(null);
  const alive = useRef(true);
  const [session, setSession] = useState(() => loadSession(job.id));
  const [form, setForm] = useState(() => session?.offer || negotiationPrefill(job, null));
  const [prefilled, setPrefilled] = useState(() => !session && negotiationPrefill(job, null).prefilled);
  const [formError, setFormError] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    alive.current = true;
    headingRef.current?.focus();
    return () => { alive.current = false; };
  }, []);

  // A new session can use the saved AI target (Settings › Compensation targets).
  useEffect(() => {
    if (session) return undefined;
    let cancelled = false;
    api(`/api/compensation?job_id=${encodeURIComponent(job.id)}`)
      .then((comp) => {
        if (cancelled || !comp?.estimate) return;
        const fromPosting = negotiationPrefill(job, null).target_base;
        const fromEstimate = negotiationPrefill(job, comp).target_base;
        // Only replace the posting-based guess, never something the user typed.
        setForm((f) => (f.target_base === fromPosting ? { ...f, target_base: fromEstimate } : f));
        setPrefilled(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per job
  }, [job.id]);

  const persist = (next) => {
    setSession(next);
    saveSession(job.id, next);
  };

  const turn = async (messages, end = false) => {
    const checked = offerPayload(session?.offer || form);
    if (checked.error) { setFormError(checked.error); return false; }
    setBusy(true);
    try {
      const res = await api(`/api/jobs/${job.id}/negotiation-practice`, {
        method: 'POST',
        body: JSON.stringify({ history: historyForApi(messages), offer: checked.offer, end }),
      });
      if (!alive.current) return false;
      const reply = { role: 'assistant', content: res.recruiter, ...(res.coaching ? { coaching: res.coaching } : {}) };
      persist({
        offer: session?.offer || form,
        messages: [...messages, reply],
        summary: res.summary || null,
        finished: Boolean(res.finished),
      });
      return true;
    } catch (e) {
      if (alive.current) toastError('The practice could not continue', e);
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const start = async (e) => {
    e.preventDefault();
    const checked = offerPayload(form);
    if (checked.error) { setFormError(checked.error); return; }
    setFormError('');
    await turn([]);
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || busy || !session) return;
    const messages = [...session.messages, { role: 'user', content: text }];
    setSession({ ...session, messages });  // show it at once; restored below if the call fails
    setDraft('');
    const ok = await turn(messages);
    if (!ok && alive.current) {
      setSession(session);
      setDraft(text);
    }
  };

  const endNow = async () => {
    if (!session || busy) return;
    await turn(session.messages, true);
  };

  const startOver = () => {
    clearSession(job.id);
    setSession(null);
    setForm(session?.offer || negotiationPrefill(job, null));
    setDraft('');
  };

  const taken = turnsTaken(session?.messages);
  const lastIsRecruiter = session?.messages?.at(-1)?.role === 'assistant';

  return (
    <section aria-labelledby={headingId} className="p-5 sm:p-6 bg-surface border border-hairline rounded-xl space-y-5">
      <div>
        <div className="flex items-start gap-3">
          <h2 id={headingId} ref={headingRef} tabIndex={-1} className={`flex-1 min-w-0 text-lg font-semibold text-ink rounded-sm ${FOCUS}`}>Negotiation practice</h2>
          <div className="flex gap-1 shrink-0 -mt-1">
          {session && (
            <Button variant="ghost" className="min-h-11 sm:min-h-9 min-w-11" onClick={startOver} disabled={busy} aria-label="Start over">
              <RotateCcw size={15} aria-hidden="true" /> <span aria-hidden="true" className="hidden sm:inline">Start over</span>
            </Button>
          )}
          <button type="button" onClick={onClose} aria-label="Close negotiation practice" className={`inline-flex items-center justify-center w-11 h-11 sm:w-9 sm:h-9 rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 ${FOCUS}`}>
            <X size={18} aria-hidden="true" />
          </button>
          </div>
        </div>
        <p className="mt-1 text-sm text-ink-2 max-w-[70ch]">
          Practice asking for more before the real call. The AI plays the recruiter for up to {MAX_TURNS} turns and coaches you after each reply. Nothing is saved on the server; your last session stays in this browser.
        </p>
      </div>

      {!session ? (
        <form onSubmit={start} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <OfferField label="Base salary offered ($)" inputMode="numeric" value={form.base} required
              onChange={(e) => setForm({ ...form, base: e.target.value })} />
            <OfferField label="Bonus" placeholder="For example: 10% target" maxLength={120} value={form.bonus}
              onChange={(e) => setForm({ ...form, bonus: e.target.value })} />
            <OfferField label="Equity" placeholder="For example: 20,000 RSUs over 4 years" maxLength={160} value={form.equity}
              onChange={(e) => setForm({ ...form, equity: e.target.value })} />
            <OfferField label="Start date" type="date" value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
            <OfferField label="Your target base ($)" inputMode="numeric" value={form.target_base}
              hint="Only the coach sees it; the recruiter does not."
              onChange={(e) => setForm({ ...form, target_base: e.target.value })} />
          </div>
          {prefilled && <FieldHint>Prefilled from the posting’s pay range{form.target_base ? ' and your pay numbers' : ''}. Change them to match your offer.</FieldHint>}
          {formError && <FieldHint role="alert" tone="error">{formError}</FieldHint>}
          <Button type="submit" className="min-h-11" loading={busy} disabled={busy}>
            {busy ? 'Starting…' : 'Start practice'}
          </Button>
        </form>
      ) : (
        <div className="space-y-5">
          <p className="text-sm text-ink-2">
            Offer: ${Number(session.offer.base).toLocaleString('en-US')} base
            {session.offer.bonus ? ` · ${session.offer.bonus}` : ''}{session.offer.equity ? ` · ${session.offer.equity}` : ''}
            {session.offer.target_base ? ` · your target $${Number(session.offer.target_base).toLocaleString('en-US')}` : ''}
          </p>
          <Transcript messages={session.messages} />
          {busy && (
            <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" /> The recruiter is replying…
            </p>
          )}
          {session.finished && session.summary ? (
            <Summary summary={session.summary} />
          ) : (
            <form
              className="space-y-2 pt-1"
              onSubmit={(e) => { e.preventDefault(); send(); }}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label htmlFor={`${headingId}-reply`} className="text-sm font-medium text-ink-soft">Your reply</label>
                <span className="text-sm text-ink-2 tabular-nums">Turn {Math.min(taken + 1, MAX_TURNS)} of {MAX_TURNS}</span>
              </div>
              <textarea
                id={`${headingId}-reply`}
                rows={3}
                value={draft}
                maxLength={6000}
                disabled={busy || !lastIsRecruiter}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
                placeholder="What would you say to the recruiter?"
                className={`w-full px-3 py-2 rounded-lg bg-surface-2 border border-hairline-strong text-sm text-ink placeholder:text-ink-muted focus:border-info resize-y ${FOCUS}`}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy || !draft.trim() || !lastIsRecruiter}>
                  <Send size={15} aria-hidden="true" /> Send
                </Button>
                <Button type="button" variant="secondary" className="min-h-11 sm:min-h-9" onClick={endNow} disabled={busy}>
                  End and get summary
                </Button>
                <span className="text-sm text-ink-2">Ctrl+Enter sends.</span>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

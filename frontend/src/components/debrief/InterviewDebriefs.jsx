import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ChevronRight, Loader2, MoreHorizontal, Pencil, Plus, RotateCcw, Trash2, Zap, UserRoundSearch } from 'lucide-react';
import { Button } from '../ui';
import ActionMenu from '../job/ActionMenu';
import { api, formatRelative, formatLocal, toast } from '../../lib';
import { errorText, toastError } from '../../errors';
import {
  DEBRIEF_LIMITS, RATING_LABELS, debriefFocus, debriefName, draftFromDebrief, emptyDraft, lessonFocus, peekDebriefOpen, takeDebriefOpen,
} from '../../debriefs';
import DebriefForm from './DebriefForm';
import LessonStatus from './LessonStatus';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';

const summaryLine = (d) => [
  `${d.questions.length} question${d.questions.length === 1 ? '' : 's'}`,
  d.rating ? `went ${RATING_LABELS[d.rating].toLowerCase()} (${d.rating} of 5)` : 'not rated',
  d.feedback ? (d.feedback_outdated ? 'feedback outdated' : 'feedback ready') : 'no feedback yet',
].join(', ');

/**
 * "After the interview" on the job page's Interview prep tab: debriefs of
 * real interviews for this job, AI feedback on each (on request; POST), the
 * lessons from that feedback with their progress, and "Practice this", which
 * starts a mock interview focused on a debrief or one lesson.
 */
export default function InterviewDebriefs({ job, onPractice }) {
  const [debriefs, setDebriefs] = useState(null); // null = loading
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  // Opened with 'new' (Add a debrief from the prep tab header, the job's More
  // menu or Chat's Lessons learned): the form starts open.
  const [target] = useState(() => peekDebriefOpen(job.id));
  const [editing, setEditing] = useState(() => (target === 'new' ? 'new' : null)); // null | 'new' | debrief id
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState({}); // debrief id -> 'feedback' | 'delete'; lesson key -> true
  const [confirming, setConfirming] = useState(null);
  const [announce, setAnnounce] = useState('');
  // Opened from the lessons overview: that debrief is expanded and scrolled to.
  const [openIds, setOpenIds] = useState(() => (target != null && target !== 'new' ? [target] : null)); // null = only the newest
  const sectionRef = useRef(null);
  const addRef = useRef(null);
  const cardRefs = useRef({});
  const scrolled = useRef(false);

  useEffect(() => {
    let live = true;
    api(`/api/jobs/${encodeURIComponent(job.id)}/debriefs`)
      .then((rows) => { if (live) { setDebriefs(Array.isArray(rows) ? rows : []); setLoadError(''); } })
      .catch((e) => { if (live) { setLoadError(errorText('Could not load your debriefs', e)); setDebriefs((d) => d ?? []); } });
    return () => { live = false; };
  }, [job.id, reload]);

  useEffect(() => {
    if (scrolled.current || target == null || !debriefs) return;
    scrolled.current = true;
    takeDebriefOpen(job.id);
    if (target === 'new') {
      sectionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      sectionRef.current?.querySelector('form input, form textarea, form select')?.focus({ preventScroll: true });
      return;
    }
    const card = cardRefs.current[target];
    card?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    card?.querySelector('h3 button')?.focus({ preventScroll: true });
  }, [debriefs, target, job.id]);

  const list = debriefs || [];
  const isOpen = (d, i) => (openIds ? openIds.includes(d.id) : i === 0);
  const openNow = (ids) => ids ?? (list[0] ? [list[0].id] : []);
  const toggle = (d) => setOpenIds((ids) => {
    const current = openNow(ids);
    return current.includes(d.id) ? current.filter((x) => x !== d.id) : [...current, d.id];
  });
  const ensureOpen = (id) => setOpenIds((ids) => {
    const current = openNow(ids);
    return current.includes(id) ? current : [...current, id];
  });
  const replace = (updated) => setDebriefs((all) => (all || []).map((d) => (d.id === updated.id ? updated : d)));

  const save = async (payload) => {
    setSaving(true);
    setFormError('');
    try {
      if (editing === 'new') {
        const made = await api(`/api/jobs/${encodeURIComponent(job.id)}/debriefs`, { method: 'POST', body: JSON.stringify(payload) });
        setDebriefs((all) => [made, ...(all || [])].sort((a, b) => (a.interview_date < b.interview_date ? 1 : a.interview_date > b.interview_date ? -1 : b.id - a.id)));
        setOpenIds((ids) => [...(ids || []), made.id]);
        setAnnounce('Debrief saved.');
      } else {
        replace(await api(`/api/debriefs/${editing}`, { method: 'PUT', body: JSON.stringify(payload) }));
        setAnnounce('Debrief updated.');
      }
      setEditing(null);
    } catch (e) {
      setFormError(errorText('Could not save the debrief', e));
    } finally {
      setSaving(false);
    }
  };

  const cancelEdit = () => {
    const was = editing;
    setEditing(null);
    setFormError('');
    setTimeout(() => (was === 'new' ? addRef.current : cardRefs.current[was]?.querySelector('h3 button'))?.focus(), 0);
  };

  const getFeedback = async (d) => {
    setBusy((b) => ({ ...b, [d.id]: 'feedback' }));
    try {
      replace(await api(`/api/debriefs/${d.id}/feedback`, { method: 'POST' }));
      ensureOpen(d.id);
      setAnnounce('Feedback ready.');
    } catch (e) {
      toastError('Could not get feedback', e);
    } finally {
      setBusy((b) => ({ ...b, [d.id]: null }));
    }
  };

  const remove = async (d) => {
    setBusy((b) => ({ ...b, [d.id]: 'delete' }));
    try {
      await api(`/api/debriefs/${d.id}`, { method: 'DELETE' });
      setDebriefs((all) => (all || []).filter((x) => x.id !== d.id));
      setConfirming(null);
      toast(`Deleted the debrief of the ${debriefName(d)}.`, 'info');
      setTimeout(() => addRef.current?.focus(), 0);
    } catch (e) {
      toastError('Could not delete the debrief', e);
      setBusy((b) => ({ ...b, [d.id]: null }));
    }
  };

  const setLesson = async (d, lesson, status) => {
    const key = `${d.id}:${lesson.id}`;
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      replace(await api(`/api/debriefs/${d.id}/lessons/${encodeURIComponent(lesson.id)}`, { method: 'PATCH', body: JSON.stringify({ status }) }));
    } catch (e) {
      toastError('Could not save the lesson', e);
    } finally {
      setBusy((b) => ({ ...b, [key]: false }));
    }
  };

  const full = list.length >= DEBRIEF_LIMITS.perJob;
  const practiceJob = { id: job.id, title: job.title || '', company: job.company || '' };

  return (
    <section ref={sectionRef} aria-labelledby="debriefs-title" className="space-y-4 scroll-mt-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 id="debriefs-title" className="text-base font-semibold text-ink">After the interview</h2>
          <p className="mt-1 text-sm text-ink-2 leading-relaxed max-w-[65ch]">
            Note what you were asked and how it went, get feedback on your answers, then practice the weak spots.
          </p>
        </div>
        {editing !== 'new' && (
          <Button ref={addRef} className="min-h-11" onClick={() => { setFormError(''); setEditing('new'); }} disabled={full || debriefs === null}>
            <Plus size={16} aria-hidden="true" /> Add a debrief
          </Button>
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>
      {full && <p className="text-sm text-ink-2">This job has {DEBRIEF_LIMITS.perJob} debriefs, the most it can keep. Delete an old one to add another.</p>}

      {editing === 'new' && (
        <DebriefForm
          initial={emptyDraft()}
          heading="New debrief"
          saving={saving}
          serverError={formError}
          onSubmit={save}
          onCancel={cancelEdit}
        />
      )}

      {debriefs === null && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading debriefs…
        </p>
      )}
      {loadError && (
        <div role="alert" className="p-4 rounded-xl border border-danger-line bg-danger-soft text-sm">
          <p className="flex items-start gap-2 text-danger"><AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {loadError}</p>
          <Button variant="secondary" className="mt-3 min-h-11" onClick={() => setReload((n) => n + 1)}>
            <RotateCcw size={15} aria-hidden="true" /> Retry
          </Button>
        </div>
      )}
      {debriefs !== null && !loadError && list.length === 0 && editing !== 'new' && (
        <p className="p-6 text-sm text-ink-2 leading-relaxed text-center border border-dashed border-hairline rounded-xl">
          No debriefs yet. After a real interview, add one while it is fresh.
        </p>
      )}

      {list.map((d, i) => {
        const open = isOpen(d, i);
        const fb = d.feedback;
        const bodyId = `debrief-${d.id}-body`;
        const working = busy[d.id];
        return (
          <article
            key={d.id}
            ref={(el) => { cardRefs.current[d.id] = el; }}
            aria-labelledby={`debrief-${d.id}-title`}
            className="rounded-xl border border-hairline bg-surface scroll-mt-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 sm:p-4">
              <h3 id={`debrief-${d.id}-title`} className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => toggle(d)}
                  aria-expanded={open}
                  aria-controls={bodyId}
                  className={`w-full flex items-start gap-2 text-left rounded-lg p-1 -m-1 ${FOCUS}`}
                >
                  <ChevronRight size={18} aria-hidden="true" className={`mt-0.5 shrink-0 text-ink-2 transition-transform ${open ? 'rotate-90' : ''}`} />
                  <span className="min-w-0">
                    <span className="block text-base font-semibold text-ink">{debriefName(d)}</span>
                    <span className="block mt-0.5 text-sm font-normal text-ink-2">{summaryLine(d)}</span>
                  </span>
                </button>
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {onPractice && (
                  <Button variant="secondary" className="min-h-11 sm:min-h-9" onClick={() => onPractice(practiceJob, debriefFocus(d))} aria-label={`Practice this: ${debriefName(d)}`}>
                    <UserRoundSearch size={15} aria-hidden="true" /> Practice this
                  </Button>
                )}
                <ActionMenu
                  portal
                  triggerLabel={`Actions for the ${debriefName(d)}`}
                  triggerContent={<MoreHorizontal size={16} aria-hidden="true" />}
                  triggerClassName={`w-11 h-11 sm:w-9 sm:h-9 inline-flex items-center justify-center rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS}`}
                  items={[
                    { key: 'edit', label: 'Edit', icon: Pencil, onSelect: () => { setFormError(''); setEditing(d.id); ensureOpen(d.id); } },
                    { key: 'delete', label: 'Delete', icon: Trash2, destructive: true, onSelect: () => setConfirming(d.id) },
                  ]}
                />
              </div>
            </div>

            {confirming === d.id && (
              <div role="alert" className="mx-3 sm:mx-4 mb-3 sm:mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg border border-danger-line bg-danger-soft text-sm">
                <span className="text-ink">Delete this debrief and its feedback? This cannot be undone.</span>
                <span className="flex gap-2 ml-auto">
                  <Button variant="secondary" className="min-h-11 sm:min-h-9" autoFocus onClick={() => setConfirming(null)}>Keep it</Button>
                  <Button variant="danger" className="min-h-11 sm:min-h-9" loading={working === 'delete'} onClick={() => remove(d)}>Delete</Button>
                </span>
              </div>
            )}

            {editing === d.id ? (
              <div className="border-t border-hairline p-3 sm:p-4">
                <DebriefForm
                  initial={draftFromDebrief(d)}
                  heading="Edit debrief"
                  submitLabel="Save changes"
                  saving={saving}
                  serverError={formError}
                  onSubmit={save}
                  onCancel={cancelEdit}
                />
              </div>
            ) : (
              <div id={bodyId} hidden={!open} className="border-t border-hairline p-4 sm:p-5 space-y-6">
                <ol className="space-y-5">
                  {d.questions.map((q, qi) => {
                    const fq = fb?.questions?.find((x) => x.number === qi + 1);
                    return (
                      // Wide screens: the question and answer on the left, the feedback beside them.
                      <li key={qi} className={`grid gap-x-8 gap-y-2 items-start ${fq ? 'xl:grid-cols-2' : ''}`}>
                        <div className="min-w-0 max-w-[75ch] space-y-2">
                          <p className="text-base font-medium text-ink leading-relaxed">
                            <span className="mr-2 text-ink-2 tabular-nums">{qi + 1}.</span>{q.question}
                          </p>
                          {q.answer
                            ? <p className="text-sm text-ink-soft leading-relaxed whitespace-pre-wrap"><span className="font-medium text-ink-2">Your answer: </span>{q.answer}</p>
                            : <p className="text-sm text-ink-2">No answer noted.</p>}
                        </div>
                        {fq && (
                          <div className="min-w-0 max-w-[75ch] rounded-lg bg-surface-2 p-3 sm:p-4 text-sm leading-relaxed space-y-2">
                            <p className="font-medium text-ink">A strong answer covers</p>
                            <ul className="list-disc pl-5 space-y-1 text-ink-soft marker:text-ink-muted">
                              {fq.strong_answer.map((point) => <li key={point}>{point}</li>)}
                            </ul>
                            {fq.feedback && <p className="text-ink-soft"><span className="font-medium text-ink">On your answer: </span>{fq.feedback}</p>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>

                {(d.answer_notes || d.do_differently) && (
                  <dl className="grid gap-4 md:grid-cols-2 text-sm">
                    {d.answer_notes && (
                      <div>
                        <dt className="font-medium text-ink-2">How you answered overall</dt>
                        <dd className="mt-1 text-ink-soft leading-relaxed whitespace-pre-wrap">{d.answer_notes}</dd>
                      </div>
                    )}
                    {d.do_differently && (
                      <div>
                        <dt className="font-medium text-ink-2">What you would do differently</dt>
                        <dd className="mt-1 text-ink-soft leading-relaxed whitespace-pre-wrap">{d.do_differently}</dd>
                      </div>
                    )}
                  </dl>
                )}

                {fb ? (
                  <div className="space-y-3 pt-1">
                    {fb.overall_feedback && <p className="text-sm text-ink-soft leading-relaxed max-w-[80ch]"><span className="font-medium text-ink">Overall: </span>{fb.overall_feedback}</p>}
                    <h4 className="text-sm font-semibold text-ink">Lessons</h4>
                    <ul className="divide-y divide-hairline border-y border-hairline">
                      {fb.lessons.map((lesson) => (
                        <li key={lesson.id} className="py-3 flex flex-col lg:flex-row lg:items-center gap-x-4 gap-y-2">
                          <p className={`flex-1 min-w-0 text-base leading-relaxed ${lesson.status === 'practiced' ? 'text-ink-2' : 'text-ink'}`}>{lesson.text}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            <LessonStatus status={lesson.status} lesson={lesson.text} busy={!!busy[`${d.id}:${lesson.id}`]} onChange={(s) => setLesson(d, lesson, s)} />
                            {onPractice && (
                              <Button variant="ghost" className="min-h-11 sm:min-h-9" onClick={() => onPractice(practiceJob, lessonFocus(d, lesson.id))} aria-label={`Practice this: ${lesson.text}`}>
                                <UserRoundSearch size={15} aria-hidden="true" /> Practice this
                              </Button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-2">
                      {fb.generated_at && <span>Feedback from <time dateTime={fb.generated_at} title={formatLocal(fb.generated_at)}>{formatRelative(fb.generated_at)}</time>.</span>}
                      {d.feedback_outdated && <span className="text-warning">You edited this debrief since. Refresh to match.</span>}
                      <Button variant="secondary" className="min-h-11 sm:min-h-9" loading={working === 'feedback'} onClick={() => getFeedback(d)}>
                        {working !== 'feedback' && <RotateCcw size={14} aria-hidden="true" />}
                        {working === 'feedback' ? 'Getting feedback…' : 'Refresh feedback'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 rounded-lg border border-dashed border-hairline-strong">
                    <p className="flex-1 min-w-[16rem] text-sm text-ink-2 leading-relaxed">
                      Get feedback: what a strong answer to each question covers, notes on the answers you wrote down, and 2 or 3 lessons to practice. One AI call.
                    </p>
                    <Button className="min-h-11" loading={working === 'feedback'} onClick={() => getFeedback(d)}>
                      {working !== 'feedback' && <Zap size={15} aria-hidden="true" />}
                      {working === 'feedback' ? 'Getting feedback…' : 'Get feedback'}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

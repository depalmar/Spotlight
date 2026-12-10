import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2, RotateCcw, UserRoundSearch, ClipboardPen } from 'lucide-react';
import { Button } from '../ui';
import { api } from '../../lib';
import { errorText, toastError } from '../../errors';
import { debriefJob, debriefName, flattenLessons, groupLessons, lessonFocus } from '../../debriefs';
import LessonStatus from './LessonStatus';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const LINK = `rounded-sm underline decoration-hairline-strong underline-offset-4 hover:decoration-ink hover:text-ink ${FOCUS}`;

/**
 * Every lesson from the feedback on real interviews, grouped by theme
 * (deterministic keywords, see debriefs.js). Each lesson links back to its
 * debrief and job, can be marked "Still working on it" or "Practiced", and
 * "Practice this" starts a mock interview focused on it.
 * Loads when `active` turns true, so the Chat view spends nothing until opened.
 */
export default function LessonsOverview({ active = false, onOpenJob, onOpenDebrief, onPractice, onAddDebrief }) {
  const [debriefs, setDebriefs] = useState(null); // null = not loaded yet
  const [error, setError] = useState('');
  const [hidePracticed, setHidePracticed] = useState(false);
  const [busy, setBusy] = useState({});
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    api('/api/debriefs')
      .then((rows) => { if (live) { setDebriefs(Array.isArray(rows) ? rows : []); setError(''); } })
      .catch((e) => { if (live) { setError(errorText('Could not load your lessons', e)); setDebriefs((d) => d ?? []); } });
    return () => { live = false; };
  }, [active, reload]);

  const lessons = useMemo(() => flattenLessons(debriefs), [debriefs]);
  const groups = useMemo(() => groupLessons(lessons, { hidePracticed }), [lessons, hidePracticed]);
  const practiced = lessons.filter((l) => l.status === 'practiced').length;
  const interviews = new Set(lessons.map((l) => l.debriefId)).size;
  const byId = useMemo(() => new Map((debriefs || []).map((d) => [d.id, d])), [debriefs]);

  const setStatus = async (lesson, status) => {
    setBusy((b) => ({ ...b, [lesson.key]: true }));
    try {
      const updated = await api(`/api/debriefs/${lesson.debriefId}/lessons/${encodeURIComponent(lesson.lessonId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (updated?.id != null) setDebriefs((list) => (list || []).map((d) => (d.id === updated.id ? updated : d)));
    } catch (e) {
      toastError('Could not save the lesson', e);
    } finally {
      setBusy((b) => ({ ...b, [lesson.key]: false }));
    }
  };

  const practice = (lesson) => {
    const debrief = byId.get(lesson.debriefId);
    if (debrief) onPractice?.(debriefJob(debrief), lessonFocus(debrief, lesson.lessonId));
  };

  return (
    <section aria-labelledby="lessons-title" className="p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id="lessons-title" className="text-lg font-semibold text-ink">Lessons learned</h2>
          <p className="mt-1 text-sm text-ink-2 leading-relaxed max-w-[70ch]">
            From the feedback on your real interviews, grouped by theme. Mark each one as you work on it, or practice it in a mock interview.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {onAddDebrief && (
          <Button variant="secondary" className="min-h-11" onClick={onAddDebrief}>
            <ClipboardPen size={16} aria-hidden="true" /> Add a debrief
          </Button>
        )}
        {lessons.length > 0 && (
          <label className="inline-flex items-center gap-2 min-h-11 text-sm text-ink-soft cursor-pointer">
            <input
              type="checkbox"
              checked={hidePracticed}
              onChange={(e) => setHidePracticed(e.target.checked)}
              className={`w-5 h-5 rounded-sm accent-info ${FOCUS}`}
            />
            Hide practiced
          </label>
        )}
        </div>
      </div>

      {debriefs === null && !error && (
        <p role="status" className="mt-6 flex items-center gap-2 text-sm text-ink-2">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading your lessons…
        </p>
      )}

      {error && (
        <div role="alert" className="mt-6 p-4 rounded-xl border border-danger-line bg-danger-soft text-sm">
          <p className="flex items-start gap-2 text-danger">
            <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
          </p>
          <Button variant="secondary" className="mt-3 min-h-11" onClick={() => setReload((n) => n + 1)}>
            <RotateCcw size={15} aria-hidden="true" /> Retry
          </Button>
        </div>
      )}

      {debriefs !== null && !error && lessons.length === 0 && (
        <div className="mt-6 p-6 rounded-xl border border-dashed border-hairline text-sm text-ink-2 leading-relaxed max-w-[75ch]">
          <p className="font-medium text-ink">No lessons yet.</p>
          <p className="mt-1">
            After a real interview, select <strong className="font-medium text-ink-soft">Add a debrief</strong>, pick the job,
            note what you were asked and how it went, and get feedback. The lessons from that feedback collect here.
          </p>
        </div>
      )}

      {lessons.length > 0 && (
        <p className="mt-4 text-sm text-ink-2 tabular-nums" aria-live="polite">
          {lessons.length} lesson{lessons.length === 1 ? '' : 's'} from {interviews} interview{interviews === 1 ? '' : 's'}
          {', '}{practiced} practiced
          {hidePracticed && practiced > 0 ? ' (hidden)' : ''}
        </p>
      )}
      {lessons.length > 0 && groups.length === 0 && (
        <p className="mt-6 text-sm text-ink-2">Every lesson is practiced. Clear “Hide practiced” to see them again.</p>
      )}

      {groups.map((group) => (
        <section key={group.id} aria-labelledby={`lesson-theme-${group.id}`} className="mt-7">
          <h3 id={`lesson-theme-${group.id}`} className="flex items-baseline gap-2 pb-2 border-b border-hairline text-base font-semibold text-ink">
            {group.label}
            <span className="text-sm font-normal text-ink-2 tabular-nums">
              {group.practiced}/{group.total} practiced
            </span>
          </h3>
          <ul className="divide-y divide-hairline">
            {group.lessons.map((lesson) => {
              const done = lesson.status === 'practiced';
              return (
                <li key={lesson.key} className="py-3.5 flex flex-col xl:flex-row xl:items-center gap-x-6 gap-y-3">
                  <div className="min-w-0 flex-1">
                    <p className={`text-base leading-relaxed ${done ? 'text-ink-2' : 'text-ink'}`}>{lesson.text}</p>
                    <p className="mt-0.5 text-sm text-ink-2">
                      <button type="button" className={LINK} onClick={() => onOpenDebrief?.(lesson.jobId, lesson.debriefId)}>
                        {debriefName({ stage: lesson.stage, interview_date: lesson.interviewDate })}
                      </button>
                      {' for '}
                      <button type="button" className={LINK} onClick={() => onOpenJob?.(lesson.jobId)}>
                        {lesson.jobTitle || 'Untitled role'}{lesson.jobCompany ? ` at ${lesson.jobCompany}` : ''}
                      </button>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <LessonStatus status={lesson.status} lesson={lesson.text} busy={!!busy[lesson.key]} onChange={(s) => setStatus(lesson, s)} />
                    {onPractice && (
                      <Button variant="secondary" className="min-h-11 sm:min-h-9" onClick={() => practice(lesson)} aria-label={`Practice this: ${lesson.text}`}>
                        <UserRoundSearch size={15} aria-hidden="true" /> Practice this
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}

import { CalendarClock } from 'lucide-react';
import { Button } from '../ui';

// Non-blocking inline bar shown after a job moves to Applied.
const FollowUpPrompt = ({ job, busy = false, onSet, onDismiss }) => {
  if (!job) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 rounded-lg bg-blue-500/8 border border-blue-500/25 text-sm text-blue-100"
    >
      <span className="flex items-center gap-2 min-w-0 flex-1 basis-56">
        <CalendarClock size={16} aria-hidden="true" className="shrink-0 text-blue-300" />
        <span className="min-w-0">
          Marked <strong className="font-semibold text-white">{job.title || 'this job'}</strong> as applied. Follow up in 7 days?
        </span>
      </span>
      <span className="flex items-center gap-2">
        <Button size="sm" className="min-h-11 sm:min-h-0" loading={busy} onClick={onSet}>Set</Button>
        <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-0" disabled={busy} onClick={onDismiss}>No thanks</Button>
      </span>
    </div>
  );
};

export default FollowUpPrompt;

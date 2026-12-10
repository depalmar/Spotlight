import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  AlertCircle, Bookmark, BookmarkCheck, CalendarCheck, Check, ChevronRight, CircleStop, Copy, GraduationCap, History, Loader2,
  PanelLeftClose, PanelLeftOpen, Plus, RotateCcw, UserRoundSearch, X,
} from 'lucide-react';
import { Markdown, Button } from '../components/ui';
import { api, toast } from '../lib';
import {
  addConversation, appendMessage, chatErrorMessage, conversationTitle, createConversation, interviewProgress,
  loadConversations, pinConversation, removeConversation, renameConversation, restoreConversation, saveConversations,
} from '../chatStorage';
import ConversationList from '../components/chat/ConversationList';
import JobPicker from '../components/chat/JobPicker';
import PracticeExport from '../components/chat/PracticeExport';
import TextSizeControl from '../components/chat/TextSizeControl';
import LessonsOverview from '../components/debrief/LessonsOverview';
import { addPrompt, isSaved, loadPrompts, removePrompt } from '../promptLibrary';
import { CHATS_SAVED, checkInPayload, goalSummary, weekLabel } from '../goals';
import { CHAT_TEXT, useChatPrefs } from '../chatPrefs';
import { requestDebriefOpen } from '../debriefs';

const STARTER_PROMPTS = [
  'Which 5 jobs should I apply to first?',
  'What skills am I missing most often?',
  'Which applications need a follow-up?',
  'Summarize my pipeline',
  'How should I prioritize this week?',
  'Which companies appear most in my pipeline?',
];

const FOCUS_RING =
  'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

const HISTORY_TURNS = 10; // messages sent to the API as context
const ANSWER_MAX_LENGTH = 6000; // the interview endpoint's per-message cap
const CHECKIN_MAX_LENGTH = 4000; // the check-in endpoint's per-message cap
const CHECKIN_HISTORY = 20; // messages sent with each check-in turn (the endpoint's limit)
const NO_MESSAGES = [];
const CHATS_CHANGED = 'spotlight-chats-changed';
const STICK_THRESHOLD = 80; // px from the bottom that still counts as "at the bottom"
// The conversation column: wide enough to use a collapsed History's space,
// capped so lines stay readable on very wide windows.
const COLUMN = 'w-full max-w-[72rem] mx-auto';
const TABS = [
  { id: 'chat', label: 'Conversations' },
  { id: 'lessons', label: 'Lessons learned' },
];

const CopyButton = ({ text, meta = 'text-xs' }) => {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable (insecure context or permission denied).
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? 'Copied to clipboard' : 'Copy reply as Markdown'}
      className={`inline-flex items-center gap-1.5 h-8 px-2 -my-1.5 -mr-2 rounded-md ${meta} text-ink-2 hover:text-ink hover:bg-surface-2 transition-colors ${FOCUS_RING}`}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

const ChatView = ({
  onOpenJob, jobs = [], practiceRequest = null, onPracticeHandled, weekly = null, checkInRequest = null, onCheckInHandled,
}) => {
  // { activeId, conversations }. activeId null = a new chat that is saved on its first message.
  const [store, setStore] = useState(() => loadConversations());
  const [input, setInput] = useState('');
  const [pending, setPending] = useState({}); // conversation id -> a reply is on its way
  const [errors, setErrors] = useState({}); // conversation id -> { text, end }
  const [saved, setSaved] = useState(() => loadPrompts());
  const [showHistory, setShowHistory] = useState(false); // phones: the list replaces the conversation
  const [picking, setPicking] = useState(false);
  // Lessons learned > Add a debrief: pick the job, then its prep tab opens with the form.
  const [debriefPicking, setDebriefPicking] = useState(false);
  const [tab, setTab] = useState('chat');
  // History collapsed to a rail (desktop) and the message text size, kept in this browser.
  const [prefs, setPrefs] = useChatPrefs();
  const text = CHAT_TEXT[prefs.textSize] || CHAT_TEXT.default;
  const collapsed = prefs.historyCollapsed;
  const toggleSaved = (value) => setSaved((list) => (isSaved(list, value) ? removePrompt(list, value) : addPrompt(list, value)));

  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const storeRef = useRef(store);
  const mounted = useRef(false);
  const tokens = useRef({}); // conversation id -> id of its newest request
  const seq = useRef(0);
  const warnedFull = useRef(false);
  const handledPractice = useRef(null);
  const handledCheckIn = useRef(null);
  const tabRefs = useRef({});
  const collapseRef = useRef(null);
  const expandRef = useRef(null);
  const refocusToggle = useRef(false);

  useEffect(() => {
    mounted.current = true;
    // A reply to a request made before this view was left and reopened is
    // written to storage by the old instance: pick it up.
    const reload = () => {
      const state = loadConversations();
      storeRef.current = state;
      setStore(state);
    };
    window.addEventListener(CHATS_CHANGED, reload);
    return () => {
      mounted.current = false;
      window.removeEventListener(CHATS_CHANGED, reload);
    };
  }, []);

  // Every change goes through here: saved to the browser first, then shown.
  // A reply that lands after this view was left is applied to the stored copy.
  const commit = useCallback((update) => {
    const base = mounted.current ? storeRef.current : loadConversations();
    const { state, persisted } = saveConversations(update(base));
    storeRef.current = state;
    // The weekly goals count practice interviews from the saved chats.
    window.dispatchEvent(new Event(CHATS_SAVED));
    if (!mounted.current) {
      window.dispatchEvent(new Event(CHATS_CHANGED));
      return state;
    }
    setStore(state);
    if (!persisted && !warnedFull.current) {
      warnedFull.current = true;
      toast('This browser could not save your chats (storage is full or blocked). Delete old conversations to make room.', 'error');
    }
    return state;
  }, []);

  const active = store.conversations.find((c) => c.id === store.activeId) || null;
  const activeId = active?.id ?? null;
  const messages = active?.messages ?? NO_MESSAGES;
  const interview = active?.type === 'interview' ? active : null;
  const progress = interview ? interviewProgress(interview) : null;
  const checkIn = active?.type === 'check-in' ? active : null;
  // A check-in is about one week; an older one can be read but not continued.
  const staleCheckIn = !!checkIn && (!weekly || checkIn.week !== weekly.week.start);
  const sending = !!(activeId && pending[activeId]);
  const error = activeId ? errors[activeId] : null;

  // Follow new content only while the reader is at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, sending, error, activeId, tab, prefs.textSize]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
  };

  // Grow the textarea with its content, up to about five lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, text.inputMax)}px`;
  }, [input, text.inputMax]);

  // Collapsing or expanding History moves the focus to the control that undoes it.
  useEffect(() => {
    if (!refocusToggle.current) return;
    refocusToggle.current = false;
    (collapsed ? expandRef : collapseRef).current?.focus();
  }, [collapsed]);

  const toggleCollapsed = () => {
    refocusToggle.current = true;
    setPrefs({ historyCollapsed: !collapsed });
  };

  // Ask for the next reply in a conversation. A pipeline chat must end with the
  // user message to answer; an interview may be empty (start) or ending (`end`)
  // and sends its focus lines, if any; a check-in may be empty (the coach
  // opens) and sends this week's numbers.
  const requestReply = useCallback(async (conv, { end = false, week = null } = {}) => {
    const id = conv.id;
    const token = ++seq.current;
    tokens.current[id] = token;
    const current = () => tokens.current[id] === token;
    stickToBottom.current = true;
    setErrors((e) => ({ ...e, [id]: null }));
    setPending((p) => ({ ...p, [id]: true }));
    try {
      const history = conv.messages;
      const res = conv.type === 'interview'
        ? await api(`/api/jobs/${encodeURIComponent(conv.job.id)}/interview-practice`, {
          method: 'POST',
          body: JSON.stringify({ history, end, ...(conv.focus?.length ? { focus: conv.focus } : {}) }),
        })
        : conv.type === 'check-in'
        ? await api('/api/chat/check-in', {
          method: 'POST',
          body: JSON.stringify({ progress: checkInPayload(week), history: history.slice(-CHECKIN_HISTORY) }),
        })
        : await api('/api/chat', {
          method: 'POST',
          body: JSON.stringify({ message: history[history.length - 1].content, history: history.slice(-HISTORY_TURNS) }),
        });
      if (!current()) return; // the conversation was deleted meanwhile
      const extra = conv.type === 'interview' && res?.finished ? { ended: true } : {};
      commit((s) => appendMessage(s, id, { role: 'assistant', content: res?.reply || 'No response.' }, extra));
    } catch (e) {
      if (current() && mounted.current) setErrors((all) => ({ ...all, [id]: { text: chatErrorMessage(e), end } }));
    } finally {
      if (current() && mounted.current) setPending((p) => ({ ...p, [id]: false }));
    }
  }, [commit]);

  const openConversation = (id) => {
    commit((s) => ({ ...s, activeId: id }));
    setShowHistory(false);
    setPicking(false);
    setInput('');
    stickToBottom.current = true;
    // The conversation replaces the list (phones) or the picker: move focus with it.
    setTimeout(() => scrollRef.current?.focus(), 0);
  };

  const ask = (prompt) => {
    const message = (prompt || '').trim();
    if (!message || sending || progress?.ended || staleCheckIn) return;
    const entry = { role: 'user', content: message };
    let next;
    if (active) next = commit((s) => appendMessage(s, active.id, entry));
    else next = commit((s) => addConversation(s, createConversation({ messages: [entry] })));
    setInput('');
    const conv = next.conversations.find((c) => c.id === next.activeId);
    if (conv) requestReply(conv, { week: weekly?.progress });
  };

  // "New chat" keeps the current conversation in History and opens an empty one.
  const newChat = () => {
    commit((s) => ({ ...s, activeId: null }));
    setTab('chat');
    setShowHistory(false);
    setPicking(false);
    setInput('');
    stickToBottom.current = true;
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  // A mock interview for one job. `focus` (optional) holds the user's notes
  // from a real interview's debrief, sent with every turn.
  const startInterview = useCallback((job, focus = null) => {
    const conv = createConversation({ type: 'interview', job, focus });
    if (!conv) return;
    setTab('chat');
    setPicking(false);
    setShowHistory(false);
    setInput('');
    commit((s) => addConversation(s, conv));
    requestReply(conv);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [commit, requestReply]);

  // Weekly check-in: the coach opens with this week's progress.
  const startCheckIn = useCallback(() => {
    if (!weekly) return;
    const conv = createConversation({ type: 'check-in', week: weekly.week.start });
    if (!conv) return;
    setTab('chat');
    setPicking(false);
    setShowHistory(false);
    setInput('');
    commit((s) => addConversation(s, conv));
    requestReply(conv, { week: weekly.progress });
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [commit, requestReply, weekly]);

  // "Weekly check-in" on the Dashboard lands here.
  useEffect(() => {
    if (!checkInRequest || !weekly || handledCheckIn.current === checkInRequest.key) return;
    handledCheckIn.current = checkInRequest.key;
    startCheckIn();
    onCheckInHandled?.();
  }, [checkInRequest, weekly, startCheckIn, onCheckInHandled]);

  // "Practice interview" or "Practice this" on a job page lands here with the job (and focus) to use.
  useEffect(() => {
    if (!practiceRequest || handledPractice.current === practiceRequest.key) return;
    handledPractice.current = practiceRequest.key;
    startInterview(practiceRequest.job, practiceRequest.focus);
    onPracticeHandled?.();
  }, [practiceRequest, startInterview, onPracticeHandled]);

  const endInterview = () => {
    if (interview && !sending && !progress.ended) requestReply(interview, { end: true });
  };

  const renameChat = (id, title) => commit((s) => renameConversation(s, id, title));
  const pinChat = (id, pinned) => commit((s) => pinConversation(s, id, pinned));

  const deleteChat = (id) => {
    const conv = storeRef.current.conversations.find((c) => c.id === id);
    if (!conv) return;
    const wasActive = storeRef.current.activeId === id;
    tokens.current[id] = 0; // drop any reply still in flight
    setPending((p) => ({ ...p, [id]: false }));
    setErrors((e) => ({ ...e, [id]: null }));
    commit((s) => removeConversation(s, id));
    toast(`Deleted "${conversationTitle(conv)}".`, 'info', {
      action: { label: 'Undo', onClick: () => commit((s) => restoreConversation(s, conv, wasActive && s.activeId === null)) },
    });
  };

  const toggleHistory = () => {
    setPicking(false);
    setShowHistory((v) => !v);
  };

  const pickJob = () => {
    setTab('chat');
    setShowHistory(false);
    setPicking(true);
  };

  const selectTab = (id, focus = false) => {
    if (id === 'chat') stickToBottom.current = true;
    setTab(id);
    if (focus) tabRefs.current[id]?.focus();
  };
  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i - 1 + TABS.length) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    selectTab(TABS[to].id, true);
  };

  // A lesson links back to its debrief on the job page (Interview prep tab).
  const openDebrief = (jobId, debriefId) => {
    requestDebriefOpen(jobId, debriefId);
    onOpenJob?.(jobId);
  };
  const addDebriefFor = (job) => {
    setDebriefPicking(false);
    openDebrief(job.id, 'new');
  };

  const last = messages[messages.length - 1];
  // No reply and nothing pending means the request failed (or the page was
  // reloaded mid-request): offer a retry instead of a dead end.
  const unanswered = !sending && !!active && (interview
    ? !progress.ended && (messages.length === 0 || last?.role === 'user' || !!error)
    : checkIn
    ? !staleCheckIn && (messages.length === 0 || last?.role === 'user')
    : last?.role === 'user');
  const retryEnd = !!error?.end || (interview && progress.answered >= progress.total);
  const showStarters = !active && !sending;
  const inputDisabled = !!progress?.ended || staleCheckIn;
  const speaker = interview ? 'Interviewer' : checkIn ? 'Coach' : 'Spotlight AI';
  const plainChat = !interview && !checkIn;
  const weekGoals = weekly ? weekly.progress.goals.filter((g) => g.active) : [];
  const count = store.conversations.length;

  return (
    // Fills the window below the app's top bar (phones) and page padding, so the
    // conversation scrolls inside the card and the input stays in view.
    <div className="flex flex-col gap-4 h-[calc(100dvh-5.5rem)] sm:h-[calc(100dvh-7.5rem)] md:h-[calc(100dvh-4rem)] min-h-[34rem]">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold text-ink tracking-tight">Pipeline chat</h1>
          <p className="text-sm text-ink-2 mt-1">Your AI career strategist. Ask about fit, gaps, strategy and next actions.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'chat' && (
            <Button
              variant="secondary"
              onClick={toggleHistory}
              aria-expanded={showHistory}
              aria-controls="chat-history-panel"
              className="min-h-11 lg:hidden"
            >
              <History size={15} aria-hidden="true" /> History
              {count > 0 && <span className="text-ink-2 tabular-nums">{count}</span>}
            </Button>
          )}
          {weekly && (
            <Button variant="secondary" onClick={startCheckIn} aria-label="Weekly check-in" className="min-h-11">
              <CalendarCheck size={15} aria-hidden="true" />
              <span className="sm:hidden">Check-in</span>
              <span className="hidden sm:inline">Weekly check-in</span>
            </Button>
          )}
          <Button variant="secondary" onClick={pickJob} aria-label="Practice interview" className="min-h-11">
            <UserRoundSearch size={15} aria-hidden="true" />
            <span className="sm:hidden">Practice</span>
            <span className="hidden sm:inline">Practice interview</span>
          </Button>
          <Button variant="secondary" onClick={newChat} disabled={tab === 'chat' && !active && !picking && !showHistory} aria-label="New chat" className="min-h-11">
            <Plus size={15} aria-hidden="true" />
            <span className="sm:hidden">New</span>
            <span className="hidden sm:inline">New chat</span>
          </Button>
        </div>
      </div>

      <div className="shrink-0 flex items-end justify-between gap-3 border-b border-hairline">
      <div role="tablist" aria-label="Chat" onKeyDown={onTabKey} className="flex items-center gap-1 sm:gap-3">
        {TABS.map((t) => {
          const selected = tab === t.id;
          return (
            <button
              key={t.id}
              ref={(el) => { tabRefs.current[t.id] = el; }}
              type="button"
              role="tab"
              id={`chat-tab-${t.id}`}
              aria-selected={selected}
              aria-controls={`chat-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(t.id)}
              className={`shrink-0 min-h-11 px-2 text-sm font-medium whitespace-nowrap rounded-t-lg border-b-2 -mb-px transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${selected ? 'border-info text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {/* Message text size (Default / Large), from small tablets up; phones keep the 16 px default. */}
      {tab === 'chat' && (
        <div className="hidden sm:block pb-1.5">
          <TextSizeControl value={prefs.textSize} onChange={(size) => setPrefs({ textSize: size })} />
        </div>
      )}
      </div>

      <div
        role="tabpanel"
        id="chat-panel-lessons"
        aria-labelledby="chat-tab-lessons"
        hidden={tab !== 'lessons'}
        tabIndex={0}
        className={`bg-surface border border-hairline rounded-xl flex-1 min-h-0 overflow-y-auto ${FOCUS_RING}`}
      >
        {debriefPicking ? (
          <JobPicker
            jobs={jobs}
            title="Add a debrief"
            intro="Pick the job you interviewed for. Its Interview prep tab opens with a new debrief, where you note what you were asked and how it went."
            emptyText="No jobs yet. Add a job on the dashboard, then come back."
            includeClosed
            onPick={addDebriefFor}
            onCancel={() => setDebriefPicking(false)}
          />
        ) : (
          <LessonsOverview
            active={tab === 'lessons'}
            onOpenJob={onOpenJob}
            onOpenDebrief={openDebrief}
            onPractice={startInterview}
            onAddDebrief={() => setDebriefPicking(true)}
          />
        )}
      </div>

      <div
        role="tabpanel"
        id="chat-panel-chat"
        aria-labelledby="chat-tab-chat"
        hidden={tab !== 'chat'}
        className="bg-surface border border-hairline rounded-xl flex-1 min-h-0 flex overflow-hidden"
      >
        <div
          id="chat-history-panel"
          className={`${showHistory ? 'flex' : 'hidden'} lg:flex flex-col min-h-0 w-full ${collapsed ? 'lg:w-14' : 'lg:w-72'} lg:shrink-0 lg:border-r lg:border-hairline`}
        >
          {/* Desktop, collapsed: a narrow rail with the control that brings History back. */}
          <div className={`hidden ${collapsed ? 'lg:flex' : ''} flex-col items-center gap-1 pt-3`}>
            <button
              ref={expandRef}
              type="button"
              onClick={toggleCollapsed}
              aria-expanded="false"
              aria-controls="chat-history-list"
              aria-label={count ? `Show history, ${count} conversation${count === 1 ? '' : 's'}` : 'Show history'}
              title="Show history"
              className={`w-10 h-10 inline-flex items-center justify-center rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS_RING}`}
            >
              <PanelLeftOpen size={18} aria-hidden="true" />
            </button>
            {count > 0 && <span aria-hidden="true" className="text-xs text-ink-2 tabular-nums">{count}</span>}
          </div>
          <ConversationList
            id="chat-history-list"
            conversations={store.conversations}
            activeId={activeId}
            busyIds={pending}
            onOpen={openConversation}
            onRename={renameChat}
            onPin={pinChat}
            onDelete={deleteChat}
            className={`flex-1 ${collapsed ? 'lg:hidden' : ''}`}
            headerAction={(
              <button
                ref={collapseRef}
                type="button"
                onClick={toggleCollapsed}
                aria-expanded="true"
                aria-controls="chat-history-list"
                aria-label="Hide history"
                title="Hide history"
                className={`hidden lg:inline-flex w-9 h-9 items-center justify-center rounded-lg text-ink-2 hover:text-ink hover:bg-surface-3 transition-colors ${FOCUS_RING}`}
              >
                <PanelLeftClose size={17} aria-hidden="true" />
              </button>
            )}
          />
        </div>

        <div className={`${showHistory ? 'hidden lg:flex' : 'flex'} flex-1 min-w-0 min-h-0 flex-col`}>
          {picking ? (
            <JobPicker jobs={jobs} onPick={(job) => startInterview(job)} onCancel={() => setPicking(false)} />
          ) : (
          <>
          {interview && (
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 border-b border-hairline">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <UserRoundSearch size={15} aria-hidden="true" className="text-info shrink-0" />
                  <span className="truncate">Interview practice</span>
                </h2>
                <p className="mt-0.5 text-sm text-ink-2 truncate">
                  <button
                    type="button"
                    onClick={() => onOpenJob?.(interview.job.id)}
                    className={`font-medium text-ink underline decoration-hairline-strong underline-offset-4 hover:decoration-ink rounded-sm ${FOCUS_RING}`}
                  >
                    {interview.job.title || 'Untitled role'}
                  </button>
                  {interview.job.company ? ` at ${interview.job.company}` : ''}
                </p>
                {interview.focus?.length > 0 && (
                  <details className="group mt-1 text-sm text-ink-2">
                    <summary className={`w-fit flex items-center gap-1 cursor-pointer list-none [&::-webkit-details-marker]:hidden rounded-sm hover:text-ink ${FOCUS_RING}`}>
                      <ChevronRight size={14} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-90" />
                      Focused on {interview.focus.length} note{interview.focus.length === 1 ? '' : 's'} from your debrief
                    </summary>
                    <ul className="mt-1.5 pl-9 list-disc space-y-0.5 text-ink-soft marker:text-ink-muted max-w-[80ch]">
                      {interview.focus.map((line) => <li key={line}>{line}</li>)}
                    </ul>
                  </details>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p className="text-sm text-ink-2 tabular-nums whitespace-nowrap" aria-live="polite">
                  {progress.ended
                    ? `Finished, ${progress.answered} of ${progress.total} answered`
                    : `Question ${progress.question} of ${progress.total}`}
                </p>
                <PracticeExport conversation={interview} />
                {progress.ended ? (
                  <Button variant="secondary" onClick={() => startInterview(interview.job, interview.focus)} className="min-h-11 whitespace-nowrap">
                    <RotateCcw size={15} aria-hidden="true" /> Practice again
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={endInterview} disabled={sending || messages.length === 0} className="min-h-11 whitespace-nowrap">
                    <CircleStop size={15} aria-hidden="true" /> End and get feedback
                  </Button>
                )}
              </div>
            </div>
          )}

          {checkIn && (
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 border-b border-hairline">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <CalendarCheck size={15} aria-hidden="true" className="text-info shrink-0" />
                  <span className="truncate">Weekly check-in</span>
                </h2>
                <p className="mt-0.5 text-sm text-ink-2">
                  {staleCheckIn || !weekly
                    ? 'From an earlier week. Start a new one for this week.'
                    : weekGoals.length
                      ? `${weekLabel(weekly.week)}: ${weekGoals.map(goalSummary).join(', ')}`
                      : `${weekLabel(weekly.week)}: no weekly goals set`}
                </p>
              </div>
              {staleCheckIn && weekly && (
                <Button variant="secondary" onClick={startCheckIn} className="min-h-11 whitespace-nowrap">
                  <CalendarCheck size={15} aria-hidden="true" /> New check-in
                </Button>
              )}
            </div>
          )}

          <div className="flex-1 min-h-0 flex flex-col p-4">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          role="log"
          aria-live="polite"
          aria-label="Conversation"
          tabIndex={0}
          className={`flex-1 min-h-0 overflow-y-auto pb-2 pr-1 rounded-lg ${FOCUS_RING}`}
        >
          <div className={`${COLUMN} space-y-3`}>
          {showStarters && (
            <div className="space-y-3">
              {saved.length > 0 && (
                <>
                  <h2 className="text-xs font-semibold text-ink-muted px-1">Your saved prompts</h2>
                  <ul className="grid sm:grid-cols-2 gap-2">
                    {saved.map((p) => (
                      <li key={p.text} className="flex items-stretch rounded-lg bg-surface-2 border border-hairline hover:border-hairline-strong transition-colors">
                        <button
                          type="button"
                          onClick={() => ask(p.text)}
                          className={`flex-1 min-w-0 min-h-11 text-left px-4 py-2.5 rounded-l-lg text-sm text-ink hover:text-ink ${FOCUS_RING}`}
                        >
                          <span className="line-clamp-2">{p.text}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaved((list) => removePrompt(list, p.text))}
                          aria-label={`Remove saved prompt: ${p.text.slice(0, 60)}`}
                          className={`shrink-0 w-11 flex items-center justify-center rounded-r-lg text-ink-2 hover:text-ink ${FOCUS_RING}`}
                        >
                          <X size={15} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <h2 className="text-xs font-semibold text-ink-muted px-1">Ask about your pipeline</h2>
              <div className="grid sm:grid-cols-2 gap-2">
                {STARTER_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => ask(q)}
                    className={`min-h-11 text-left px-4 py-2.5 rounded-lg bg-surface-2 text-sm text-ink border border-hairline hover:border-hairline-strong hover:text-ink transition-colors ${FOCUS_RING}`}
                  >
                    {q}
                  </button>
                ))}
              </div>
              <h2 className="text-xs font-semibold text-ink-muted px-1 pt-2">Get ready for an interview</h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setPicking(true)}
                  className={`w-full sm:w-auto min-h-11 inline-flex items-center gap-2.5 text-left px-4 py-2.5 rounded-lg bg-surface-2 text-sm text-ink border border-hairline hover:border-hairline-strong transition-colors ${FOCUS_RING}`}
                >
                  <UserRoundSearch size={15} aria-hidden="true" className="text-info shrink-0" />
                  Practice a mock interview for one of your jobs
                </button>
                <button
                  type="button"
                  onClick={() => selectTab('lessons')}
                  className={`w-full sm:w-auto min-h-11 inline-flex items-center gap-2.5 text-left px-4 py-2.5 rounded-lg bg-surface-2 text-sm text-ink border border-hairline hover:border-hairline-strong transition-colors ${FOCUS_RING}`}
                >
                  <GraduationCap size={15} aria-hidden="true" className="text-info shrink-0" />
                  Review the lessons from your real interviews
                </button>
              </div>
            </div>
          )}

          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-4 rounded-xl border ${m.role === 'user' ? 'bg-info-soft border-info-line ml-10' : 'bg-surface-2 border-hairline mr-4'}`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className={`${text.meta} text-ink-2 font-semibold`}>{m.role === 'user' ? 'You' : speaker}</div>
                {m.role === 'assistant' && <CopyButton text={m.content} meta={text.meta} />}
                {m.role === 'user' && plainChat && (
                  <button
                    type="button"
                    onClick={() => toggleSaved(m.content)}
                    aria-pressed={isSaved(saved, m.content)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2 -my-1.5 -mr-2 rounded-md ${text.meta} text-ink-2 hover:text-ink hover:bg-surface-2 transition-colors ${FOCUS_RING}`}
                  >
                    {isSaved(saved, m.content)
                      ? <><BookmarkCheck size={14} aria-hidden="true" /> Saved</>
                      : <><Bookmark size={14} aria-hidden="true" /> Save prompt</>}
                  </button>
                )}
              </div>
              {m.role === 'user' ? (
                <div className={`${text.body} text-ink whitespace-pre-wrap break-words`}>{m.content}</div>
              ) : (
                <Markdown size={text.markdown} onOpenJob={onOpenJob}>{m.content}</Markdown>
              )}
            </div>
          ))}

          {sending && (
            <div role="status" className="flex items-center gap-2 text-ink-2 text-sm p-3">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              {interview
                ? (messages.length ? 'The interviewer is replying…' : 'Preparing your first question…')
                : checkIn ? 'Looking at your week…' : 'Thinking…'}
            </div>
          )}

          {unanswered && (
            <div role="alert" className="p-4 rounded-xl border border-danger-line bg-danger-soft mr-4">
              <div className="flex items-start gap-2 text-sm text-danger">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="font-medium text-ink">Couldn&apos;t get a reply</div>
                  <p className="mt-1 break-words">{error?.text || (interview ? 'The interviewer did not reply.' : checkIn && messages.length === 0 ? 'The coach did not reply.' : 'No reply was received for your last message.')}</p>
                </div>
              </div>
              <Button variant="secondary" onClick={() => requestReply(active, { end: retryEnd, week: weekly?.progress })} className="mt-3 min-h-11">
                <RotateCcw size={15} aria-hidden="true" /> Retry
              </Button>
            </div>
          )}
          </div>
        </div>

        <div className={COLUMN}>
        {saved.length > 0 && messages.length > 0 && plainChat && (
          <details className="mt-3 rounded-lg border border-hairline bg-surface-2">
            <summary className={`min-h-11 px-3 flex items-center gap-2 text-sm text-ink-soft cursor-pointer rounded-lg ${FOCUS_RING}`}>
              <Bookmark size={14} aria-hidden="true" /> Saved prompts ({saved.length})
            </summary>
            <ul className="px-2 pb-2 space-y-1 max-h-48 overflow-y-auto">
              {saved.map((p) => (
                <li key={p.text}>
                  <button
                    type="button"
                    onClick={() => { setInput(p.text); inputRef.current?.focus(); }}
                    className={`w-full min-h-11 text-left px-3 py-2 rounded-md text-sm text-ink hover:bg-surface-3 hover:text-ink transition-colors ${FOCUS_RING}`}
                  >
                    <span className="line-clamp-2">{p.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(e) => { e.preventDefault(); ask(input); }}
        >
          <label htmlFor="chat-input" className="sr-only">{interview ? 'Your answer' : checkIn ? 'Reply to your coach' : 'Message Spotlight AI'}</label>
          <textarea
            id="chat-input"
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(input); }
            }}
            disabled={inputDisabled}
            maxLength={interview ? ANSWER_MAX_LENGTH : checkIn ? CHECKIN_MAX_LENGTH : undefined}
            placeholder={interview
              ? (progress.ended ? 'This interview has finished.' : 'Type your answer…')
              : checkIn
                ? (staleCheckIn ? 'This check-in is from an earlier week.' : 'Reply to your coach, or ask what to do next…')
                : 'Ask about your pipeline, strategy, specific companies...'}
            className={`flex-1 min-h-11 resize-none bg-surface-2 border border-hairline-strong rounded-lg px-3 py-2.5 ${text.input} text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60 disabled:cursor-not-allowed transition`}
          />
          <Button type="submit" disabled={sending || inputDisabled || !input.trim()} loading={sending} className="min-h-11 min-w-20">
            {!sending && 'Send'}
          </Button>
        </form>
        <div className="mt-1.5 px-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-xs text-ink-muted">Enter to send, Shift+Enter for a new line.{interview ? ' Practice stays in this browser.' : checkIn ? ' Check-ins stay in this browser.' : ''}</p>
          {plainChat && (
          <button
            type="button"
            onClick={() => toggleSaved(input)}
            disabled={!input.trim()}
            aria-pressed={isSaved(saved, input)}
            className={`inline-flex items-center gap-1.5 min-h-8 px-2 rounded-md text-xs text-ink-2 hover:text-ink disabled:opacity-50 disabled:hover:text-ink-2 transition-colors ${FOCUS_RING}`}
          >
            {isSaved(saved, input)
              ? <><BookmarkCheck size={14} aria-hidden="true" /> Saved to your prompts</>
              : <><Bookmark size={14} aria-hidden="true" /> Save this prompt</>}
          </button>
          )}
        </div>
        </div>
          </div>
          </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChatView;

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AlertCircle, Bookmark, BookmarkCheck, CalendarCheck, Check, CircleStop, Copy, History, Loader2, Plus, RotateCcw, UserRoundSearch, X } from 'lucide-react';
import { Markdown, Button } from '../components/ui';
import { api, toast } from '../lib';
import {
  addConversation, appendMessage, chatErrorMessage, conversationTitle, createConversation, interviewProgress,
  loadConversations, removeConversation, renameConversation, restoreConversation, saveConversations,
} from '../chatStorage';
import ConversationList from '../components/chat/ConversationList';
import JobPicker from '../components/chat/JobPicker';
import PracticeExport from '../components/chat/PracticeExport';
import { addPrompt, isSaved, loadPrompts, removePrompt } from '../promptLibrary';
import { CHATS_SAVED, checkInPayload, goalSummary, weekLabel } from '../goals';

const STARTER_PROMPTS = [
  'Which 5 jobs should I apply to first?',
  'What skills am I missing most often?',
  'Which applications need a follow-up?',
  'Summarise my pipeline',
  'How should I prioritise this week?',
  'Which companies appear most in my pipeline?',
];

const FOCUS_RING =
  'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

const HISTORY_TURNS = 10; // messages sent to the API as context
const ANSWER_MAX_LENGTH = 6000; // the interview endpoint's per-message cap
const CHECKIN_MAX_LENGTH = 4000; // the check-in endpoint's per-message cap
const CHECKIN_HISTORY = 20; // messages sent with each check-in turn (the endpoint's limit)
const INPUT_MAX_HEIGHT = 136; // about five lines of text-sm plus padding
const NO_MESSAGES = [];
const CHATS_CHANGED = 'spotlight-chats-changed';
const STICK_THRESHOLD = 80; // px from the bottom that still counts as "at the bottom"

const CopyButton = ({ text }) => {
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
      className={`inline-flex items-center gap-1.5 h-8 px-2 -my-1.5 -mr-2 rounded-md text-xs text-ink-2 hover:text-ink hover:bg-surface-2 transition-colors ${FOCUS_RING}`}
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
  const toggleSaved = (text) => setSaved((list) => (isSaved(list, text) ? removePrompt(list, text) : addPrompt(list, text)));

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
  }, [messages, sending, error, activeId]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
  };

  // Grow the textarea with its content, up to about five lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`;
  }, [input]);

  // Ask for the next reply in a conversation. A pipeline chat must end with the
  // user message to answer; an interview may be empty (start) or ending (`end`);
  // a check-in may be empty (the coach opens) and sends this week's numbers.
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
          body: JSON.stringify({ history, end }),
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

  const ask = (text) => {
    const prompt = (text || '').trim();
    if (!prompt || sending || progress?.ended || staleCheckIn) return;
    const message = { role: 'user', content: prompt };
    let next;
    if (active) next = commit((s) => appendMessage(s, active.id, message));
    else next = commit((s) => addConversation(s, createConversation({ messages: [message] })));
    setInput('');
    const conv = next.conversations.find((c) => c.id === next.activeId);
    if (conv) requestReply(conv, { week: weekly?.progress });
  };

  // "New chat" keeps the current conversation in History and opens an empty one.
  const newChat = () => {
    commit((s) => ({ ...s, activeId: null }));
    setShowHistory(false);
    setPicking(false);
    setInput('');
    stickToBottom.current = true;
    inputRef.current?.focus();
  };

  const startInterview = useCallback((job) => {
    const conv = createConversation({ type: 'interview', job });
    if (!conv) return;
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

  // "Practise interview" on a job page lands here with the job to use.
  useEffect(() => {
    if (!practiceRequest || handledPractice.current === practiceRequest.key) return;
    handledPractice.current = practiceRequest.key;
    startInterview(practiceRequest.job);
    onPracticeHandled?.();
  }, [practiceRequest, startInterview, onPracticeHandled]);

  const endInterview = () => {
    if (interview && !sending && !progress.ended) requestReply(interview, { end: true });
  };

  const renameChat = (id, title) => commit((s) => renameConversation(s, id, title));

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

  return (
    // Fills the window below the app's top bar (phones) and page padding, so the
    // conversation scrolls inside the card and the input stays in view.
    <div className="flex flex-col gap-4 sm:gap-5 h-[calc(100dvh-5.5rem)] sm:h-[calc(100dvh-7.5rem)] md:h-[calc(100dvh-4rem)] min-h-[34rem]">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold text-ink tracking-tight">Pipeline chat</h1>
          <p className="text-sm text-ink-2 mt-1">Your AI career strategist — ask about fit, gaps, strategy, and next actions.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={toggleHistory}
            aria-expanded={showHistory}
            aria-controls="chat-history-panel"
            className="min-h-11 lg:hidden"
          >
            <History size={15} aria-hidden="true" /> History
            {store.conversations.length > 0 && <span className="text-ink-2 tabular-nums">{store.conversations.length}</span>}
          </Button>
          {weekly && (
            <Button variant="secondary" onClick={startCheckIn} aria-label="Weekly check-in" className="min-h-11">
              <CalendarCheck size={15} aria-hidden="true" />
              <span className="sm:hidden">Check-in</span>
              <span className="hidden sm:inline">Weekly check-in</span>
            </Button>
          )}
          <Button variant="secondary" onClick={() => { setShowHistory(false); setPicking(true); }} aria-label="Practise interview" className="min-h-11">
            <UserRoundSearch size={15} aria-hidden="true" />
            <span className="sm:hidden">Practise</span>
            <span className="hidden sm:inline">Practise interview</span>
          </Button>
          <Button variant="secondary" onClick={newChat} disabled={!active && !picking && !showHistory} aria-label="New chat" className="min-h-11">
            <Plus size={15} aria-hidden="true" />
            <span className="sm:hidden">New</span>
            <span className="hidden sm:inline">New chat</span>
          </Button>
        </div>
      </div>

      <div className="bg-surface border border-hairline rounded-xl flex-1 min-h-0 flex overflow-hidden">
        <div
          id="chat-history-panel"
          className={`${showHistory ? 'flex' : 'hidden'} lg:flex flex-col min-h-0 w-full lg:w-72 lg:shrink-0 lg:border-r lg:border-hairline`}
        >
          <ConversationList
            conversations={store.conversations}
            activeId={activeId}
            busyIds={pending}
            onOpen={openConversation}
            onRename={renameChat}
            onDelete={deleteChat}
            className="flex-1"
          />
        </div>

        <div className={`${showHistory ? 'hidden lg:flex' : 'flex'} flex-1 min-w-0 min-h-0 flex-col`}>
          {picking ? (
            <JobPicker jobs={jobs} onPick={startInterview} onCancel={() => setPicking(false)} />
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
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p className="text-sm text-ink-2 tabular-nums whitespace-nowrap" aria-live="polite">
                  {progress.ended
                    ? `Finished · ${progress.answered} of ${progress.total} answered`
                    : `Question ${progress.question} of ${progress.total}`}
                </p>
                <PracticeExport conversation={interview} />
                {progress.ended ? (
                  <Button variant="secondary" onClick={() => startInterview(interview.job)} className="min-h-11 whitespace-nowrap">
                    <RotateCcw size={15} aria-hidden="true" /> Practise again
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
                      ? `${weekLabel(weekly.week)}: ${weekGoals.map(goalSummary).join(' · ')}`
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
          className={`flex-1 min-h-0 overflow-y-auto space-y-3 pb-2 pr-1 rounded-lg ${FOCUS_RING}`}
        >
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
              <button
                type="button"
                onClick={() => setPicking(true)}
                className={`w-full sm:w-auto min-h-11 inline-flex items-center gap-2.5 text-left px-4 py-2.5 rounded-lg bg-surface-2 text-sm text-ink border border-hairline hover:border-hairline-strong transition-colors ${FOCUS_RING}`}
              >
                <UserRoundSearch size={15} aria-hidden="true" className="text-info shrink-0" />
                Practise a mock interview for one of your jobs
              </button>
            </div>
          )}

          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-4 rounded-xl border ${m.role === 'user' ? 'bg-info-soft border-info-line ml-10' : 'bg-surface-2 border-hairline mr-4'}`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="text-xs text-ink-2 font-semibold">{m.role === 'user' ? 'You' : speaker}</div>
                {m.role === 'assistant' && <CopyButton text={m.content} />}
                {m.role === 'user' && plainChat && (
                  <button
                    type="button"
                    onClick={() => toggleSaved(m.content)}
                    aria-pressed={isSaved(saved, m.content)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2 -my-1.5 -mr-2 rounded-md text-xs text-ink-2 hover:text-ink hover:bg-surface-2 transition-colors ${FOCUS_RING}`}
                  >
                    {isSaved(saved, m.content)
                      ? <><BookmarkCheck size={14} aria-hidden="true" /> Saved</>
                      : <><Bookmark size={14} aria-hidden="true" /> Save prompt</>}
                  </button>
                )}
              </div>
              {m.role === 'user' ? (
                <div className="text-sm text-ink whitespace-pre-wrap break-words">{m.content}</div>
              ) : (
                <Markdown className="text-sm" onOpenJob={onOpenJob}>{m.content}</Markdown>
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
            className="flex-1 min-h-11 resize-none bg-surface-2 border border-hairline-strong rounded-lg px-3 py-2.5 text-sm leading-5 text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60 disabled:cursor-not-allowed transition"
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
          </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChatView;

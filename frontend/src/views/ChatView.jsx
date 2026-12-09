import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AlertCircle, Bookmark, BookmarkCheck, Check, Copy, Loader2, Plus, RotateCcw, X } from 'lucide-react';
import { Markdown, Button } from '../components/ui';
import { api } from '../lib';
import { chatErrorMessage, clearChat, loadChat, saveChat } from '../chatStorage';
import { addPrompt, isSaved, loadPrompts, removePrompt } from '../promptLibrary';

const STARTER_PROMPTS = [
  'Which 5 jobs should I apply to first?',
  'What skills am I missing most often?',
  'Which applications need a follow-up?',
  'Summarise my pipeline',
  'How should I prioritise this week?',
  'Which companies appear most in my pipeline?',
];

const FOCUS_RING =
  'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

const HISTORY_TURNS = 10; // messages sent to the API as context
const INPUT_MAX_HEIGHT = 136; // about five lines of text-sm plus padding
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
      className={`inline-flex items-center gap-1.5 h-8 px-2 -my-1.5 -mr-2 rounded-md text-xs text-ink-2 hover:text-white hover:bg-surface-2 transition-colors ${FOCUS_RING}`}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

const ChatView = ({ onOpenJob }) => {
  const [messages, setMessages] = useState(() => loadChat());
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(() => loadPrompts());
  const toggleSaved = (text) => setSaved((list) => (isSaved(list, text) ? removePrompt(list, text) : addPrompt(list, text)));

  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const requestId = useRef(0);

  useEffect(() => {
    saveChat(messages);
  }, [messages]);

  // Follow new content only while the reader is at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, sending, error]);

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

  // `history` must end with the user message to answer.
  const requestReply = useCallback(async (history) => {
    const id = ++requestId.current;
    stickToBottom.current = true;
    setError('');
    setSending(true);
    try {
      const res = await api('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: history[history.length - 1].content, history: history.slice(-HISTORY_TURNS) }),
      });
      if (id !== requestId.current) return; // conversation was cleared meanwhile
      const updated = [...history, { role: 'assistant', content: res?.reply || 'No response.' }];
      saveChat(updated); // persist even if the view unmounted while waiting
      setMessages(updated);
    } catch (e) {
      if (id === requestId.current) setError(chatErrorMessage(e));
    } finally {
      if (id === requestId.current) setSending(false);
    }
  }, []);

  const ask = (text) => {
    const prompt = (text || '').trim();
    if (!prompt || sending) return;
    const next = [...messages, { role: 'user', content: prompt }];
    setMessages(next);
    setInput('');
    requestReply(next);
  };

  const newChat = () => {
    if (messages.length && !window.confirm('Start a new chat? This clears the current conversation.')) return;
    requestId.current += 1; // drop any reply still in flight
    clearChat();
    setMessages([]);
    setError('');
    setSending(false);
    stickToBottom.current = true;
    inputRef.current?.focus();
  };

  const last = messages[messages.length - 1];
  // A trailing user message with nothing pending means the reply failed (or
  // the page was reloaded mid-request): offer a retry instead of a dead end.
  const unanswered = !sending && last?.role === 'user';

  return (
    <div className="space-y-6 h-full flex flex-col">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold text-white tracking-tight">Pipeline chat</h1>
          <p className="text-sm text-ink-2 mt-1">Your AI career strategist — ask about fit, gaps, strategy, and next actions.</p>
        </div>
        <Button variant="secondary" onClick={newChat} disabled={!messages.length && !sending} className="min-h-11 shrink-0">
          <Plus size={15} aria-hidden="true" /> New chat
        </Button>
      </div>

      <div className="bg-surface border border-hairline rounded-xl p-4 flex-1 flex flex-col min-h-[500px]">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          role="log"
          aria-live="polite"
          aria-label="Conversation"
          tabIndex={0}
          className={`flex-1 overflow-y-auto space-y-3 pb-2 pr-1 rounded-lg ${FOCUS_RING}`}
        >
          {!messages.length && !sending && (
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
                          className={`flex-1 min-w-0 min-h-11 text-left px-4 py-2.5 rounded-l-lg text-sm text-ink hover:text-white ${FOCUS_RING}`}
                        >
                          <span className="line-clamp-2">{p.text}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaved((list) => removePrompt(list, p.text))}
                          aria-label={`Remove saved prompt: ${p.text.slice(0, 60)}`}
                          className={`shrink-0 w-11 flex items-center justify-center rounded-r-lg text-ink-2 hover:text-white ${FOCUS_RING}`}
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
                    className={`min-h-11 text-left px-4 py-2.5 rounded-lg bg-surface-2 text-sm text-ink border border-hairline hover:border-hairline-strong hover:text-white transition-colors ${FOCUS_RING}`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-4 rounded-xl border ${m.role === 'user' ? 'bg-blue-500/10 border-blue-500/25 ml-10' : 'bg-surface-2 border-hairline mr-4'}`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="text-xs text-ink-2 font-semibold">{m.role === 'user' ? 'You' : 'Spotlight AI'}</div>
                {m.role === 'assistant' && <CopyButton text={m.content} />}
                {m.role === 'user' && (
                  <button
                    type="button"
                    onClick={() => toggleSaved(m.content)}
                    aria-pressed={isSaved(saved, m.content)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2 -my-1.5 -mr-2 rounded-md text-xs text-ink-2 hover:text-white hover:bg-surface-2 transition-colors ${FOCUS_RING}`}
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
              <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Thinking…
            </div>
          )}

          {unanswered && (
            <div role="alert" className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 mr-4">
              <div className="flex items-start gap-2 text-sm text-rose-200">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="font-medium text-white">Couldn&apos;t get a reply</div>
                  <p className="mt-1 break-words">{error || 'No reply was received for your last message.'}</p>
                </div>
              </div>
              <Button variant="secondary" onClick={() => requestReply(messages)} className="mt-3 min-h-11">
                <RotateCcw size={15} aria-hidden="true" /> Retry
              </Button>
            </div>
          )}
        </div>

        {saved.length > 0 && messages.length > 0 && (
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
                    className={`w-full min-h-11 text-left px-3 py-2 rounded-md text-sm text-ink hover:bg-surface-3 hover:text-white transition-colors ${FOCUS_RING}`}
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
          <label htmlFor="chat-input" className="sr-only">Message Spotlight AI</label>
          <textarea
            id="chat-input"
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(input); }
            }}
            placeholder="Ask about your pipeline, strategy, specific companies..."
            className="flex-1 min-h-11 resize-none bg-surface-2 border border-hairline-strong rounded-lg px-3 py-2.5 text-sm leading-5 text-ink placeholder:text-ink-muted focus:outline-hidden focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/70 transition"
          />
          <Button type="submit" disabled={sending || !input.trim()} loading={sending} className="min-h-11 min-w-20">
            {!sending && 'Send'}
          </Button>
        </form>
        <div className="mt-1.5 px-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p className="text-xs text-ink-muted">Enter to send, Shift+Enter for a new line.</p>
          <button
            type="button"
            onClick={() => toggleSaved(input)}
            disabled={!input.trim()}
            aria-pressed={isSaved(saved, input)}
            className={`inline-flex items-center gap-1.5 min-h-8 px-2 rounded-md text-xs text-ink-2 hover:text-white disabled:opacity-50 disabled:hover:text-ink-2 transition-colors ${FOCUS_RING}`}
          >
            {isSaved(saved, input)
              ? <><BookmarkCheck size={14} aria-hidden="true" /> Saved to your prompts</>
              : <><Bookmark size={14} aria-hidden="true" /> Save this prompt</>}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ChatView;

import React, { useState, useEffect } from 'react';
import { Loader2} from 'lucide-react';
import { Markdown, Button } from '../components/ui';
import { api} from '../lib';

const ChatView = () => {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const chatContainerRef = React.useRef(null);
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const ask = async (text) => {
    const prompt = (text || '').trim();
    if (!prompt || sending) return;
    const next = [...messages, { role: 'user', content: prompt }];
    setMessages(next);
    setInput('');
    setSending(true);
    try {
      const res = await api('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: prompt, history: next.slice(-10) }),
      });
      setMessages((prev) => [...prev, { role: 'assistant', content: res.reply || 'No response.' }]);
    } catch (e) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `Error: ${e.message}` }]);
    } finally {
      setSending(false);
    }
  };

  const STARTER_PROMPTS = [
    { label: 'Top opportunities', q: 'What are my top 5 highest-scoring jobs and what makes them strong matches? Which should I apply to first?' },
    { label: 'Skill gap analysis', q: 'Analyze the skill gaps across my top 15 jobs. What skills am I missing most frequently and how should I address them?' },
    { label: 'Application strategy', q: 'I have many saved jobs but few applications. Build me a prioritized application plan for this week — which 5 jobs should I apply to and why?' },
    { label: 'Company deep-dive', q: 'Which companies appear most in my pipeline? Compare their pros and cons for my career goals.' },
    { label: 'Compensation analysis', q: 'Analyze the compensation landscape across my pipeline. What is the salary range for my top matches and where is the best comp-to-fit ratio?' },
    { label: 'Follow-up actions', q: 'What specific follow-up actions should I take this week? Consider applied jobs, timing, and any jobs that need status updates.' },
    { label: 'Pipeline health', q: 'Give me a brutally honest pipeline health check. What am I doing right? What needs to change? What is my biggest blind spot?' },
    { label: 'Remote vs. hybrid', q: 'Compare my remote-only opportunities vs hybrid/onsite. Are the hybrid roles worth considering based on score and compensation?' },
  ];

  const FOLLOWUP_SUGGESTIONS = [
    'What should I highlight in my resume for the top Anthropic roles?',
    'Which rejected or low-score jobs should I remove from my pipeline?',
    'Draft a networking outreach message for my top target company.',
    'What interview questions should I prepare for based on my pipeline?',
    'Analyze the role fit scores — which skills are consistently valued?',
  ];

  return (
    <div className="space-y-6 h-full flex flex-col">
      <div>
        <h1 className="text-3xl font-semibold text-white tracking-tight">Pipeline Chat</h1>
        <p className="text-sm text-slate-400 mt-1">Your AI career strategist — ask about fit, gaps, strategy, and next actions.</p>
      </div>
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex-1 flex flex-col min-h-[500px]">
        <div ref={chatContainerRef} className="flex-1 overflow-y-auto space-y-3 pb-2">
          {!messages.length && (
            <div className="space-y-4">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider px-1">Ask me anything about your pipeline</div>
              <div className="grid sm:grid-cols-2 gap-2">
                {STARTER_PROMPTS.map((p) => (
                  <button key={p.label} onClick={() => ask(p.q)} className="text-left px-4 py-3 rounded-lg bg-slate-900/40 hover:bg-slate-800/60 text-slate-300 text-sm border border-[var(--border)] transition-colors hover:border-[var(--border-strong)] group">
                    <div className="font-medium text-slate-200 group-hover:text-blue-400 transition-colors">{p.label}</div>
                    <div className="text-xs text-slate-500 mt-1 line-clamp-2">{p.q}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m, idx) => (
            <div key={idx} className={`p-4 rounded-xl border ${m.role === 'user' ? 'bg-blue-500/10 border-blue-500/25 ml-10' : 'bg-slate-900/40 border-[var(--border)] mr-4'}`}>
              <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-2 font-semibold">{m.role === 'user' ? 'You' : 'Spotlight AI'}</div>
              {m.role === 'user' ? (
                <div className="text-sm text-slate-200">{m.content}</div>
              ) : (
                <Markdown className="text-sm text-slate-200">{m.content}</Markdown>
              )}
            </div>
          ))}
          {sending && (
            <div className="flex items-center gap-2 text-slate-400 text-sm p-3">
              <Loader2 size={16} className="animate-spin" /> Analyzing your pipeline...
            </div>
          )}
        </div>

        {messages.length > 0 && !sending && (
          <div className="py-2 border-t border-[var(--border)]">
            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-2 px-1">Follow-up ideas</div>
            <div className="flex flex-wrap gap-1.5">
              {FOLLOWUP_SUGGESTIONS.map((q) => (
                <button key={q} onClick={() => ask(q)} className="px-3 py-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-700/60 text-slate-400 hover:text-slate-200 text-xs border border-[var(--border)] transition-colors">
                  {q.length > 55 ? q.slice(0, 55) + '...' : q}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3 flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input); } }}
            placeholder="Ask about your pipeline, strategy, specific companies..."
            className="flex-1 bg-slate-900/60 border border-slate-700/60 rounded-lg px-3 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40 placeholder:text-slate-500 transition"
          />
          <Button onClick={() => ask(input)} disabled={sending || !input.trim()} loading={sending}>
            {!sending && 'Send'}
          </Button>
        </div>
      </div>
    </div>
  );
};



export default ChatView;

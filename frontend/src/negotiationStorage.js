// Negotiation practice sessions, kept in this browser only (the server stores
// no transcripts). One session per job: the last one is kept so the panel
// reopens where you left it. localStorage key `spotlight.negotiation.v1`:
//   { version: 1, sessions: { [jobId]: { offer, messages, summary, finished, updatedAt } } }
// messages: [{ role: 'assistant' | 'user', content, coaching? }]. At most
// MAX_SESSIONS jobs are kept (least recently used dropped).

export const NEGOTIATION_KEY = 'spotlight.negotiation.v1';
export const MAX_SESSIONS = 20;
export const MAX_MESSAGES = 20;
export const MAX_TURNS = 8;

const readAll = () => {
  try {
    const data = JSON.parse(window.localStorage.getItem(NEGOTIATION_KEY) || 'null');
    if (data && data.version === 1 && data.sessions && typeof data.sessions === 'object' && !Array.isArray(data.sessions)) {
      return data;
    }
  } catch {
    // Unreadable or storage disabled: start empty.
  }
  return { version: 1, sessions: {} };
};

const writeAll = (data) => {
  try {
    window.localStorage.setItem(NEGOTIATION_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;  // quota or private mode: the session still works in this tab
  }
};

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanCoaching(c) {
  if (!c || typeof c !== 'object') return null;
  const out = { worked: str(c.worked, 400), try: str(c.try, 400), script: str(c.script, 600) };
  return out.worked && out.try && out.script ? out : null;
}

function cleanMessage(m) {
  if (!m || (m.role !== 'user' && m.role !== 'assistant')) return null;
  const content = str(m.content, 6000);
  if (!content.trim()) return null;
  const coaching = m.role === 'assistant' ? cleanCoaching(m.coaching) : null;
  return coaching ? { role: m.role, content, coaching } : { role: m.role, content };
}

function cleanSummary(s) {
  if (!s || typeof s !== 'object') return null;
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, 3).map((x) => x.slice(0, 400)) : []);
  const out = {
    overall: str(s.overall, 600), strengths: list(s.strengths), improve: list(s.improve),
    counter_script: str(s.counter_script, 2000),
  };
  return out.overall && out.counter_script ? out : null;
}

export function cleanSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const messages = (Array.isArray(raw.messages) ? raw.messages : []).map(cleanMessage).filter(Boolean).slice(-MAX_MESSAGES);
  const offer = raw.offer && typeof raw.offer === 'object' ? raw.offer : {};
  return {
    offer: {
      base: str(String(offer.base ?? ''), 12), bonus: str(offer.bonus, 120), equity: str(offer.equity, 160),
      start_date: str(offer.start_date, 40), target_base: str(String(offer.target_base ?? ''), 12),
    },
    messages,
    summary: cleanSummary(raw.summary),
    finished: Boolean(raw.finished),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

export function loadSession(jobId) {
  if (jobId == null) return null;
  return cleanSession(readAll().sessions[String(jobId)]);
}

export function saveSession(jobId, session) {
  if (jobId == null) return false;
  const data = readAll();
  const clean = cleanSession({ ...session, updatedAt: new Date().toISOString() });
  if (!clean) return false;
  data.sessions[String(jobId)] = clean;
  const keys = Object.keys(data.sessions)
    .sort((a, b) => String(data.sessions[b].updatedAt).localeCompare(String(data.sessions[a].updatedAt)));
  for (const k of keys.slice(MAX_SESSIONS)) delete data.sessions[k];
  return writeAll(data);
}

export function clearSession(jobId) {
  const data = readAll();
  delete data.sessions[String(jobId)];
  writeAll(data);
}

// The transcript as the API wants it (the recruiter's words only; coaching stays local).
export function historyForApi(messages) {
  return (messages || []).map((m) => ({ role: m.role, content: m.content }));
}

export function turnsTaken(messages) {
  return (messages || []).filter((m) => m.role === 'user' && String(m.content || '').trim()).length;
}

// Pure helpers for the Company intel tab. The server validates and normalises
// the intel (GET /api/jobs/{id}/company-intel); these only shape it for display
// and stay defensive, so an older or partial payload still renders.
import { isHttpUrl } from '../../lib';

export const SENTIMENT = {
  positive: { label: 'Positive', dot: 'bg-success' },
  neutral: { label: 'Neutral', dot: 'bg-ink-muted' },
  negative: { label: 'Negative', dot: 'bg-danger' },
};

// Hiring signal (growing / steady / shrinking) and the stored headcount column
// (growing / stable / shrinking) are shown with the same words.
export const TREND_LABEL = { growing: 'Growing', steady: 'Steady', stable: 'Steady', shrinking: 'Shrinking' };

export const STATUS_LABEL = {
  saved: 'Saved', applied: 'Applied', screen: 'Screen', interview: 'Interview',
  offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "2026-11-18" -> "18 Nov 2026", "2026-11" -> "Nov 2026", "2026" -> "2026". Anything else -> ''.
export function formatIntelDate(value) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(String(value ?? ''));
  if (!m) return '';
  const month = m[2] ? MONTHS[Number(m[2]) - 1] : null;
  if (m[2] && !month) return '';
  if (m[3]) return `${Number(m[3])} ${month} ${m[1]}`;
  return month ? `${month} ${m[1]}` : m[1];
}

const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');
const index = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

// Sources the page can link to: http(s) only, with the domain the server derived.
export function cleanSources(sources) {
  return asArray(sources)
    .map((s) => (s && isHttpUrl(s.url) && text(s.domain)
      ? { title: text(s.title) || s.domain, domain: s.domain, url: String(s.url).trim(), date: text(s.date) || null }
      : null));
}

// The view with every list present and every item an object. Older records may
// hold plain strings (news, competitors, risk flags); they become {headline} etc.
export function normalizeView(view) {
  const v = view && typeof view === 'object' ? view : {};
  const items = (list, key) => asArray(list)
    .map((item) => (typeof item === 'string' ? { [key]: item } : item))
    .filter((item) => item && typeof item === 'object' && text(item[key]))
    .map((item) => ({ ...item, source: index(item.source) }));
  const signals = v.signals && typeof v.signals === 'object' ? v.signals : {};
  const interview = v.interview && typeof v.interview === 'object' ? v.interview : {};
  return {
    company: text(v.company),
    hasData: Boolean(v.has_data),
    basis: text(v.basis) || null,
    updatedAt: text(v.updated_at) || null,
    sources: cleanSources(v.sources),
    summary: v.summary && text(v.summary.text)
      ? { text: v.summary.text, sources: asArray(v.summary.sources).map(index).filter((i) => i !== null) }
      : null,
    textNotes: text(v.text_notes) || null,
    facts: asArray(v.facts).filter((f) => f && text(f.label) && (text(f.value) || typeof f.value === 'number'))
      .map((f) => ({ ...f, value: String(f.value), source: index(f.source) })),
    rating: v.rating && typeof v.rating.value === 'number' ? { value: v.rating.value, source: index(v.rating.source) } : null,
    headcountTrend: TREND_LABEL[v.headcount_trend] ? v.headcount_trend : null,
    recentLayoffs: typeof v.recent_layoffs === 'boolean' ? v.recent_layoffs : null,
    culture: v.culture && text(v.culture.text) ? { text: v.culture.text, source: index(v.culture.source) } : null,
    competitors: items(v.competitors, 'name').map((c) => ({
      ...c, comparison: text(c.comparison) || null, pipelineJobs: asArray(c.pipeline_jobs).filter((j) => j && j.id != null),
    })),
    news: items(v.news, 'headline').map((n) => ({
      ...n, date: text(n.date) || null, sentiment: SENTIMENT[n.sentiment] ? n.sentiment : null,
    })),
    riskFlags: items(v.risk_flags, 'text'),
    signals: {
      hiring: signals.hiring && TREND_LABEL[signals.hiring.trend]
        ? { ...signals.hiring, evidence: text(signals.hiring.evidence) || null, source: index(signals.hiring.source) }
        : null,
      layoffs: items(signals.layoffs, 'text'),
      leadership: items(signals.leadership, 'text'),
      launches: items(signals.launches, 'text'),
    },
    interview: {
      values: items(interview.values, 'text'),
      process: interview.process && text(interview.process.text)
        ? { text: interview.process.text, source: index(interview.process.source) } : null,
      questions: items(interview.questions, 'text'),
    },
    compare: asArray(v.compare).filter((r) => r && text(r.company)),
    compareWithoutData: Number.isInteger(v.compare_without_data) ? v.compare_without_data : 0,
    searchConfigured: Boolean(v.search_configured),
    refreshCost: v.refresh_cost && typeof v.refresh_cost === 'object' ? v.refresh_cost : null,
  };
}

export const hasSignals = (s) => Boolean(s.hiring || s.layoffs.length || s.leadership.length || s.launches.length);
export const hasInterview = (i) => Boolean(i.values.length || i.process || i.questions.length);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What a lookup costs, in words, for the button's note.
export function costNote(view) {
  if (!view.searchConfigured) {
    return 'No web search key: 1 AI call that answers from the model’s own knowledge, without sources.';
  }
  const searches = view.refreshCost?.searches || 6;
  const extra = view.refreshCost?.salary_search ? ' (plus 1 salary search for this role)' : '';
  return `Uses ${plural(searches, 'web search', 'web searches')}${extra} and 1 AI call.`;
}

// Where the intel came from, in one line.
export function basisNote(view) {
  if (view.basis === 'web_search') {
    return view.sources.length
      ? `From ${plural(view.sources.length, 'web search result')}, cited beside each fact.`
      : 'From web search.';
  }
  if (view.basis === 'model_memory') return 'From the AI model’s general knowledge, not from web sources.';
  if (view.basis === 'legacy') return 'From an older lookup that did not record its sources.';
  return '';
}

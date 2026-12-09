import { useState } from 'react';
import { Loader2, Plus, Zap } from 'lucide-react';
import { api } from '../../lib';
import TagInput from '../TagInput';
import ListEditor from '../ListEditor';
import { friendlyErr, SMALL_BTN_CLS } from './settingsApi';

// Target companies (tag input) + AI "Suggest companies".
export function CompaniesField({ companies, onChange }) {
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState(null);
  const [error, setError] = useState('');
  const list = companies || [];

  const suggest = async () => {
    setBusy(true); setSuggestions(null); setError('');
    try {
      const res = await api('/api/settings/suggest-companies', { method: 'POST' });
      const existing = new Set(list.map((s) => s.toLowerCase()));
      const found = (Array.isArray(res?.companies) ? res.companies : [])
        .map((s) => (typeof s === 'string' ? { name: s, reason: '' } : s))
        .filter((s) => s?.name && !existing.has(String(s.name).toLowerCase()));
      setSuggestions(found);
    } catch (e) {
      setError(`Could not suggest companies: ${friendlyErr(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const add = (names) => onChange([...new Set([...list, ...names])]);

  return (
    <div>
      <TagInput
        label="Target companies"
        hint="Optional. Leave empty to treat all companies equally; add companies to prioritise them in scoring and analysis."
        placeholder="e.g. Acme Corp"
        values={list}
        onChange={onChange}
      />
      <div className="mt-2">
        <button type="button" onClick={suggest} disabled={busy} className={SMALL_BTN_CLS}>
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
          {busy ? 'Researching…' : 'Suggest companies'}
        </button>
        <span className="ml-2 text-xs text-ink-2">Uses your saved profile and an AI call.</span>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}
      <div role="status">
        {suggestions && suggestions.length === 0 && (
          <p className="mt-2 text-sm text-ink-2">No new suggestions. Everything recommended is already in your list.</p>
        )}
        {suggestions && suggestions.length > 0 && (
          <div className="mt-3 p-3 bg-surface-2 border border-hairline rounded-lg space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-200">{suggestions.length} suggested</span>
              <div className="flex gap-2">
                <button type="button" className={SMALL_BTN_CLS} onClick={() => { add(suggestions.map((s) => s.name)); setSuggestions(null); }}>Add all</button>
                <button type="button" className={`${SMALL_BTN_CLS} !border-transparent !bg-transparent !text-ink-2 hover:!text-white`} onClick={() => setSuggestions(null)}>Dismiss</button>
              </div>
            </div>
            <ul className="space-y-1.5">
              {suggestions.map((s) => (
                <li key={s.name} className="flex items-start gap-2">
                  <button
                    type="button"
                    className={`${SMALL_BTN_CLS} shrink-0`}
                    aria-label={`Add ${s.name}`}
                    onClick={() => { add([s.name]); setSuggestions((prev) => prev.filter((x) => x.name !== s.name)); }}
                  >
                    <Plus size={13} aria-hidden="true" /> Add
                  </button>
                  <span className="text-sm text-slate-200 pt-1.5 min-w-0">
                    {s.name}{s.reason && <span className="text-ink-2"> · {s.reason}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// Search queries (list editor) + AI "Suggest queries".
export function QueriesField({ queries, onChange }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const list = queries || [];

  const suggest = async () => {
    setBusy(true); setNote(''); setError('');
    try {
      const res = await api('/api/settings/suggest-queries', { method: 'POST' });
      const existing = new Set(list.map((q) => q.trim().toLowerCase()));
      const fresh = (Array.isArray(res?.queries) ? res.queries : [])
        .map((q) => String(q).trim())
        .filter((q) => q && !existing.has(q.toLowerCase()));
      if (fresh.length) {
        onChange([...list.filter((q) => q.trim()), ...fresh]);
        setNote(`Added ${fresh.length} suggested ${fresh.length === 1 ? 'query' : 'queries'}. Remove any you don't want, then save.`);
      } else {
        setNote('No new queries. All suggestions are already in your list.');
      }
    } catch (e) {
      setError(`Could not suggest queries: ${friendlyErr(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <ListEditor
        legend="Search queries"
        hint="Each query is run against the web-search provider when Spotlight looks for new jobs."
        items={list}
        onChange={onChange}
        itemLabel="Query"
        addLabel="Add query"
        placeholder="e.g. staff engineer remote site:greenhouse.io"
        emptyText="No search queries yet."
      >
        <button type="button" onClick={suggest} disabled={busy} className={SMALL_BTN_CLS}>
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Zap size={13} aria-hidden="true" />}
          {busy ? 'Generating…' : 'Suggest queries'}
        </button>
      </ListEditor>
      {error && <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}
      <p role="status" className={note ? 'mt-2 text-sm text-emerald-300' : 'sr-only'}>{note}</p>
    </div>
  );
}

// "Where to look": used by the Settings Search tab and the setup wizard.
export default function SearchFields({ companies, onCompaniesChange, queries, onQueriesChange }) {
  return (
    <div className="space-y-6">
      <CompaniesField companies={companies} onChange={onCompaniesChange} />
      <QueriesField queries={queries} onChange={onQueriesChange} />
    </div>
  );
}

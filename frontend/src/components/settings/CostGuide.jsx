import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MODEL_OPTIONS, RECOMMENDED_MODELS } from '../../lib';
import { FOCUS_RING, INPUT_CLS } from './settingsApi';
import { formatUsd, MODEL_KEY_PROVIDER, modelLabel, PROVIDER_NAMES } from './modelChoice';
import useCostGuide from './useCostGuide';

const num = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString('en-US') : '—');
const perMillion = (p) => `$${Number(p).toFixed(2)}`;

/**
 * "What typical actions cost": the server's cost guide for one model, as a
 * compact table (action, estimated cost) that expands to calls and token
 * counts. `defaultModel` follows the primary provider's model ('' = the model
 * the next AI call would use); `notSetUp` says it is only the recommended one
 * because the provider has no key yet. The model picker compares others.
 */
export default function CostGuide({ defaultModel, notSetUp = false }) {
  const id = useId();
  const [picked, setPicked] = useState('');
  const [expanded, setExpanded] = useState(false);
  const model = picked || defaultModel || '';
  const { guide, loading, error } = useCostGuide(model);
  const shownModel = guide?.model || model;
  const local = Boolean(guide?.local);
  const priced = Boolean(guide?.priced);

  const cost = (usd) => {
    if (local) return 'Free';
    return formatUsd(usd) ?? '—';
  };

  return (
    <section aria-labelledby={`${id}-title`} className="mt-6 rounded-xl border border-hairline bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-[60ch]">
          <h3 id={`${id}-title`} className="text-sm font-semibold text-ink">What typical actions cost</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-2" aria-live="polite">
            {loading ? 'Working out the estimate…' : guide ? (
              <>
                Estimates for <span className="text-ink">{modelLabel(shownModel) || shownModel}</span>, based on your own jobs and résumé.
                {(guide.ready === false || (!picked && notSetUp)) && ' It is the recommended model; add a key to use it.'}
              </>
            ) : error}
          </p>
        </div>
        <div className="w-full sm:w-64">
          <label htmlFor={`${id}-model`} className="block text-sm font-medium text-ink-soft mb-1.5">Show costs for</label>
          <select
            id={`${id}-model`}
            className={INPUT_CLS}
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
          >
            <option value="">{defaultModel ? `${modelLabel(defaultModel)} (primary)` : 'Your current model'}</option>
            {Object.entries(MODEL_OPTIONS).map(([key, options]) => (
              <optgroup key={key} label={PROVIDER_NAMES[MODEL_KEY_PROVIDER[key]]}>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}{o.value === RECOMMENDED_MODELS[key] ? ' (recommended)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      {guide && (
        <>
          {local && <p className="mt-3 text-sm text-ink-2">Ollama runs on this computer, so there are no API charges. Token counts still show how much work each action is.</p>}
          {!local && !priced && <p className="mt-3 text-sm text-warning">No price data for this model.</p>}
          {/* Compact: costs sit close to their labels; expanded: room for the token columns. */}
          <div className={`mt-3 overflow-x-auto ${expanded ? '' : 'max-w-2xl'}`}>
            <table className={`w-full text-left text-sm transition-opacity ${loading ? 'opacity-60' : ''}`}>
              <caption className="sr-only">Estimated cost of typical actions with {modelLabel(shownModel) || shownModel}</caption>
              <thead>
                <tr className="text-ink-2 border-b border-hairline">
                  <th scope="col" className="py-2 pr-3 font-medium">Action</th>
                  {expanded && (
                    <>
                      <th scope="col" className="py-2 px-3 font-medium text-right whitespace-nowrap">AI calls</th>
                      <th scope="col" className="py-2 px-3 font-medium text-right whitespace-nowrap">Tokens in</th>
                      <th scope="col" className="py-2 px-3 font-medium text-right whitespace-nowrap">Tokens out</th>
                    </>
                  )}
                  <th scope="col" className="py-2 pl-3 font-medium text-right whitespace-nowrap">Estimated cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {guide.actions.map((a) => (
                  <tr key={a.id}>
                    <th scope="row" className="py-2 pr-3 font-normal text-ink">{a.label}</th>
                    {expanded && (
                      <>
                        <td className="py-2 px-3 text-right tabular-nums text-ink-2">{num(a.calls)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-ink-2">{num(a.input_tokens)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-ink-2">{num(a.output_tokens)}</td>
                      </>
                    )}
                    <td className="py-2 pl-3 text-right tabular-nums text-ink whitespace-nowrap">{cost(a.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-1">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={`${id}-details`}
              onClick={() => setExpanded((v) => !v)}
              className={`inline-flex items-center gap-1 min-h-11 px-2 -mx-2 rounded-lg text-sm text-info hover:text-ink ${FOCUS_RING}`}
            >
              <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
              {expanded ? 'Hide token counts' : 'Show token counts'}
            </button>
          </div>
          <div id={`${id}-details`} hidden={!expanded} className="text-sm leading-relaxed text-ink-2 max-w-[75ch] space-y-1">
            <p>{guide.note}</p>
            {guide.price_per_mtok && (
              <p>
                Prices used: {perMillion(guide.price_per_mtok.input)} per million input tokens and{' '}
                {perMillion(guide.price_per_mtok.output)} per million output tokens.
              </p>
            )}
            <p>Chat, interview practice and the pipeline analysis run on your chat provider.</p>
          </div>
        </>
      )}
    </section>
  );
}

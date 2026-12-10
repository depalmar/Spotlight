import { useId } from 'react';
import { FOCUS_RING } from './settingsApi';
import { formatUsd, modelLabel } from './modelChoice';
import useCostGuide from './useCostGuide';

/**
 * Opt-in setting AUTO_AI_EXPOSURE ('true' | 'false' in the env form), with the
 * estimated cost of one estimate for `costModel` ('' = the model the next AI
 * call would use) from the cost guide.
 */
export default function AutoAiExposure({ env, setEnv, costModel, aiReady = true }) {
  const id = useId();
  const { guide, loading } = useCostGuide(costModel);
  const action = guide?.actions?.find((a) => a.id === 'ai_risk');
  const name = modelLabel(guide?.model) || guide?.model || 'your model';
  let cost;
  if (loading) cost = 'Working out the cost per job…';
  else if (!guide) cost = 'The cost per job is not available right now.';
  else if (guide.local) cost = 'No API charges with Ollama: it runs on this computer.';
  else if (action?.cost_usd == null) cost = `No price data for ${name}, so the cost per job is unknown.`;
  else cost = `Estimated cost: about ${formatUsd(action.cost_usd)} per job with ${name}.`;
  const checked = env.AUTO_AI_EXPOSURE === 'true';
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        aria-describedby={`${id}-what ${id}-cost`}
        onChange={(e) => setEnv({ ...env, AUTO_AI_EXPOSURE: e.target.checked ? 'true' : 'false' })}
        className={`mt-0.5 w-5 h-5 shrink-0 rounded-sm accent-info ${FOCUS_RING}`}
      />
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium text-ink-soft cursor-pointer">
          Estimate AI exposure automatically for new top matches
        </label>
        <p id={`${id}-what`} className="mt-1 text-sm leading-relaxed text-ink-2 max-w-[75ch]">
          When a job is scored at Fit 70 or more and has no estimate yet, Spotlight makes one estimate in the
          background, one job at a time. A job that already has an estimate is never estimated again unless you ask. Off by default.
        </p>
        <p id={`${id}-cost`} className="mt-1 text-sm leading-relaxed text-ink">
          {cost}
          {!aiReady && <span className="text-warning"> It needs an AI provider first (AI &amp; keys tab).</span>}
        </p>
      </div>
    </div>
  );
}

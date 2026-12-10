import { MODEL_OPTIONS, RECOMMENDED_MODELS } from '../../lib';
import { TextField } from './Fields';
import { displayModel, hasUsableKey, MODEL_KEY_PROVIDER, PROVIDER_NAMES } from './modelChoice';

const SHORT_NAMES = { anthropic: 'an Anthropic', gemini: 'a Google (Gemini)', openai: 'an OpenAI' };

/**
 * One provider's model. "Not set" (and disabled) until the provider has a usable
 * key, saved or just typed; then the saved choice, or else the recommended model,
 * which is labelled "(recommended)".
 */
export default function ModelSelect({ modelKey, label, env, setEnv, containerClassName = '' }) {
  const provider = MODEL_KEY_PROVIDER[modelKey];
  const ready = hasUsableKey(env, provider);
  const consoleMode = provider === 'anthropic' && (env.ANTHROPIC_AUTH || 'api_key') === 'console';
  const hint = ready
    ? undefined
    : consoleMode
      ? `Sign in to the Claude Console to choose a model for ${PROVIDER_NAMES[provider]}.`
      : `Add ${SHORT_NAMES[provider]} key to choose a model.`;
  return (
    <TextField
      as="select"
      label={label}
      hint={hint}
      containerClassName={containerClassName}
      value={displayModel(env, modelKey)}
      disabled={!ready}
      className="disabled:cursor-not-allowed disabled:text-ink-2"
      onChange={(e) => setEnv({ ...env, [modelKey]: e.target.value })}
    >
      {!ready && <option value="">Not set</option>}
      {ready && MODEL_OPTIONS[modelKey].map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}{o.value === RECOMMENDED_MODELS[modelKey] ? ' (recommended)' : ''}
        </option>
      ))}
    </TextField>
  );
}

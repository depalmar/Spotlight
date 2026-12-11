import { useId } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, XCircle } from 'lucide-react';
import { FOCUS_RING, HINT_CLS, INPUT_CLS, KEY_LINKS } from './settingsApi';
import { displayModel, isTypedKey } from './modelChoice';

const keyIsSet = (v) => !!(v && String(v).trim());

// Password field for one API key, with a Set / Not set chip and a "Get a key" link.
export function KeyField({ label, envKey, env, setEnv, placeholder, hint, children }) {
  const id = useId();
  const isSet = keyIsSet(env[envKey]);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-1.5">
        <label htmlFor={id} className="text-sm font-medium text-ink-soft">{label}</label>
        <div className="flex items-center gap-3">
          <span className={`text-xs px-2 py-0.5 rounded-full border ${isSet ? 'bg-success-soft text-success border-success-line' : 'bg-surface-3 text-ink-2 border-hairline-strong'}`}>
            {isSet ? 'Set' : 'Not set'}
          </span>
          {KEY_LINKS[envKey] && (
            <a href={KEY_LINKS[envKey]} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-xs text-info underline hover:decoration-2 rounded-sm ${FOCUS_RING}`}>
              Get a key <ExternalLink size={11} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
      </div>
      <input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={`${INPUT_CLS} font-mono`}
        value={env[envKey] || ''}
        onChange={(e) => setEnv({ ...env, [envKey]: e.target.value })}
      />
      {hint && <p id={`${id}-hint`} className={HINT_CLS}>{hint}</p>}
      {children}
    </div>
  );
}

export function TestResult({ result }) {
  return (
    <span role="status" className="min-w-0">
      {result && (
        <span className={`inline-flex items-start gap-1.5 text-sm ${result.status === 'ok' ? 'text-success' : 'text-danger'}`}>
          {result.status === 'ok'
            ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            : <XCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />}
          <span className="break-words min-w-0">{result.status === 'ok' ? 'Working: ' : 'Failed: '}{result.message}</span>
        </span>
      )}
    </span>
  );
}

// "Test key" button + result. `tests` comes from useKeyTests(). `keyValue` is the
// key field's value: typed and not saved yet, that key is tested as typed (the
// server uses it once and keeps nothing); a masked value tests the saved key.
// `needsSave` (Console sign-in, Ollama) says those tests read the saved settings.
export function KeyTest({ provider, tests, keyValue, model, label = 'Test key', needsSave = false }) {
  if (!tests) return null;
  const busy = tests.testing === provider;
  const typed = isTypedKey(keyValue);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <button
        type="button"
        onClick={() => tests.run(provider, { key: keyValue, model })}
        disabled={busy}
        className={`inline-flex items-center min-h-9 px-3 bg-surface-3 hover:bg-hairline-strong disabled:opacity-50 text-ink rounded-lg text-xs font-medium border border-hairline-strong transition-colors ${FOCUS_RING}`}
      >
        {busy ? 'Testing…' : label}
      </button>
      {typed && !busy && <span className="text-sm leading-relaxed text-ink-2">Tests the key you typed. Select Save to keep it.</span>}
      {needsSave && !busy && <span className="text-sm leading-relaxed text-ink-2">Tests the saved settings. Save first if you just changed them.</span>}
      <TestResult result={tests.results[provider]} />
    </div>
  );
}

function AnthropicConnection({ env, setEnv, tests, needsSave }) {
  const mode = env.ANTHROPIC_AUTH || 'api_key';
  const profile = env.ANTHROPIC_CONSOLE_ACTIVE_PROFILE || 'default';
  const id = useId();
  return (
    <fieldset className="space-y-3 min-w-0">
      <legend className="block text-sm font-medium text-ink-soft mb-2">Anthropic (Claude): how to connect</legend>
      <div className="flex flex-wrap gap-2">
        {[
          ['api_key', 'API key'],
          ['console', 'Claude Console sign-in (no key)'],
        ].map(([value, label]) => {
          const selected = mode === value;
          return (
            <label
              key={value}
              className={`flex items-center gap-2 min-h-11 px-3 rounded-lg border text-sm cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus ${selected ? 'border-info-line bg-info-soft text-ink' : 'border-hairline-strong text-ink-soft hover:bg-surface-3'}`}
            >
              <input
                type="radio"
                name={`${id}-anthropic-auth`}
                value={value}
                checked={selected}
                onChange={() => setEnv({ ...env, ANTHROPIC_AUTH: value })}
                className="accent-info"
              />
              {label}
            </label>
          );
        })}
      </div>
      <p className="text-sm text-ink-2">
        Both options are pay-as-you-go Claude API billing. A Claude Pro or Max (claude.ai) subscription can&apos;t be used by third-party apps like Spotlight.
        Max, Ultra and Team plans do include monthly API credits that work here:{' '}
        <a className="text-info underline hover:decoration-2" href="https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers" target="_blank" rel="noreferrer noopener">how to claim them</a>.
      </p>

      {mode === 'console' ? (
        <div className="rounded-lg border border-hairline bg-surface-2 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm">
            {env.ANTHROPIC_CONSOLE_SIGNED_IN === 'true' ? (
              <>
                <CheckCircle2 size={16} className="text-success shrink-0" aria-hidden="true" />
                <span className="text-ink">Sign-in found (profile <code className="font-mono text-xs">{profile}</code>)</span>
              </>
            ) : (
              <>
                <AlertCircle size={16} className="text-warning shrink-0" aria-hidden="true" />
                <span className="text-ink">No sign-in found (profile <code className="font-mono text-xs">{profile}</code>)</span>
              </>
            )}
          </div>
          <ol className="list-decimal ml-5 text-sm text-ink-soft space-y-1">
            <li>
              Install Anthropic&apos;s <code className="font-mono text-xs">ant</code> CLI (Windows: a zip from{' '}
              <a className={`text-info underline hover:decoration-2 rounded-sm ${FOCUS_RING}`} href="https://github.com/anthropics/anthropic-cli/releases" target="_blank" rel="noreferrer">its releases page</a>; macOS: <code className="font-mono text-xs">brew install anthropics/tap/ant</code>).
            </li>
            <li>In a terminal, run <code className="font-mono text-xs">ant auth login</code> and sign in with your Claude Console account in the browser.</li>
            <li>Save here, then use <strong>Test sign-in</strong>.</li>
          </ol>
          <div>
            <label htmlFor={`${id}-profile`} className="block text-xs font-medium text-ink-2 mb-1">Profile (optional)</label>
            <input
              id={`${id}-profile`}
              type="text"
              placeholder="Leave blank to use your active profile"
              className={`${INPUT_CLS} max-w-sm font-mono`}
              value={env.ANTHROPIC_CONSOLE_PROFILE || ''}
              onChange={(e) => setEnv({ ...env, ANTHROPIC_CONSOLE_PROFILE: e.target.value.trim() })}
            />
          </div>
          <KeyTest provider="anthropic" tests={tests} label="Test sign-in" model={displayModel(env, 'CLAUDE_MODEL')} needsSave={needsSave} />
        </div>
      ) : (
        <KeyField label="Anthropic API key" envKey="ANTHROPIC_API_KEY" env={env} setEnv={setEnv} placeholder="sk-ant-...">
          <KeyTest provider="anthropic" tests={tests} keyValue={env.ANTHROPIC_API_KEY} model={displayModel(env, 'CLAUDE_MODEL')} />
        </KeyField>
      )}
    </fieldset>
  );
}

/**
 * Everything needed to connect ONE AI provider. Used by the Settings "AI & keys"
 * tab (once per provider) and by the setup wizard (for the chosen provider).
 * Pass `tests={null}` to hide the test buttons (the wizard has its own Save + Test).
 */
export default function ProviderConnection({ provider, env, setEnv, tests = null, needsSave = false }) {
  if (provider === 'anthropic') return <AnthropicConnection env={env} setEnv={setEnv} tests={tests} needsSave={needsSave} />;
  if (provider === 'openai') {
    return (
      <KeyField label="OpenAI API key" envKey="OPENAI_API_KEY" env={env} setEnv={setEnv} placeholder="sk-proj-...">
        <KeyTest provider="openai" tests={tests} keyValue={env.OPENAI_API_KEY} model={displayModel(env, 'GPT_MODEL')} />
      </KeyField>
    );
  }
  if (provider === 'gemini') {
    return (
      <KeyField label="Google (Gemini) API key" envKey="GOOGLE_API_KEY" env={env} setEnv={setEnv} placeholder="AIzaSy...">
        <KeyTest provider="gemini" tests={tests} keyValue={env.GOOGLE_API_KEY} model={displayModel(env, 'GEMINI_MODEL')} />
      </KeyField>
    );
  }
  if (provider === 'ollama') {
    return (
      <div className="rounded-lg border border-hairline bg-surface-2 p-4 text-sm text-ink-soft space-y-2">
        <p className="font-medium text-ink">Ollama runs models on this computer. No key, no billing.</p>
        <p>
          Install Ollama, pull a model (<code className="font-mono text-xs">ollama pull llama3.1</code>) and keep it running. Spotlight uses{' '}
          <code className="font-mono text-xs">OLLAMA_BASE_URL</code> and <code className="font-mono text-xs">OLLAMA_MODEL</code> from your <code className="font-mono text-xs">.env</code> file
          (defaults: <code className="font-mono text-xs">http://localhost:11434</code>, <code className="font-mono text-xs">llama3.1</code>).
        </p>
        <p>
          A local model is slower than a cloud one. Without a GPU that Ollama can use, scoring a job can take about a minute and
          tailoring a résumé a few minutes. By default Spotlight waits up to 10 minutes for each reply; change it with{' '}
          <code className="font-mono text-xs">OLLAMA_TIMEOUT</code> (seconds) in <code className="font-mono text-xs">.env</code>.
        </p>
        <KeyTest provider="ollama" tests={tests} label="Test Ollama" needsSave={needsSave} />
      </div>
    );
  }
  return null;
}

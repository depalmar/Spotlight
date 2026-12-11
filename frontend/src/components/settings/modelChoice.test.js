import { describe, expect, it } from 'vitest';
import {
  aiStatus, displayModel, envForSave, formatUsd, hasUsableKey, initialSetupProvider, isTypedKey, modelForSave,
} from './modelChoice';

const MASKED = 'sk-a••••••••1234';
const base = { AI_PROVIDER: 'gemini', ANTHROPIC_AUTH: 'api_key', ANTHROPIC_API_KEY: '', GOOGLE_API_KEY: '', OPENAI_API_KEY: '' };

describe('model defaults', () => {
  it('shows "Not set" until the provider has a key, then the recommended model', () => {
    expect(displayModel(base, 'GEMINI_MODEL')).toBe('');
    expect(displayModel({ ...base, GOOGLE_API_KEY: 'AIza-typed' }, 'GEMINI_MODEL')).toBe('gemini-4-hydrogen');
    expect(displayModel({ ...base, GOOGLE_API_KEY: MASKED, GEMINI_MODEL: 'gemini-4-carbon' }, 'GEMINI_MODEL')).toBe('gemini-4-carbon');
  });

  it('keeps a saved choice when there is no key, and never invents one', () => {
    const env = { ...base, GPT_MODEL: 'gpt-6.2-sol' };
    expect(displayModel(env, 'GPT_MODEL')).toBe('');
    expect(modelForSave(env, 'GPT_MODEL')).toBe('gpt-6.2-sol');
    expect(modelForSave(base, 'GPT_MODEL')).toBe('');
    expect(modelForSave({ ...base, GPT_MODEL: 'gpt-4o' }, 'GPT_MODEL')).toBe('');
  });

  it('saves the recommended model once a key is present', () => {
    const saved = envForSave({ ...base, ANTHROPIC_API_KEY: 'sk-ant-typed' });
    expect(saved.CLAUDE_MODEL).toBe('claude-sonnet-5-5');
    expect(saved.GEMINI_MODEL).toBe('');
    expect(saved.GPT_MODEL).toBe('');
  });

  it('a Console sign-in counts as a usable key for Anthropic', () => {
    const env = { ...base, ANTHROPIC_AUTH: 'console', ANTHROPIC_CONSOLE_SIGNED_IN: 'true' };
    expect(hasUsableKey(env, 'anthropic')).toBe(true);
    expect(hasUsableKey({ ...env, ANTHROPIC_CONSOLE_SIGNED_IN: 'false', ANTHROPIC_API_KEY: MASKED }, 'anthropic')).toBe(false);
    expect(hasUsableKey(base, 'ollama')).toBe(true);
  });

  it('tells typed keys from the masked saved one', () => {
    expect(isTypedKey('sk-ant-typed')).toBe(true);
    expect(isTypedKey(MASKED)).toBe(false);
    expect(isTypedKey('  ')).toBe(false);
    expect(isTypedKey(undefined)).toBe(false);
  });
});

describe('aiStatus', () => {
  it('says what is missing', () => {
    const s = aiStatus(base);
    expect(s.ready).toBe(false);
    expect(s.message).toBe('AI features are off: Google (Gemini) has no API key yet. Add one below to score jobs and write documents.');
    expect(aiStatus({ ...base, AI_PROVIDER: 'anthropic', ANTHROPIC_AUTH: 'console' }).message).toContain('no Claude Console sign-in yet');
  });

  it('names the model in use, or the fallback provider', () => {
    expect(aiStatus({ ...base, GOOGLE_API_KEY: MASKED }).message).toBe('AI features use Gemini 4 Hydrogen.');
    const fallback = aiStatus({ ...base, OPENAI_API_KEY: MASKED, GPT_MODEL: 'gpt-6.2-sol' });
    expect(fallback.ready).toBe(true);
    expect(fallback.message).toContain('so AI features use GPT-6.2 Sol instead');
    expect(aiStatus({ ...base, AI_PROVIDER: 'ollama' }).ready).toBe(true);
  });

  it('keeps Ollama local even with a cloud key saved', () => {
    const s = aiStatus({ ...base, AI_PROVIDER: 'ollama', GOOGLE_API_KEY: MASKED });
    expect(s.provider).toBe('ollama');
    expect(s.message).toBe('AI features use Ollama on this computer, never a cloud provider. Keep it running.');
    // A chat provider without a key cannot be used, so chat stays on Ollama too.
    expect(aiStatus({ ...base, AI_PROVIDER: 'ollama', CHAT_AI_PROVIDER: 'openai' }).message).toContain('never a cloud provider');
  });

  it('names a cloud chat provider chosen next to Ollama', () => {
    const s = aiStatus({ ...base, AI_PROVIDER: 'ollama', CHAT_AI_PROVIDER: 'gemini', GOOGLE_API_KEY: MASKED });
    expect(s.provider).toBe('ollama');
    expect(s.message).toContain('except chat, practice sessions and the AI analysis, which use Google (Gemini)');
  });
});

describe('setup wizard provider', () => {
  it('is preselected only when a provider already has credentials', () => {
    expect(initialSetupProvider(base, true)).toBe(null);
    expect(initialSetupProvider({ ...base, OPENAI_API_KEY: MASKED }, true)).toBe('openai');
    expect(initialSetupProvider({ ...base, GOOGLE_API_KEY: MASKED, OPENAI_API_KEY: MASKED }, true)).toBe('gemini');
    expect(initialSetupProvider({ ...base, AI_PROVIDER: 'ollama' }, true)).toBe('ollama');
    expect(initialSetupProvider({ ...base, OPENAI_API_KEY: MASKED }, false)).toBe(null);
  });
});

describe('formatUsd', () => {
  it.each([
    [null, null], [-1, null], [0, '$0'], [0.0004, 'under $0.001'], [0.0042, '$0.004'], [0.042, '$0.042'], [1.234, '$1.23'],
  ])('%s -> %s', (usd, text) => expect(formatUsd(usd)).toBe(text));
});

import { describe, expect, it } from 'vitest';
import { describeError, errorText } from './errors';

const httpErr = (status, body) => Object.assign(new Error(body), { status });

describe('describeError', () => {
  it('maps a down server to a plain cause and next step', () => {
    const d = describeError(new TypeError('Failed to fetch'));
    expect(d.kind).toBe('network');
    expect(d.cause).toBe("Can't reach the Spotlight server.");
    expect(d.raw).toBe('Failed to fetch');
  });

  it('maps 429 to try again shortly', () => {
    const d = describeError(httpErr(429, '{"detail":"Too many jobs are being processed. Try again in a minute."}'));
    expect(d.kind).toBe('rate');
    expect(errorText('Could not add the job', httpErr(429, 'x'))).toBe('Could not add the job. Too many requests. Try again shortly.');
  });

  it('maps AI provider failures to Settings', () => {
    expect(describeError(httpErr(502, '{"detail":"AI scoring is currently unavailable."}')).next).toBe('Check your AI provider in Settings.');
    expect(describeError(new Error('Anthropic API key is invalid')).kind).toBe('ai');
  });

  it('shows the server sentence about a local model as it is', () => {
    const body = '{"detail":"Ollama did not answer within 600 seconds. A local model can be slow without a GPU: try a smaller model, give it longer with OLLAMA_TIMEOUT in .env, or let Ollama use a GPU."}';
    const d = describeError(httpErr(502, body));
    expect(d.kind).toBe('ai');
    expect(d.cause).toMatch(/^Ollama did not answer within 600 seconds\./);
    expect(d.next).toBe('');
    expect(errorText('Could not tailor the résumé', httpErr(502, '{"detail":"Ollama is not reachable. Start Ollama and try again."}')))
      .toBe('Could not tailor the résumé. Ollama is not reachable. Start Ollama and try again.');
    // Other text that merely mentions Ollama keeps the general advice.
    expect(describeError(new Error('ollama failed')).cause).toBe('The AI provider did not answer.');
  });

  it('maps search provider failures and timeouts', () => {
    expect(describeError(new Error('Brave API key missing')).kind).toBe('search');
    const abort = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
    expect(describeError(abort).kind).toBe('timeout');
  });

  it('keeps the server message for anything else, without a next step', () => {
    const d = describeError(httpErr(404, '{"detail":"Job not found"}'));
    expect(d).toMatchObject({ kind: 'other', cause: 'Job not found', next: '' });
    expect(errorText('Could not open it', httpErr(404, '{"detail":"Job not found"}'))).toBe('Could not open it. Job not found.');
  });
});

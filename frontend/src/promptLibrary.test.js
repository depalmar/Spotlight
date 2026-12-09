import { describe, expect, it } from 'vitest';
import { addPrompt, isSaved, loadPrompts, MAX_SAVED_PROMPTS, normalizePrompts, PROMPT_STORAGE_KEY, removePrompt } from './promptLibrary';

const fakeStorage = (initial = {}) => {
  const data = { ...initial };
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; }, data };
};

describe('prompt library', () => {
  it('adds newest first, trims, and de-duplicates ignoring case', () => {
    const s = fakeStorage();
    let list = addPrompt([], '  Which jobs   should I apply to first? ', s);
    list = addPrompt(list, 'Summarise my pipeline', s);
    list = addPrompt(list, 'which jobs should i apply to first?', s);
    expect(list.map((p) => p.text)).toEqual(['which jobs should i apply to first?', 'Summarise my pipeline']);
    expect(loadPrompts(s)).toEqual(list);
    expect(isSaved(list, 'SUMMARISE MY PIPELINE')).toBe(true);
    expect(isSaved(list, 'something else')).toBe(false);
  });

  it('ignores empty prompts and removes saved ones', () => {
    const s = fakeStorage();
    let list = addPrompt([], '   ', s);
    expect(list).toEqual([]);
    list = addPrompt(list, 'A', s);
    list = addPrompt(list, 'B', s);
    expect(removePrompt(list, 'a', s).map((p) => p.text)).toEqual(['B']);
  });

  it('caps the list and survives corrupt or missing storage', () => {
    const many = Array.from({ length: MAX_SAVED_PROMPTS + 10 }, (_, i) => `Prompt ${i}`);
    expect(normalizePrompts(many)).toHaveLength(MAX_SAVED_PROMPTS);
    expect(loadPrompts(fakeStorage({ [PROMPT_STORAGE_KEY]: '{not json' }))).toEqual([]);
    expect(loadPrompts(fakeStorage({ [PROMPT_STORAGE_KEY]: '{"a":1}' }))).toEqual([]);
    expect(loadPrompts(null)).toEqual([]);
    expect(addPrompt([], 'Works without storage', null)).toEqual([{ text: 'Works without storage' }]);
  });
});

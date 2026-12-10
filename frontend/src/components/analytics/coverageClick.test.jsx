// The Remote policy split under Search coverage opens the Dashboard filtered to an arrangement.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoveragePanel } from './Panels';

let root = null;
let host = null;
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = null;
});

const COVERAGE = {
  companies: [{ label: 'Acme', count: 3, pct: 100 }],
  remote: [{ key: 'remote', label: 'Remote', count: 2 }, { key: 'hybrid', label: 'Hybrid', count: 0 }, { key: 'unknown', label: 'Unknown', count: 1 }],
  concentration: null,
};

describe('CoveragePanel remote policy', () => {
  it('opens the matching Dashboard view; an empty arrangement is plain text', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const onOpenView = vi.fn();
    await act(async () => { root.render(<CoveragePanel coverage={COVERAGE} onOpenView={onOpenView} />); });
    const buttons = [...host.querySelectorAll('li button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Remote: 2', 'Unknown: 1 (needs checking)']);
    await act(async () => { buttons[0].click(); });
    expect(onOpenView).toHaveBeenCalledWith('policy-remote');
    await act(async () => { buttons[1].click(); });
    expect(onOpenView).toHaveBeenLastCalledWith('policy-unknown');
    expect([...host.querySelectorAll('li span')].some((s) => s.textContent === 'Hybrid: 0')).toBe(true);
  });
});

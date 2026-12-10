import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Toaster from './Toaster';
import { toast } from '../lib';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host; let root;
beforeEach(async () => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Toaster />); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const buttonNamed = (name) => [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);

describe('Toaster', () => {
  it('runs the action and skips onTimeout when Undo is pressed', async () => {
    const onUndo = vi.fn(); const onTimeout = vi.fn();
    await act(async () => { toast('Deleted “A”.', 'info', { action: { label: 'Undo', onClick: onUndo }, onTimeout }); });
    expect(host.textContent).toContain('Deleted “A”.');
    await act(async () => { buttonNamed('Undo').click(); });
    expect(onUndo).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(onTimeout).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain('Deleted');
  });

  it('closes an action toast after about 6 seconds and calls onTimeout once', async () => {
    const onTimeout = vi.fn();
    await act(async () => { toast('Moved.', 'info', { action: { label: 'Undo', onClick: () => {} }, onTimeout }); });
    await act(async () => { vi.advanceTimersByTime(5900); });
    expect(host.textContent).toContain('Moved.');
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(host.textContent).not.toContain('Moved.');
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('pauses while hovered, and shows raw details behind a disclosure', async () => {
    await act(async () => { toast('Could not score. The AI provider did not answer.', 'error', { details: 'HTTP 502 raw', duration: 1000 }); });
    const item = host.querySelector('[role="status"]');
    expect(item.querySelector('details summary').textContent).toBe('Details');
    expect(item.querySelector('pre').textContent).toBe('HTTP 502 raw');
    await act(async () => { item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(host.textContent).toContain('Could not score');
    await act(async () => { item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
    await act(async () => { vi.advanceTimersByTime(1100); });
    expect(host.textContent).not.toContain('Could not score');
  });
});

import { describe, expect, it } from 'vitest';

import config from '../vite.config.js';

describe('vite config', () => {
  it('forbids framing on the dev server and the preview server', () => {
    for (const block of [config.server, config.preview]) {
      expect(block.headers['X-Frame-Options']).toBe('DENY');
      expect(block.headers['Content-Security-Policy']).toBe("frame-ancestors 'none'");
    }
  });
});

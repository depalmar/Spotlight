import { useCallback, useState } from 'react';
import { testProviderKey } from './settingsApi';

// Live "Test key" state shared by the Settings AI tab and the wizard.
// results: { [provider]: {status: 'ok'|'error', message} | null }
// run(provider, { key, model }): `key` is the key field's value; a typed, unsaved
// key is tested as typed (and never stored), a masked one means "the saved key".
export default function useKeyTests() {
  const [testing, setTesting] = useState('');
  const [results, setResults] = useState({});
  const run = useCallback(async (provider, opts = {}) => {
    setTesting(provider);
    setResults((r) => ({ ...r, [provider]: null }));
    const res = await testProviderKey(provider, opts);
    setResults((r) => ({ ...r, [provider]: res }));
    setTesting('');
    return res;
  }, []);
  const clear = useCallback((provider) => setResults((r) => ({ ...r, [provider]: null })), []);
  return { testing, results, run, clear };
}

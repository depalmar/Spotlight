import { useCallback, useState } from 'react';
import { testProviderKey } from './settingsApi';

// Live "test saved key" state shared by the Settings AI tab and the wizard.
// results: { [provider]: {status: 'ok'|'error', message} | null }
export default function useKeyTests() {
  const [testing, setTesting] = useState('');
  const [results, setResults] = useState({});
  const run = useCallback(async (provider) => {
    setTesting(provider);
    setResults((r) => ({ ...r, [provider]: null }));
    const res = await testProviderKey(provider);
    setResults((r) => ({ ...r, [provider]: res }));
    setTesting('');
    return res;
  }, []);
  const clear = useCallback((provider) => setResults((r) => ({ ...r, [provider]: null })), []);
  return { testing, results, run, clear };
}

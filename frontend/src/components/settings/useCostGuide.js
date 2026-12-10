import { useEffect, useState } from 'react';
import { api } from '../../lib';

/**
 * GET /api/settings/cost-guide for one model ('' = the model the next AI call
 * would use). No AI is called. { guide, loading, error } where `guide` is null
 * until loaded and stays null when the endpoint is missing (older backend).
 */
export default function useCostGuide(model) {
  const [state, setState] = useState({ guide: null, loading: true, error: '', model });
  useEffect(() => {
    let cancelled = false;
    const query = model ? `?model=${encodeURIComponent(model)}` : '';
    api(`/api/settings/cost-guide${query}`)
      .then((guide) => { if (!cancelled) setState({ guide: guide && Array.isArray(guide.actions) ? guide : null, loading: false, error: '', model }); })
      .catch(() => { if (!cancelled) setState({ guide: null, loading: false, error: 'The cost guide is not available. Check that the backend is running and up to date.', model }); });
    return () => { cancelled = true; };
  }, [model]);
  // While a new model loads, report loading instead of the previous model's figures.
  return state.model === model ? state : { guide: null, loading: true, error: '', model };
}

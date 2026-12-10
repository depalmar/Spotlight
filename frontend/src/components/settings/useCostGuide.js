import { useEffect, useState } from 'react';
import { api } from '../../lib';

/**
 * GET /api/settings/cost-guide for one model ('' = the model the next AI call
 * would use). No AI is called. { guide, loading, error } where `guide` is null
 * until loaded and stays null when the endpoint is missing (older backend).
 */
export default function useCostGuide(model, practice = 0) {
  const key = `${model}|${practice}`;
  const [state, setState] = useState({ guide: null, loading: true, error: '', key });
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (model) params.set('model', model);
    if (practice > 0) params.set('practice', String(practice));
    const query = params.toString() ? `?${params}` : '';
    api(`/api/settings/cost-guide${query}`)
      .then((guide) => { if (!cancelled) setState({ guide: guide && Array.isArray(guide.actions) ? guide : null, loading: false, error: '', key }); })
      .catch(() => { if (!cancelled) setState({ guide: null, loading: false, error: 'The cost guide is not available. Check that the backend is running and up to date.', key }); });
    return () => { cancelled = true; };
  }, [model, practice, key]);
  // While a new model loads, report loading instead of the previous model's figures.
  return state.key === key ? state : { guide: null, loading: true, error: '', key };
}

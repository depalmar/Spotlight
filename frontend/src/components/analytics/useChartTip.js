import { useCallback, useRef, useState } from 'react';

// Hover and keyboard-focus readout for the HTML charts on Analytics.
// `bind(id, { follow })` returns the handlers for one mark; the readout is
// placed above the mark (or above the pointer when `follow` is set), inside
// the element that carries `ref`, and flips its anchor near either edge so it
// never spills out of the panel.
export default function useChartTip() {
  const ref = useRef(null);
  const [tip, setTip] = useState(null);

  const place = useCallback((id, el, clientX) => {
    const box = ref.current?.getBoundingClientRect();
    // A mark can name the part the readout should sit above (e.g. a column
    // inside a taller hit area) with data-tip-anchor.
    const mark = (el?.querySelector?.('[data-tip-anchor]') || el)?.getBoundingClientRect();
    if (!box || !mark) return;
    const x = (clientX ?? mark.left + mark.width / 2) - box.left;
    const y = mark.top - box.top;
    const align = x < box.width * 0.3 ? 'start' : x > box.width * 0.7 ? 'end' : 'center';
    setTip({ id, x, y, align });
  }, []);

  const hide = useCallback((id) => setTip((t) => (id === undefined || t?.id === id ? null : t)), []);

  const bind = (id, { follow = false } = {}) => ({
    onPointerEnter: (e) => place(id, e.currentTarget, follow ? e.clientX : undefined),
    onPointerMove: follow ? (e) => place(id, e.currentTarget, e.clientX) : undefined,
    onPointerLeave: () => hide(id),
    onFocus: (e) => place(id, e.currentTarget),
    onBlur: () => hide(id),
  });

  return { ref, tip, bind, hide };
}

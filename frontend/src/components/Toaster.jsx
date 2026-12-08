import { useState, useEffect } from 'react';

function Toaster() {
  const [toasts, setToasts] = useState([]);
  useEffect(() => {
    const handler = (e) => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t, { id, ...e.detail }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
    };
    window.addEventListener('spotlight-toast', handler);
    return () => window.removeEventListener('spotlight-toast', handler);
  }, []);
  return (
    <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm">
      {toasts.map((t) => (
        <div key={t.id} role="status" className={`px-4 py-3 rounded-lg border text-sm shadow-[0_8px_24px_rgba(0,0,0,0.4)] ${t.type === 'success' ? 'bg-emerald-500/[0.12] border-emerald-500/25 text-emerald-100' : 'bg-rose-500/[0.12] border-rose-500/25 text-rose-100'}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}


export default Toaster;

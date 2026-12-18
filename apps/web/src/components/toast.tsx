'use client';

import { createContext, type ReactNode, useCallback, useContext, useState } from 'react';

interface ToastItem {
  id: number;
  text: string;
  tone: 'ok' | 'error' | 'info';
}
const Ctx = createContext<(text: string, tone?: ToastItem['tone']) => void>(() => {});
export const useToast = () => useContext(Ctx);

/** Avvisi transitori: area live per gli screen reader, scompaiono da soli. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((s) => s.filter((i) => i.id !== id)), tone === 'error' ? 7000 : 3800);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-16 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-14"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto max-w-md animate-rise rounded-ink border-2 border-ink px-4 py-2.5 text-sm font-medium shadow-ink"
            style={{
              background:
                t.tone === 'error' ? '#3a1a1d' : t.tone === 'ok' ? '#15301f' : 'var(--color-surface-3)',
              color: t.tone === 'error' ? '#ffb4b3' : t.tone === 'ok' ? '#a8f0c4' : 'var(--color-text)',
            }}
          >
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

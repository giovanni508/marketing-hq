'use client';

import { X } from '@phosphor-icons/react';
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
  const dismiss = useCallback((id: number) => setItems((s) => s.filter((i) => i.id !== id)), []);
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
        // in alto: in basso coprirebbero i pulsanti di conferma e i campi (es. il motivo di un rifiuto); su desktop a destra
        className="pointer-events-none fixed inset-x-0 top-[calc(6.25rem+env(safe-area-inset-top))] z-[60] md:top-16 flex flex-col items-center gap-2 px-4 md:left-auto md:right-4 md:items-end"
      >
        {items.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex max-w-md animate-rise items-start gap-2 rounded-ctl border border-line py-2.5 pl-4 pr-1.5 text-sm font-medium shadow-float"
            style={{
              background:
                t.tone === 'error'
                  ? 'var(--color-bad-surface)'
                  : t.tone === 'ok'
                    ? 'var(--color-ok-surface)'
                    : 'var(--color-surface-3)',
              color:
                t.tone === 'error'
                  ? 'var(--color-bad-text)'
                  : t.tone === 'ok'
                    ? 'var(--color-ok-text)'
                    : 'var(--color-text)',
            }}
          >
            <span className="min-w-0 flex-1 self-center">{t.text}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Chiudi l'avviso"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-ctl opacity-80 hover:opacity-100 max-md:h-11 max-md:w-11"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

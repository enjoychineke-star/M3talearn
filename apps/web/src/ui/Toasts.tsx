import { createContext, use, useCallback, useRef, useState, type ReactNode } from 'react';

const ToastContext = createContext<(message: string) => void>(() => undefined);
export const useToast = (): ((message: string) => void) => use(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; message: string }[]>([]);
  const next = useRef(0);
  const toast = useCallback((message: string) => {
    const id = ++next.current;
    setItems((now) => [...now, { id, message }]);
    window.setTimeout(() => setItems((now) => now.filter((t) => t.id !== id)), 4200);
  }, []);
  return (
    <ToastContext value={toast}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="toast" role="status">{t.message}</div>
        ))}
      </div>
    </ToastContext>
  );
}

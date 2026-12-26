'use client';

import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createSessionClient } from './session-client';

export function QueryProvider({ children }: { children: ReactNode }) {
  const [blocked, setBlocked] = useState(false);
  const [client] = useState(() =>
    createSessionClient(
      () => flushSync(() => setBlocked(true)),
      () => sessionStorage,
      () => location.reload(),
    ),
  );
  if (blocked)
    return (
      <main className="wrap">
        <p role="alert">Доступ ограничен. Проверьте сеанс и членство в организации.</p>
        <button onClick={() => location.reload()}>Проверить доступ</button>
      </main>
    );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

"use client";

import { useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { Link } from "@/shared/ui";
import { createSessionClient } from "./session-client";

export function QueryProvider({ children }: { children: ReactNode }) {
  const [blocked, setBlocked] = useState(false);
  const [client] = useState(() => createSessionClient(() => flushSync(() => setBlocked(true))));
  if (blocked)
    return (
      <main className="wrap">
        <p role="alert">Сеанс завершён.</p>
        <Link href="/login">Войти</Link>
      </main>
    );

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

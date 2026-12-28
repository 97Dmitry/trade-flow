"use client";
import { Button, Link } from "@/shared/ui";

export default function Retry({ reset }: { reset: () => void }) {
  return (
    <main className="wrap stack">
      <h1>Не удалось загрузить страницу</h1>
      <p>Проверьте соединение и повторите запрос.</p>
      <div className="row">
        <Button onClick={reset}>Повторить</Button>
        <Link href="/login">Войти заново</Link>
      </div>
    </main>
  );
}

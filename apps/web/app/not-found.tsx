import { Brand } from "@/shared/ui";

export default function NotFound() {
  return (
    <main className="wrap stack">
      <Brand />
      <h1>Страница недоступна</h1>
      <a href="/market">Вернуться к торгам</a>
    </main>
  );
}

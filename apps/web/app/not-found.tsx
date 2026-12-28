import { Brand, Link } from "@/shared/ui";

export default function NotFound() {
  return (
    <main className="wrap stack">
      <Brand />
      <h1>Страница недоступна</h1>
      <Link href="/market">Вернуться к торгам</Link>
    </main>
  );
}

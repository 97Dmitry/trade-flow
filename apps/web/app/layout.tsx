import "./globals.css";
import { QueryProvider } from "./_providers/query-provider";

export const metadata = { title: "TradeFlow · Торговая площадка", referrer: "no-referrer" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}

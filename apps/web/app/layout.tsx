import "./globals.css";

export const metadata = { title: "TradeFlow · Торговая площадка", referrer: "no-referrer" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}

import './globals.css';
import { Shell } from './shell';
export const metadata = { title: 'TradeFlow · Торговая площадка', referrer: 'no-referrer' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}

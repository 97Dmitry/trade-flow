export default function CompanyLayout({ children }: { children: React.ReactNode }) {
  // Навигация зависит от searchParams страницы и строится внутри SessionProvider.
  return (
    <>
      <a className="sr-only focus:not-sr-only" href="#content">
        Перейти к содержимому
      </a>
      {children}
    </>
  );
}

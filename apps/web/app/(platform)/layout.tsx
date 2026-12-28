import { PlatformShell } from "../_providers/platform-shell";

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a className="sr-only focus:not-sr-only" href="#content">
        Перейти к содержимому
      </a>
      <PlatformShell>{children}</PlatformShell>
    </>
  );
}

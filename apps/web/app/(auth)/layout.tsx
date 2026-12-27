import { Brand } from "@/shared/ui";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="wrap">
      <Brand />
      {children}
    </main>
  );
}

"use client";
import { WalletSummary } from "@/widgets/wallet-summary";
import { WalletStatement } from "@/widgets/wallet-statement";
import { useSession } from "@/entities/session";

export function WalletView({ query }: { query: string }) {
  const { org } = useSession();

  return (
    <div className="stack">
      <h1 className="mb-0">Кошелёк</h1>
      <WalletSummary query={query} />
      {org.role === "OWNER" && <WalletStatement query={query} />}
    </div>
  );
}

"use client";
import { WalletSummary } from "@/widgets/wallet-summary";
import { WalletStatement } from "@/widgets/wallet-statement";
import { useSession } from "@/entities/session";
import type { WalletSnapshot } from "@/entities/wallet";
import { Link } from "@/shared/ui";

export function WalletView({ query, initial }: { query: string; initial: WalletSnapshot }) {
  const { org, devtools, href } = useSession();

  return (
    <div className="stack">
      <div className="split">
        <h1 className="mb-0">Кошелёк</h1>
        {devtools && org.role === "OWNER" && (
          <Link href={href("/devtools") + "#wallet"}>Пополнить учебный кошелёк</Link>
        )}
      </div>
      <WalletSummary query={query} initial={initial} />
      {org.role === "OWNER" && <WalletStatement query={query} />}
    </div>
  );
}

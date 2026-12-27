import type { INestApplicationContext } from "@nestjs/common";
import { findSeedDraft, lockDemoSeed } from "@tradeflow/auction/cli";
import { findUserIdByEmail } from "@tradeflow/identity/cli";
import { round } from "./demo-round";

export function seed(app: INestApplicationContext) {
  return round(app, async (m) => {
    await lockDemoSeed(m);
    const seller = await findUserIdByEmail(m, "seller-seed@example.invalid");
    if (!seller) return null;

    const id = await findSeedDraft(m, seller);
    if (!id) throw new Error("Incomplete demo data");

    return id;
  });
}

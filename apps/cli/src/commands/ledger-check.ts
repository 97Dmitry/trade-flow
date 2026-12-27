import { reconcile } from "@tradeflow/ledger";
import { AppDataSource } from "@tradeflow/platform";

export async function checkLedger() {
  await AppDataSource.initialize();

  try {
    const result = await reconcile();

    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } finally {
    await AppDataSource.destroy();
  }
}

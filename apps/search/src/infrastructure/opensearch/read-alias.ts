import { alias } from "../../domain";
import { SearchFailure, type SearchNode } from "./client";

export async function currentAlias(node: SearchNode, signal?: AbortSignal) {
  try {
    // У читателя нет прав на метаданные остальных индексов кластера.
    // Обращение по имени alias по-прежнему проверяет все его назначения.
    const found = Object.keys(
      await node.request<object>("GET", `/${alias}/_alias/${alias}`, undefined, signal),
    );
    if (found.length !== 1 || !/^tradeflow-auctions-v001-\d{6}$/.test(found[0]))
      throw Error("AMBIGUOUS_ALIAS");

    return found[0];
  } catch (e) {
    if (e instanceof SearchFailure && e.status === 404) return null;
    throw e;
  }
}

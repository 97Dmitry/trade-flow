import type { paths } from "@tradeflow/contracts";

export type LogoutRDO =
  paths["/auth/logout"]["post"]["responses"][200]["content"]["application/json"];

import { notFound } from "next/navigation";
import { DevToolsView } from "@/views/devtools";
import { companyPage, devtoolsEnabled, type PageSearch } from "../../../_providers/page-context";

export default async function DevTools({ searchParams }: PageSearch) {
  // Режим задают при запуске одного и того же образа, а не при сборке.
  await searchParams;
  if (!devtoolsEnabled()) notFound();

  return companyPage(
    searchParams,
    async (api) => <DevToolsView initial={await api("get", "/wallet", {})} />,
    ["OWNER"],
  );
}

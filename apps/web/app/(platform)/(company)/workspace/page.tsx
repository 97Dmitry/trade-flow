import { workspace, WorkspaceView } from "@/views/workspace";
import { companyPage, staleCursor, type PageSearch } from "../../../_providers/page-context";

export default function Workspace({ searchParams }: PageSearch) {
  return companyPage(searchParams, async (api, query) => {
    try {
      return <WorkspaceView query={query} initial={await workspace(api, query).load()} />;
    } catch (error) {
      return staleCursor(error, query, "cursor");
    }
  });
}

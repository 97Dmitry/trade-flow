import { WorkspaceView } from "@/views/workspace";
import { companyPage, type PageSearch } from "../../../_providers/page-context";

export default function Workspace({ searchParams }: PageSearch) {
  return companyPage(searchParams, (_, query) => <WorkspaceView query={query} />);
}

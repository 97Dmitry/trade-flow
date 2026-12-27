import { OrganizationView } from "@/views/organization";
import { companyPage, type PageSearch } from "../../../_providers/page-context";

export default function Organization({ searchParams }: PageSearch) {
  return companyPage(searchParams, (_, query) => <OrganizationView query={query} />);
}

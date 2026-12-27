import { CreateOrganizationView } from "@/views/organization-create";
import { accountPage } from "../../../_providers/page-context";

export default function NewOrganization() {
  return accountPage(<CreateOrganizationView />);
}

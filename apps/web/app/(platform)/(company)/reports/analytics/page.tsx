import { CompanyAnalyticsView } from "@/views/company-analytics";
import { firstReport } from "@/views/company-analytics/server";
import { Link } from "@/shared/ui";
import { companyPage, type PageSearch } from "../../../../_providers/page-context";

export default function Analytics({ searchParams }: PageSearch) {
  return companyPage(
    searchParams,
    async (api, query, userId) => {
      if (process.env.ANALYTICS_ENABLED !== "true") {
        const org = new URLSearchParams(query).get("org");

        return (
          <>
            <h1>Аналитика выключена</h1>
            <Link href={`/reports?org=${org}`}>Оперативная сводка</Link>
          </>
        );
      }

      return (
        <CompanyAnalyticsView
          key={query}
          query={query}
          initial={await firstReport(api, query, userId)}
        />
      );
    },
    ["OWNER"],
  );
}

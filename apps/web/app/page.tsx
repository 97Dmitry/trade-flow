import { redirect } from "next/navigation";
import { queryString, type PageSearch } from "./_providers/page-context";

export default async function Home({ searchParams }: PageSearch) {
  const query = queryString(await searchParams);

  redirect(query ? `/market?${query}` : "/market");
}

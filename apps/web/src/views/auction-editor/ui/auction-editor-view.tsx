"use client";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/entities/session";
import { ApiError } from "@/shared/api";
import { Loading } from "@/shared/ui";
import { LotEditor } from "@/widgets/lot-editor";

export function AuctionEditorView({ id }: { id?: string }) {
  const { api, user, org } = useSession();
  const query = useQuery({
    queryKey: ["draft", user.id, org.id, id],
    queryFn: async ({ signal }) => {
      const [categories, initial] = await Promise.all([
        api("get", "/categories", { signal }),
        id ? api("get", "/auctions/{id}", { params: { id }, signal }) : undefined,
      ]);

      return { categories: categories.items, initial };
    },
  });
  if (
    !query.data ||
    (query.error instanceof ApiError && [401, 403, 404].includes(query.error.status))
  )
    return <Loading error={query.error} />;
  if (!["OWNER", "MANAGER"].includes(org.role) || (id && !query.data.initial?.canEdit))
    return <p role="alert">Редактирование недоступно</p>;

  return (
    <>
      <h1>{id ? "Редактирование лота" : "Новый лот"}</h1>
      <LotEditor key={`${user.id}:${org.id}:${id ?? "new"}`} {...query.data} />
    </>
  );
}

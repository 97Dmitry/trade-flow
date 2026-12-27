import type { Api } from "@/shared/api";
import { buildDraftPatch } from "../model/build-draft-patch";

export function updateDraft() {
  let attempt: { signature: string; key: string } | undefined;

  return (api: Api, id: string, ...changes: Parameters<typeof buildDraftPatch>) => {
    const body = buildDraftPatch(...changes);
    if (Object.keys(body).length === 1) throw Error("Нет изменений для сохранения");

    const signature = JSON.stringify({ id, body });
    if (attempt?.signature !== signature) attempt = { signature, key: crypto.randomUUID() };

    return api("patch", "/auctions/{id}", { params: { id }, body, key: attempt.key });
  };
}

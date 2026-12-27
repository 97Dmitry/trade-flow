import type { Api } from "@/shared/api";

export function revokeInvitation(api: Api, id: string) {
  return api("delete", "/invitations/{id}", { params: { id } });
}

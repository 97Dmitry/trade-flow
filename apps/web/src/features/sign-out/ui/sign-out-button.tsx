"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount } from "@/entities/session";
import { Button, useAction } from "@/shared/ui";
import { clearUserStorage } from "../model/clear-user-storage";

export function SignOutButton() {
  const { api, user } = useAccount();
  const client = useQueryClient();
  const action = useAction();

  async function signOut() {
    await api("post", "/auth/logout", {});
    client.clear();

    try {
      clearUserStorage(sessionStorage, user.id);
    } finally {
      location.replace("/login");
    }
  }

  return (
    <>
      <Button variant="outline" disabled={action.busy} onClick={() => action.run(signOut)}>
        Выйти
      </Button>
      {action.feedback}
    </>
  );
}

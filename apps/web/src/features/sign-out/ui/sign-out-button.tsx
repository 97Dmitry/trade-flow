"use client";
import { useRouter } from "next/navigation";
import { useAccount } from "@/entities/session";
import { Button, useAction } from "@/shared/ui";
import { clearUserStorage } from "../model/clear-user-storage";

export function SignOutButton() {
  const { api, user } = useAccount();
  const router = useRouter();
  const action = useAction();

  async function signOut() {
    await api("post", "/auth/logout", {});

    try {
      clearUserStorage(sessionStorage, user.id);
    } finally {
      router.replace("/login");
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

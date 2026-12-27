"use client";
import { useAcceptInvitation } from "@/features/accept-invitation";
import { Button } from "@/shared/ui";

export function InvitationView() {
  const { accept, busy, feedback } = useAcceptInvitation();

  return (
    <section className="panel auth stack">
      <h1>Приглашение</h1>
      {accept ? (
        <Button disabled={busy} onClick={accept}>
          Принять приглашение
        </Button>
      ) : (
        <p>Откройте ссылку из приглашения</p>
      )}
      {feedback}
    </section>
  );
}

import type { ReactNode } from "react";
import type { roles } from "@/entities/organization";
import { useSession } from "@/entities/session";
import { Button, Input, type useAction } from "@/shared/ui";

type Props = Pick<ReturnType<typeof useAction>, "busy" | "run"> & {
  children: ReactNode;
  onCreated(link: { id: string; url: string }): Promise<void>;
};

export function InvitationForm({ busy, run, children, onCreated }: Props) {
  const { api } = useSession();

  return (
    <form
      className="grid-fields"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const email = String(form.get("email"));
        const role = form.get("role") as Exclude<keyof typeof roles, "OWNER">;

        void run(async () => {
          const invitation = await api("post", "/invitations", {
            body: { email, role },
            key: crypto.randomUUID(),
          });

          await onCreated({
            id: invitation.invitationId,
            url: location.origin + "/invite#" + invitation.token,
          });
        });
      }}
    >
      <label>
        Электронная почта
        <Input name="email" type="email" required />
      </label>
      <label>
        Роль
        <select name="role">{children}</select>
      </label>
      <Button className="self-end" disabled={busy}>
        Создать ссылку
      </Button>
    </form>
  );
}

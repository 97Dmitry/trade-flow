"use client";
import { useRef } from "react";
import { useAccount } from "@/entities/session";
import { Button, Field, FieldGroup, FieldLabel, Input, useAction } from "@/shared/ui";

export function CreateOrganizationForm() {
  const { select, api } = useAccount(),
    action = useAction();
  const attempt = useRef<{ name: string; key: string } | null>(null);

  return (
    <form
      className="panel auth stack"
      onSubmit={(event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get("name")).trim();
        if (attempt.current?.name !== name) attempt.current = { name, key: crypto.randomUUID() };

        const { key } = attempt.current;

        void action.run(async () =>
          select((await api("post", "/organizations", { body: { name }, key })).id),
        );
      }}
    >
      <h1>Новая организация</h1>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="name">Название</FieldLabel>
          <Input id="name" name="name" required minLength={2} />
        </Field>
        {action.feedback}
        <Button disabled={action.busy}>Создать организацию</Button>
      </FieldGroup>
    </form>
  );
}

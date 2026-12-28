"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { registerAccount } from "@/features/register";
import { signIn } from "@/features/sign-in";
import { browserApi } from "@/shared/api/client";
import { useAction, Field, FieldLabel, FieldGroup, Input, Button, Link } from "@/shared/ui";
import { destination } from "../lib/destination";

export function AuthView({ signup }: { signup: boolean }) {
  const router = useRouter();
  const [suffix, setSuffix] = useState<string>();

  useEffect(() => {
    setSuffix(location.search + location.hash);
  }, []);
  const a = useAction(),
    { register, handleSubmit } = useForm<{
      email: string;
      password: string;
      displayName: string;
    }>();

  return (
    <form
      className="panel auth stack"
      method="post"
      onSubmit={handleSubmit((values) =>
        a.run(async () => {
          const api = browserApi(),
            { email, password } = values;
          if (signup) await registerAccount(api, values);
          await signIn(api, { email, password });
          router.replace(destination(new URL(location.href)));
        }),
      )}
    >
      <div className="kicker">Электронная площадка</div>
      <h1>{signup ? "Регистрация" : "Вход в TradeFlow"}</h1>
      <FieldGroup>
        {signup && (
          <Field>
            <FieldLabel htmlFor="name">Имя</FieldLabel>
            <Input id="name" required minLength={2} {...register("displayName")} />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="email">Электронная почта</FieldLabel>
          <Input type="email" id="email" required autoComplete="email" {...register("email")} />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Пароль</FieldLabel>
          <Input
            type="password"
            id="password"
            required
            autoComplete={signup ? "new-password" : "current-password"}
            {...register("password")}
          />
        </Field>
        {a.feedback}
        <Button disabled={a.busy}>{signup ? "Создать аккаунт" : "Войти"}</Button>
      </FieldGroup>
      {suffix !== undefined && (
        <Link href={(signup ? "/login" : "/register") + suffix}>
          {signup ? "Уже есть аккаунт" : "Зарегистрироваться"}
        </Link>
      )}
    </form>
  );
}

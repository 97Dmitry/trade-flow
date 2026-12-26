'use client';
import { useForm } from 'react-hook-form';
import { createClient } from '@/shared/api';
import { params, useAction, Field, FieldLabel, FieldGroup, Input, Button } from '@/shared/ui';

function destination() {
  const next = params().get('next');
  if (!next?.startsWith('/')) return '/market';
  try {
    const url = new URL(next, location.origin);
    if (url.origin !== location.origin || url.username || url.password) return '/market';
    url.hash = url.pathname === '/invite' ? location.hash : '';
    return url.href;
  } catch {
    return '/market';
  }
}
export function SignIn({ signup = false }: { signup?: boolean }) {
  const a = useAction(),
    { register, handleSubmit } = useForm<{
      email: string;
      password: string;
      displayName: string;
    }>();
  return (
    <form
      className="panel auth stack"
      onSubmit={handleSubmit((values) =>
        a.run(async () => {
          const api = createClient(),
            { email, password } = values;
          if (signup) await api('post', '/auth/register', { body: values });
          await api('post', '/auth/login', { body: { email, password } });
          location.replace(destination());
        }),
      )}
    >
      <div className="kicker">Электронная площадка</div>
      <h1>{signup ? 'Регистрация' : 'Вход в TradeFlow'}</h1>
      <FieldGroup>
        {signup && (
          <Field>
            <FieldLabel htmlFor="name">Имя</FieldLabel>
            <Input id="name" required minLength={2} {...register('displayName')} />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="email">Электронная почта</FieldLabel>
          <Input type="email" id="email" required autoComplete="email" {...register('email')} />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Пароль</FieldLabel>
          <Input
            type="password"
            id="password"
            required
            autoComplete={signup ? 'new-password' : 'current-password'}
            {...register('password')}
          />
        </Field>
        {a.feedback}
        <Button disabled={a.busy}>{signup ? 'Создать аккаунт' : 'Войти'}</Button>
      </FieldGroup>
      <a href={(signup ? '/login' : '/register') + location.search + location.hash}>
        {signup ? 'Уже есть аккаунт' : 'Зарегистрироваться'}
      </a>
    </form>
  );
}

'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import {
  Loading,
  NextPage,
  params,
  useAction,
  Button,
  Field,
  FieldLabel,
  Input,
} from '@/shared/ui';
import { date, roles } from '@/shared/lib/format';

type Role = Exclude<keyof typeof roles, 'OWNER'>;
function RoleOptions() {
  return (
    <>
      <option value="VIEWER">{roles.VIEWER}</option>
      <option value="TRADER">{roles.TRADER}</option>
      <option value="MANAGER">{roles.MANAGER}</option>
    </>
  );
}
function Invitations() {
  const { api, org } = useSession(),
    a = useAction();
  const [link, setLink] = useState<{ id: string; url: string }>();
  const cursor = params().get('invites') ?? undefined;
  const q = useQuery({
    queryKey: ['invitations', org.id, cursor],
    queryFn: ({ signal }) => api('get', '/invitations', { signal, query: { cursor } }),
  });
  return (
    <section className="panel stack">
      <h2 className="mb-0">Пригласить сотрудника</h2>
      <form
        className="grid-fields"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void a.run(async () => {
            const invitation = await api('post', '/invitations', {
              body: { email: String(form.get('email')), role: form.get('role') as Role },
              key: crypto.randomUUID(),
            });
            setLink({
              id: invitation.invitationId,
              url: location.origin + '/invite#' + invitation.token,
            });
            await q.refetch();
          });
        }}
      >
        <label>
          Электронная почта
          <Input name="email" type="email" required />
        </label>
        <label>
          Роль
          <select name="role">
            <RoleOptions />
          </select>
        </label>
        <Button className="self-end" disabled={a.busy}>
          Создать ссылку
        </Button>
      </form>
      {a.feedback}
      {link && (
        <Field>
          <FieldLabel htmlFor="link">
            Скопируйте одноразовую ссылку. Она доступна только сейчас.
          </FieldLabel>
          <Input id="link" readOnly value={link.url} onFocus={(e) => e.target.select()} />
        </Field>
      )}
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : q.data.items.length ? (
        q.data.items.map((i) => (
          <div className="split" key={i.id}>
            <div>
              <p>
                {i.email} · {roles[i.role]}
              </p>
              <small>До {date(i.expiresAt)}</small>
            </div>
            <Button
              variant="outline"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await api('delete', '/invitations/{id}', { params: { id: i.id } });
                  if (link?.id === i.id) setLink(undefined);
                  await q.refetch();
                })
              }
            >
              Отозвать приглашение
            </Button>
          </div>
        ))
      ) : (
        <p>Нет ожидающих приглашений</p>
      )}
      {q.data?.nextCursor && (
        <a href={'?invites=' + encodeURIComponent(q.data.nextCursor)}>Другие приглашения →</a>
      )}
    </section>
  );
}
function Members() {
  const { api, org } = useSession(),
    a = useAction(),
    cursor = params().get('cursor') ?? undefined;
  const q = useQuery({
    queryKey: ['members', org.id, cursor],
    queryFn: ({ signal }) => api('get', '/members', { signal, query: { cursor } }),
  });
  if (!q.data || q.error) return <Loading error={q.error} />;
  return (
    <section className="panel">
      <h2>Сотрудники</h2>
      {a.feedback}
      {q.data.items.map((m) => (
        <div className="split list-item" key={m.id}>
          <div>
            <p>{m.userDisplayName}</p>
            <small>{m.userEmail}</small>
          </div>
          {m.role === 'OWNER' || m.status !== 'active' ? (
            <p>{m.status === 'active' ? roles[m.role] : 'Доступ отозван'}</p>
          ) : (
            <div className="row">
              <select
                aria-label={'Роль: ' + m.userDisplayName}
                value={m.role}
                disabled={a.busy}
                onChange={(e) => {
                  const role = e.target.value as Role;
                  void a.run(async () => {
                    await api('patch', '/members/{userId}', {
                      params: { userId: m.userId },
                      body: { role },
                    });
                    await q.refetch();
                  });
                }}
              >
                <RoleOptions />
              </select>
              <Button
                variant="outline"
                disabled={a.busy}
                onClick={() => {
                  if (
                    confirm(
                      `Отключить ${m.userDisplayName}? Сотрудник потеряет доступ к компании. Уже принятые ставки и резервы останутся в силе.`,
                    )
                  )
                    void a.run(async () => {
                      await api('delete', '/members/{userId}', { params: { userId: m.userId } });
                      await q.refetch();
                    });
                }}
              >
                Отключить
              </Button>
            </div>
          )}
        </div>
      ))}
      <NextPage cursor={q.data.nextCursor} />
    </section>
  );
}
export default function Organization() {
  const { org } = useSession();
  return (
    <div className="stack">
      <div className="split">
        <div>
          <p className="kicker">{roles[org.role]}</p>
          <h1 className="mb-0">{org.name}</h1>
        </div>
        <a href="/organization/new">Создать компанию</a>
      </div>
      {org.role === 'OWNER' ? (
        <>
          <Members />
          <Invitations />
        </>
      ) : (
        <p className="panel">Приглашениями и ролями управляет владелец организации.</p>
      )}
    </div>
  );
}

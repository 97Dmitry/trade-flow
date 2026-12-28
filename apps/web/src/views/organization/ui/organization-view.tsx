"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { roles } from "@/entities/organization";
import { useSession } from "@/entities/session";
import { changeRole } from "@/features/change-role";
import { InvitationForm } from "@/features/invite-member";
import { revokeInvitation } from "@/features/revoke-invitation";
import { revokeMembership } from "@/features/revoke-membership";
import { useDateFormatter } from "@/shared/lib/client";
import { Link, Loading, NextPage, useAction, Button, Field, FieldLabel, Input } from "@/shared/ui";

type Role = Exclude<keyof typeof roles, "OWNER">;

function RoleOptions() {
  return (
    <>
      <option value="VIEWER">{roles.VIEWER}</option>
      <option value="TRADER">{roles.TRADER}</option>
      <option value="MANAGER">{roles.MANAGER}</option>
    </>
  );
}

function Invitations({ query }: { query: string }) {
  const date = useDateFormatter();
  const { api, org, user } = useSession(),
    a = useAction();
  const [link, setLink] = useState<{ id: string; url: string }>();
  const params = new URLSearchParams(query);
  const cursor = params.get("invites") ?? undefined;
  const q = useQuery({
    queryKey: ["invitations", user.id, org.id, cursor],
    queryFn: ({ signal }) => api("get", "/invitations", { signal, query: { cursor } }),
  });
  if (q.data?.nextCursor) params.set("invites", q.data.nextCursor);

  return (
    <section className="panel stack">
      <h2 className="mb-0">Пригласить сотрудника</h2>
      <InvitationForm
        busy={a.busy}
        run={a.run}
        onCreated={async (link) => {
          setLink(link);
          await q.refetch();
        }}
      >
        <RoleOptions />
      </InvitationForm>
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
                  await revokeInvitation(api, i.id);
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
      {q.data?.nextCursor && <Link href={"?" + params}>Другие приглашения →</Link>}
    </section>
  );
}

function Members({ query }: { query: string }) {
  const { api, user, org } = useSession(),
    a = useAction(),
    cursor = new URLSearchParams(query).get("cursor") ?? undefined;
  const q = useQuery({
    queryKey: ["members", user.id, org.id, cursor],
    queryFn: ({ signal }) => api("get", "/members", { signal, query: { cursor } }),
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
          {m.role === "OWNER" || m.status !== "active" ? (
            <p>{m.status === "active" ? roles[m.role] : "Доступ отозван"}</p>
          ) : (
            <div className="row">
              <select
                aria-label={"Роль: " + m.userDisplayName}
                value={m.role}
                disabled={a.busy}
                onChange={(e) => {
                  const role = e.target.value as Role;

                  void a.run(async () => {
                    await changeRole(api, m.userId, role);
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
                      await revokeMembership(api, m.userId);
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
      <NextPage cursor={q.data.nextCursor} query={query} />
    </section>
  );
}

export function OrganizationView({ query }: { query: string }) {
  const { user, org, href } = useSession();
  const params = new URLSearchParams(query);

  params.set("org", org.id);

  return (
    <div className="stack" key={`${user.id}:${org.id}`}>
      <div className="split">
        <div>
          <p className="kicker">{roles[org.role]}</p>
          <h1 className="mb-0">{org.name}</h1>
        </div>
        <Link href={href("/organization/new")}>Создать компанию</Link>
      </div>
      {org.role === "OWNER" ? (
        <>
          <Members query={params.toString()} />
          <Invitations query={params.toString()} />
        </>
      ) : (
        <p className="panel">Приглашениями и ролями управляет владелец организации.</p>
      )}
    </div>
  );
}

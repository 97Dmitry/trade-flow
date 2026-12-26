'use client';
import { useEffect, useState } from 'react';
import { useAccount } from '@/shared/auth';
import { Button, useAction } from '@/shared/ui';

export default function Invite() {
  const { api, select } = useAccount(),
    action = useAction();
  const [token] = useState(() => location.hash.slice(1));
  useEffect(() => {
    history.replaceState(history.state, '', '/invite');
  }, []);
  return (
    <section className="panel auth stack">
      <h1>Приглашение</h1>
      {token ? (
        <Button
          disabled={action.busy}
          onClick={() =>
            action.run(async () => {
              const membership = await api('post', '/invitations/accept', { body: { token } });
              select(membership.orgId);
            })
          }
        >
          Принять приглашение
        </Button>
      ) : (
        <p>Откройте ссылку из приглашения</p>
      )}
      {action.feedback}
    </section>
  );
}

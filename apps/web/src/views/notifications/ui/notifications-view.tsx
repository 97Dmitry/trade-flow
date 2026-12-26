'use client';
import { NotificationFeed } from '@/widgets/notification-feed';

export function NotificationsView({ query }: { query: string }) {
  return (
    <div className="stack">
      <h1 className="mb-0">Уведомления</h1>
      <NotificationFeed query={query} />
    </div>
  );
}

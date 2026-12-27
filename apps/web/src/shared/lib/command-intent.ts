export type CommandScope = {
  userId: string;
  organizationId: string;
  operation: string;
  resourceId: string;
};

type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Pending<T> = { status: "pending"; key: string; createdAt: number; body: T };
type Expired = { status: "expired"; key: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Действие задаёт срок защиты (null для бессрочной) и проверяет тело,
// возвращая только разрешённые поля в стабильном порядке.
export function commandIntent<T extends object>(
  storage: StoragePort,
  { userId, organizationId, operation, resourceId }: CommandScope,
  normalize: (value: unknown) => T,
  ttlMs: number | null,
) {
  const scope = [userId, organizationId, operation, resourceId];

  if (scope.some((id) => !id) || (ttlMs !== null && (!Number.isSafeInteger(ttlMs) || ttlMs <= 0))) {
    throw new Error("Не определены условия повтора команды");
  }

  const name = `command:${JSON.stringify(scope)}`;

  function inspect(now: number): Pending<T> | Expired | null {
    if (!Number.isSafeInteger(now) || now < 0) throw new Error("Проверьте время устройства");

    const raw = storage.getItem(name);
    if (raw === null) return null;

    const data = JSON.parse(raw);

    if (
      data?.name !== name ||
      typeof data.key !== "string" ||
      !uuid.test(data.key) ||
      !Number.isSafeInteger(data.createdAt) ||
      data.createdAt < 0
    ) {
      throw new Error("Повреждена запись о команде");
    }

    const { key, createdAt } = data;

    if (ttlMs !== null && (now < createdAt || now - createdAt >= ttlMs)) {
      return { status: "expired", key };
    }

    const body = normalize(data.body);

    if (JSON.stringify(body) !== JSON.stringify(data.body)) {
      throw new Error("Повреждено тело команды");
    }

    return { status: "pending", key, createdAt, body };
  }

  return {
    inspect,
    confirm(input: T, now: number, newKey: () => string): Pending<T> {
      const body = normalize(input);
      const saved = inspect(now);

      if (saved) {
        if (saved.status === "pending" && JSON.stringify(body) === JSON.stringify(saved.body)) {
          return saved;
        }

        throw new Error("Сначала проверьте результат предыдущей команды");
      }

      const key = newKey();

      if (!uuid.test(key)) {
        throw new Error("Не удалось создать команду");
      }

      storage.setItem(name, JSON.stringify({ name, key, createdAt: now, body }));

      return { status: "pending", key, createdAt: now, body };
    },
    retry(key: string, now: number) {
      const saved = inspect(now);

      return saved?.status === "pending" && saved.key === key ? saved : null;
    },
    // Только по окончательному ответу либо после сверки истёкшей попытки
    // с сервером. Запоздалый ответ не должен стереть новую попытку.
    finish(key: string) {
      const raw = storage.getItem(name);
      if (raw !== null && JSON.parse(raw)?.key === key) storage.removeItem(name);
    },
  };
}

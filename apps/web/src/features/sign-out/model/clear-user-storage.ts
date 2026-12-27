export function clearUserStorage(storage: Storage, userId: string) {
  const owner = `[${JSON.stringify(userId)},`;
  // Неизвестный результат команды проверяется тем же пользователем после повторного входа.
  const prefixes = [`wallet-reload:${owner}`, `query-reload:${owner}`];

  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);

    if (key && (key === userId || prefixes.some((prefix) => key.startsWith(prefix)))) {
      storage.removeItem(key);
    }
  }
}

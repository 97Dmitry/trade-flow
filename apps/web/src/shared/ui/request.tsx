"use client";
import { useState } from "react";
import { ApiError } from "../api";
import { Button } from "./button";

export function message(e: unknown) {
  if (e instanceof ApiError)
    return (
      (
        {
          401: "Войдите заново",
          403: "Действие недоступно",
          404: "Нет доступа или объект не найден",
          429: "Слишком много запросов. Повторите позже.",
        } as Record<number, string>
      )[e.status] ?? e.message
    );

  return e instanceof TypeError
    ? "Нет связи с сервером"
    : e instanceof Error
      ? e.message
      : "Ошибка запроса";
}

export function useAction() {
  const [busy, set] = useState(false),
    [error, fail] = useState("");

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    set(true);
    fail("");

    try {
      await action();
    } catch (e) {
      fail(message(e));
    } finally {
      set(false);
    }
  }

  return { run, busy, feedback: error ? <p role="alert">⚠ {error}</p> : null };
}

export function Loading({ error }: { error?: unknown }) {
  return error ? (
    <div className="row">
      <p role="alert">⚠ {message(error)}</p>
      <Button onClick={() => location.reload()}>Повторить</Button>
      <a href="/login">Войти</a>
    </div>
  ) : (
    <p role="status">Загружаем…</p>
  );
}

export function params() {
  return new URLSearchParams(location.search);
}

export function NextPage({ cursor, query }: { cursor?: string | null; query?: string }) {
  if (!cursor) return null;

  const p = new URLSearchParams(query ?? (typeof location !== "undefined" ? location.search : ""));

  p.set("cursor", cursor);

  return <a href={"?" + p}>Следующая страница →</a>;
}

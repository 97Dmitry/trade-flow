"use client";
import { useSyncExternalStore } from "react";

const pad = (n: number) => String(n).padStart(2, "0");

export function date(value?: string | null) {
  if (!value) return "—";

  const d = new Date(value);
  const day = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const offset = -d.getTimezoneOffset();
  const minutes = Math.abs(offset);
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

  return `${day}, ${time} UTC${zone}`;
}

function utcDate(value?: string | null) {
  return value ? `${new Date(value).toISOString().slice(0, 19).replace("T", " ")} UTC` : "—";
}

// SSR и гидратация используют один снимок. После них React выбирает локальный формат.
const subscribe = () => () => {};

export function useDateFormatter() {
  return useSyncExternalStore(
    subscribe,
    () => date,
    () => utcDate,
  );
}

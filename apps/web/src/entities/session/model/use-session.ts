"use client";
import { useContext } from "react";
import { Session } from "./session-context";

export function useAccount() {
  const account = useContext(Session);
  if (!account) throw Error("Нет сессии");

  return account;
}

export function useSession() {
  const account = useAccount();
  if (!account.org) throw Error("Организация не выбрана");

  return { ...account, org: account.org };
}

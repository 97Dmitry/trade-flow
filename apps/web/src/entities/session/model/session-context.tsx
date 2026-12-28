"use client";
import { createContext } from "react";
import type { Api, Schema } from "@/shared/api";

export type Account = {
  user: Schema["Session"];
  org?: Schema["Organization"];
  orgs: Schema["Organization"][];
  analytics?: boolean;
  devtools?: boolean;
  api: Api;
  select(id: string): void;
  href(path: string): string;
};
export const Session = createContext<Account | null>(null);

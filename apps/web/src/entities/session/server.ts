import "server-only";
import { cache } from "react";
import { ApiError } from "@/shared/api";
import { serverApi } from "@/shared/api/server";

export const currentSession = cache(async () => {
  const api = await serverApi();
  if (!api) return null;

  try {
    return await api("get", "/me", {});
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
});

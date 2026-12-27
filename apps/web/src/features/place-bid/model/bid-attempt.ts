import { ApiError } from "@/shared/api";

export async function bidAttempt<T>(submit: () => Promise<T>, replay: boolean, finish: () => void) {
  let receipt: T;

  try {
    receipt = await submit();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status >= 500 || [408, 429].includes(error.status)) {
      return { status: "retry" } as const;
    }

    // Отказ в доступе при восстановлении не раскрывает исход первой отправки.
    if (replay && [401, 403, 404].includes(error.status)) {
      return { status: "verify-access", error } as const;
    }

    finish();

    return { status: "rejected", error } as const;
  }

  finish();

  return { status: "accepted", receipt } as const;
}

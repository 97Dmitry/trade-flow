import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useSession } from "@/entities/session";
import { createAuction } from "@/features/create-auction";
import { updateDraft } from "@/features/edit-auction";
import { ApiError, type Schema } from "@/shared/api";
import { useAction } from "@/shared/ui";
import { draftFields, draftValues, type Fields } from "./draft-fields";

type Create = ReturnType<typeof createAuction>;
type Pending = ReturnType<Create["inspect"]>;

export function useDraftForm(initial?: Schema["Card"]) {
  const router = useRouter();
  const { api, user, org, href } = useSession();
  const action = useAction();
  const [original] = useState(() => draftFields(initial));
  const [version, setVersion] = useState(initial?.version);
  const [patch] = useState(updateDraft);
  const [conflict, warn] = useState(false);
  const [latest, setLatest] = useState<Schema["Card"]>();
  const [pending, setPending] = useState<Pending>();
  const [review, setReview] = useState<Awaited<ReturnType<Create["checkExpired"]>>>();
  const [storageError, fail] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loginRequired, setLoginRequired] = useState(false);
  const [timeZone, setTimeZone] = useState("");
  const lifetime = useRef<AbortController | null>(null);
  const create = createAuction(api, user.id, org.id);
  const { register, handleSubmit, watch, reset } = useForm<Fields>({ defaultValues: original });

  useEffect(() => {
    const controller = new AbortController();

    lifetime.current = controller;
    setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

    if (!initial) {
      try {
        const saved = createAuction(api, user.id, org.id).inspect();

        setPending(saved);
        if (saved?.status === "pending") reset(draftFields(saved.body));
      } catch {
        fail(true);
      }
    }

    return () => {
      controller.abort();
      lifetime.current = null;
    };
  }, [api, user.id, org.id, initial, reset]);

  async function save(command: (signal: AbortSignal) => Promise<Schema["Auction"]>) {
    const signal = lifetime.current?.signal;
    if (!signal) return;
    setLoginRequired(false);

    try {
      const auction = await command(signal);
      if (signal.aborted) return;
      setSaved(true);
      router.push(href("/auctions/" + auction.id));
    } catch (e) {
      if (signal.aborted) return;

      if (initial && e instanceof ApiError && e.data.code === "VERSION_CONFLICT") {
        warn(true);

        return;
      }

      if (!initial) {
        setLoginRequired(e instanceof ApiError && e.status === 401);

        try {
          setPending(create.inspect());
          if (e instanceof DOMException && e.name === "TimeoutError") return;
        } catch {
          fail(true);
        }
      }

      throw e;
    }
  }

  const blocked =
    saved || action.busy || conflict || storageError || (!initial && pending !== null);

  return {
    register,
    fields: watch(),
    action,
    pending,
    review,
    storageError,
    loginRequired,
    timeZone,
    blocked,
    conflict,
    latest,
    href,
    submit: handleSubmit((fields) => {
      if (blocked) return;

      return action.run(() =>
        save((signal) => {
          const values = draftValues(fields);
          if (!initial) return create.confirm(values, signal);
          if (version === undefined) throw Error("Неизвестна версия черновика");

          // Сравниваем с тем, что видел пользователь при открытии, даже после конфликта.
          return patch(api, initial.id, draftValues(original), values, version);
        }),
      );
    }),
    retry: (key: string) => action.run(() => save((signal) => create.retry(key, signal))),
    check: (key: string) =>
      action.run(async () => {
        const signal = lifetime.current?.signal;
        if (signal) setReview(await create.checkExpired(key, signal));
      }),
    acknowledge: () =>
      action.run(async () => {
        review?.acknowledge();
        setReview(undefined);
        setPending(create.inspect());
      }),
    reread: () =>
      action.run(async () => {
        if (initial) setLatest(await api("get", "/auctions/{id}", { params: { id: initial.id } }));
      }),
    acceptVersion: () => {
      if (!latest?.canEdit) return;
      setVersion(latest.version);
      warn(false);
      setLatest(undefined);
    },
  };
}

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { mergeBidPages, restoreBidPages } from "@/entities/bid";
import { useSession } from "@/entities/session";
import type { Schema } from "@/shared/api";
import { useAction } from "@/shared/ui";

export function useBidHistory({ id, bids }: Schema["Card"]) {
  const { api } = useSession();
  const action = useAction();
  const [expanded, setExpanded] = useState<Schema["Card"]["bids"]>();
  const request = useRef<AbortController | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [api, id],
  );
  useEffect(() => {
    setExpanded((older) => older && (mergeBidPages(bids, older) ?? older));
  }, [bids]);
  const combined = expanded ? mergeBidPages(bids, expanded) : bids;
  const page = combined ?? bids;

  function more() {
    if (request.current || action.busy) return;
    void action.run(async () => {
      const controller = new AbortController();

      request.current = controller;

      const read = async (cursor: string) => {
        const next = await api("get", "/auctions/{id}/bids", {
          params: { id },
          query: { cursor },
          signal: controller.signal,
        });
        if (controller.signal.aborted) throw controller.signal.reason;

        return next;
      };

      try {
        const older =
          !combined && expanded ? expanded : page.nextCursor && (await read(page.nextCursor));
        if (!older) return;

        const restored = await restoreBidPages(page, older, read);
        if (controller.signal.aborted) return;
        setFailed(false);
        setExpanded((current) =>
          current ? (mergeBidPages(current, restored) ?? restored) : restored,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        setFailed(true);
        throw error;
      } finally {
        if (request.current === controller) request.current = null;
      }
    });
  }

  const restore = useEffectEvent(more);
  const gap = !combined;

  useEffect(() => {
    if (gap && !action.busy && !failed) restore();
  }, [gap, action.busy, failed]);

  return { ...action, page, more, gap };
}

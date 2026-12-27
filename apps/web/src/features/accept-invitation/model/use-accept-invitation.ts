import { useEffect, useState } from "react";
import { useAccount } from "@/entities/session";
import { useAction } from "@/shared/ui";

export function useAcceptInvitation() {
  const { api, select } = useAccount();
  const { run, busy, feedback } = useAction();
  const [token, setToken] = useState("");

  useEffect(() => {
    const fragment = location.hash.slice(1);
    if (!fragment) return;
    history.replaceState(history.state, "", location.pathname + location.search);
    setToken(fragment);
  }, []);

  function accept() {
    return run(async () => {
      const membership = await api("post", "/invitations/accept", { body: { token } });

      select(membership.orgId);
    });
  }

  return { accept: token ? accept : undefined, busy, feedback };
}

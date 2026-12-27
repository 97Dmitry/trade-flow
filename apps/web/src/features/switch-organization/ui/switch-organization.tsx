"use client";

import { useSession } from "@/entities/session";
import { roles } from "@/entities/organization";

export function SwitchOrganization() {
  const { org, orgs, select } = useSession();

  return (
    <select
      aria-label="Организация"
      value={org.id}
      onChange={(event) => select(event.target.value)}
    >
      {orgs.map((item) => (
        <option key={item.id} value={item.id}>
          {item.name} · {roles[item.role]}
        </option>
      ))}
    </select>
  );
}
